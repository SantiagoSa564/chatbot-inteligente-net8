using System.Security.Claims;
using System.Text.RegularExpressions;
using System.Text.Json;
using ChatbotApi.Data;
using ChatbotApi.DTOs.Chat;
using ChatbotApi.Models.Entities;
using ChatbotApi.Services.Interfaces;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace ChatbotApi.Controllers
{
    [ApiController]
    [Route("api/chat")]
    public class ChatController : ControllerBase
    {
        // Se envían al LLM los últimos seis intercambios de la misma sesión.
        private const int MaxHistoryTurns = 6;
        private static readonly JsonSerializerOptions StreamJson = new(JsonSerializerDefaults.Web);

        private readonly IAiIntegrationService _aiService;
        private readonly ApplicationDbContext _context;

        public ChatController(IAiIntegrationService aiService, ApplicationDbContext context)
        {
            _aiService = aiService;
            _context = context;
        }

        /// <summary>
        /// Envía un mensaje al Chatbot, consulta el LLM con el contexto de FAQs y guarda el historial en BD.
        /// Soporta tanto usuarios autenticados (vía JWT) como usuarios anónimos (vía SessionId).
        /// </summary>
        [HttpPost("send")]
        [AllowAnonymous]
        [EnableRateLimiting("chat")]
        public async Task<IActionResult> SendMessage([FromBody] ChatRequestDto requestDto, CancellationToken cancellationToken)
        {
            if (!ModelState.IsValid)
                return BadRequest(ModelState);

            // 1. Determinar SessionId (usar el enviado o generar uno nuevo si es el primer mensaje)
            Guid sessionId = (requestDto.SessionId.HasValue && requestDto.SessionId.Value != Guid.Empty)
                ? requestDto.SessionId.Value
                : Guid.NewGuid();

            // 2. Extraer el UsuarioId del token JWT si el usuario está autenticado
            int? usuarioId = GetUserId();
            if ((requestDto.ConsultarDocumentos || requestDto.DocumentoId.HasValue) && !usuarioId.HasValue)
                return Unauthorized();

            // 3. Recuperar los últimos turnos de la misma sesión para dar contexto al LLM
            var previousTurns = await _context.Conversaciones
                .AsNoTracking()
                .Where(c => c.SessionId == sessionId && c.UsuarioId == usuarioId && !c.ConsultaDocumentos && c.Fuentes.Length == 0)
                .OrderByDescending(c => c.Timestamp)
                .ThenByDescending(c => c.Id)
                .Take(MaxHistoryTurns)
                .Select(c => new { c.PreguntaUsuario, c.RespuestaBot })
                .ToListAsync(cancellationToken);

            previousTurns.Reverse();

            var history = new List<ChatTurn>(previousTurns.Count * 2);
            foreach (var turn in previousTurns)
            {
                if (!string.IsNullOrWhiteSpace(turn.PreguntaUsuario))
                    history.Add(new ChatTurn("user", turn.PreguntaUsuario));
                if (!string.IsNullOrWhiteSpace(turn.RespuestaBot))
                    history.Add(new ChatTurn("assistant", turn.RespuestaBot));
            }

            // 4. Llamar al servicio de IA para generar la respuesta basada en FAQs activas e historial
            string preguntaLimpia = requestDto.Mensaje.Trim();
            bool stream = Request.GetTypedHeaders().Accept.Any(item => item.MediaType.Value == "text/event-stream");
            string respuestaBot = "";
            string[] sources = [];
            string? documentContext = null;
            if (requestDto.ConsultarDocumentos || requestDto.DocumentoId.HasValue)
            {
                var found = await FindDocumentAnswer(preguntaLimpia, usuarioId!.Value, requestDto.DocumentoId, cancellationToken);
                if (found is null) return NotFound(new { mensaje = "El documento no está disponible." });
                (respuestaBot, sources, documentContext) = found.Value;
            }
            if (respuestaBot.Length == 0 || (requestDto.SintetizarDocumentos && documentContext is not null))
            {
                try
                {
                    respuestaBot = await _aiService.GenerateResponseAsync(preguntaLimpia, history, cancellationToken,
                        stream ? text => WriteEvent("delta", text, cancellationToken) : null, requestDto.Idioma,
                        documentContext);
                }
                catch (Exception) when (Response.HasStarted && !cancellationToken.IsCancellationRequested)
                {
                    await WriteEvent("error", "La respuesta del proveedor quedó incompleta. No se guardó.", cancellationToken);
                    return new EmptyResult();
                }
            }

            // 5. Registrar la interacción en la tabla Conversaciones
            var nuevaConversacion = new Conversacion
            {
                SessionId = sessionId,
                UsuarioId = usuarioId,
                PreguntaUsuario = preguntaLimpia,
                RespuestaBot = respuestaBot,
                Fuentes = sources,
                DocumentoId = requestDto.DocumentoId,
                ConsultaDocumentos = requestDto.ConsultarDocumentos || requestDto.DocumentoId.HasValue,
                Timestamp = DateTime.UtcNow
            };

            _context.Conversaciones.Add(nuevaConversacion);
            await _context.SaveChangesAsync(cancellationToken);

            // 6. Retornar el DTO al cliente
            var responseDto = new ChatResponseDto
            {
                ConversacionId = nuevaConversacion.Id,
                SessionId = nuevaConversacion.SessionId,
                UsuarioId = nuevaConversacion.UsuarioId,
                PreguntaUsuario = nuevaConversacion.PreguntaUsuario,
                RespuestaBot = nuevaConversacion.RespuestaBot,
                Fuentes = nuevaConversacion.Fuentes,
                DocumentoId = nuevaConversacion.DocumentoId,
                ConsultaDocumentos = nuevaConversacion.ConsultaDocumentos,
                Timestamp = nuevaConversacion.Timestamp
            };

            if (!stream) return Ok(responseDto);
            await WriteEvent("complete", responseDto, cancellationToken);
            return new EmptyResult();
        }

        /// <summary>
        /// Obtiene el historial de mensajes de una sesión específica ordenado cronológicamente.
        /// </summary>
        [HttpGet("history/{sessionId:guid}")]
        [AllowAnonymous]
        public async Task<IActionResult> GetHistoryBySession(Guid sessionId, CancellationToken cancellationToken)
        {
            int? usuarioId = GetUserId();
            var historial = await _context.Conversaciones
                .AsNoTracking()
                .Where(c => c.SessionId == sessionId && c.UsuarioId == usuarioId)
                .OrderBy(c => c.Timestamp)
                .ThenBy(c => c.Id)
                .Select(c => new ChatResponseDto
                {
                    ConversacionId = c.Id,
                    SessionId = c.SessionId,
                    UsuarioId = c.UsuarioId,
                    PreguntaUsuario = c.PreguntaUsuario,
                    RespuestaBot = c.RespuestaBot,
                    Timestamp = c.Timestamp,
                    ValoracionPositiva = c.ValoracionPositiva,
                    Fuentes = c.Fuentes,
                    DocumentoId = c.DocumentoId,
                    ConsultaDocumentos = c.ConsultaDocumentos
                })
                .ToListAsync(cancellationToken);

            return Ok(historial);
        }

        private int? GetUserId() =>
            int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out int id) ? id : null;

        private async Task WriteEvent<T>(string name, T data, CancellationToken cancellationToken)
        {
            if (!Response.HasStarted)
            {
                Response.ContentType = "text/event-stream";
                Response.Headers.CacheControl = "no-cache, no-transform";
                Response.Headers["X-Accel-Buffering"] = "no";
                HttpContext.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpResponseBodyFeature>()?.DisableBuffering();
            }
            await Response.WriteAsync($"event: {name}\ndata: {JsonSerializer.Serialize(data, StreamJson)}\n\n", cancellationToken);
            await Response.Body.FlushAsync(cancellationToken);
        }

        private async Task<(string Answer, string[] Sources, string? Context)?> FindDocumentAnswer(
            string question, int owner, Guid? documentId, CancellationToken cancellationToken)
        {
            var documents = _context.KnowledgeDocuments.Where(document => document.OwnerId == owner || document.Shared);
            if (documentId is { } id && !await documents.AnyAsync(document => document.Id == id, cancellationToken))
                return null;

            var search = string.Join(" OR ", Regex.Matches(question, @"[\p{L}\p{N}]{3,}")
                .Select(match => match.Value).Distinct(StringComparer.OrdinalIgnoreCase).Take(16));
            if (search.Length == 0) return ("Escribe palabras clave para buscar en los documentos.", [], null);
            var matches = await _context.KnowledgeFragments.AsNoTracking()
                .Where(fragment => documents.Any(document => document.Id == fragment.DocumentId)
                    && (!documentId.HasValue || fragment.DocumentId == documentId)
                    && EF.Functions.ToTsVector("spanish", fragment.Text).Matches(EF.Functions.WebSearchToTsQuery("spanish", search)))
                .OrderByDescending(fragment => EF.Functions.ToTsVector("spanish", fragment.Text)
                    .Rank(EF.Functions.WebSearchToTsQuery("spanish", search)))
                .ThenBy(fragment => fragment.Id)
                .Take(3)
                .Select(fragment => new { fragment.Document.Name, fragment.Page, fragment.Text }).ToListAsync(cancellationToken);
            if (matches.Count == 0) return ("No encontré fragmentos que coincidan con tu consulta en los documentos accesibles.", [], null);

            var numbering = matches.Select((fragment, index) =>
                $"**Fragmento {index + 1}**\n\n> " + Regex.Replace(fragment.Text, @"([\\`*_{}\[\]()#+.!<>\-|])", @"\$1")
                    .Replace("\r", "").Replace("\n", "\n> "));
            var sources = matches.Select(fragment => fragment.Page is { } page
                ? $"{fragment.Name} — Página {page}" : fragment.Name).ToArray();
            string context = JsonSerializer.Serialize(matches.Select(fragment => fragment.Text), StreamJson);
            return ("Encontré estos fragmentos en los documentos:\n\n" + string.Join("\n\n", numbering), sources, context);
        }
    }
}
