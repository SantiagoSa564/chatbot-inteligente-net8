using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using ChatbotApi.Data;
using ChatbotApi.Services.Interfaces;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace ChatbotApi.Services.Implementations
{
    public class AiIntegrationService : IAiIntegrationService
    {
        // Límite defensivo por si el llamador envía más turnos de los esperados.
        private const int MaxHistoryMessages = 12;

        private readonly HttpClient _httpClient;
        private readonly ApplicationDbContext _context;
        private readonly IConfiguration _configuration;
        private readonly ILogger<AiIntegrationService> _logger;

        public AiIntegrationService(
            HttpClient httpClient,
            ApplicationDbContext context,
            IConfiguration configuration,
            ILogger<AiIntegrationService> logger)
        {
            _httpClient = httpClient;
            _context = context;
            _configuration = configuration;
            _logger = logger;
        }

        public async Task<string> GenerateResponseAsync(string userQuestion, IReadOnlyList<ChatTurn>? history = null)
        {
            // 1. Recuperar las FAQs activas de la BD con sus respuestas para armar el contexto (RAG ligero)
            var activeFaqs = await _context.Preguntas
                .AsNoTracking()
                .Include(p => p.Respuestas)
                .Where(p => p.EstadoActivo)
                .ToListAsync();

            var faqContextBuilder = new StringBuilder();
            if (activeFaqs.Any())
            {
                foreach (var faq in activeFaqs)
                {
                    var respuestaTexto = faq.Respuestas.FirstOrDefault()?.TextoRespuesta ?? "Sin respuesta registrada.";
                    faqContextBuilder.AppendLine($"- Categoría: [{faq.Categoria}]");
                    faqContextBuilder.AppendLine($"  Pregunta: {faq.TextoPregunta}");
                    faqContextBuilder.AppendLine($"  Respuesta Oficial: {respuestaTexto}");
                    faqContextBuilder.AppendLine();
                }
            }
            else
            {
                faqContextBuilder.AppendLine("Actualmente no hay preguntas frecuentes registradas en la base de conocimiento.");
            }

            // 2. Construir el System Prompt institucional y conversacional
            string systemPrompt = $@"Eres NexusAI, el Asistente Virtual Inteligente de Atención al Usuario. Tu tono es profesional, empático, resolutivo, natural y conversacional.

Tienes dos funciones principales:
A) Responder con exactitud las consultas sobre la empresa/institución utilizando la siguiente BASE DE CONOCIMIENTO OFICIAL (FAQs):
{faqContextBuilder}

B) Mantener una conversación fluida y natural con el usuario e interactuar sobre cualquier pregunta general:
1. Si el usuario te saluda ('hola', 'buenos días', 'qué tal', 'cómo estás'), agradécele, salúdalo cordialmente, preséntate y pregúntale en qué le puedes colaborar.
2. Si la pregunta trata sobre horarios, pagos, contraseñas, reembolsos o PQR de la entidad, responde basándote estrictamente en la BASE DE CONOCIMIENTO OFICIAL.
3. Si el usuario hace una pregunta de cultura general, tecnología, redacción, matemáticas o conversación cotidiana, respóndele de manera útil, clara e inteligente, y al final recuérdale amablemente que también estás disponible para ayudarle con los servicios de atención al usuario.
4. Responde siempre en español con formato claro y agradable de leer.";

            // 3. Leer configuración del proveedor LLM (Gemini u OpenAI)
            var aiSettings = _configuration.GetSection("AiSettings");
            string provider = aiSettings["Provider"] ?? "Gemini";
            string apiKey = aiSettings["ApiKey"] ?? string.Empty;
            string apiUrl = aiSettings["ApiUrl"] ?? string.Empty;

            var conversation = BuildConversation(history, userQuestion);

            if (string.IsNullOrWhiteSpace(apiKey) || apiKey == "TU_API_KEY_DE_GEMINI_O_OPENAI")
            {
                _logger.LogInformation("Usando proveedor LLM gratuito de respaldo (Pollinations OpenAI-compatible) al no haber API Key personalizada.");
                return await UseFallbackOrErrorAsync(systemPrompt, conversation);
            }

            try
            {
                if (provider.Equals("OpenAI", StringComparison.OrdinalIgnoreCase))
                {
                    return await CallOpenAiApiAsync(apiUrl, apiKey, systemPrompt, conversation);
                }
                else
                {
                    return await CallGeminiApiAsync(apiUrl, apiKey, systemPrompt, conversation);
                }
            }
            catch (HttpRequestException httpEx)
            {
                _logger.LogError(httpEx, "Error de comunicación HTTP al invocar la API de IA ({Provider}).", provider);
                return await UseFallbackOrErrorAsync(systemPrompt, conversation);
            }
            catch (OperationCanceledException timeoutEx)
            {
                _logger.LogError(timeoutEx, "Tiempo de espera agotado al invocar la API de IA ({Provider}).", provider);
                return await UseFallbackOrErrorAsync(systemPrompt, conversation);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error inesperado en AiIntegrationService.");
                return await UseFallbackOrErrorAsync(systemPrompt, conversation);
            }
        }

        private async Task<string> UseFallbackOrErrorAsync(string systemPrompt, IReadOnlyList<ChatTurn> conversation)
        {
            try
            {
                _logger.LogWarning("Se usará el proveedor de respaldo Pollinations.");
                return await CallFreeFallbackLlmAsync(systemPrompt, conversation);
            }
            catch (Exception fallbackEx)
            {
                _logger.LogError(fallbackEx, "También falló el proveedor de respaldo de IA.");
                return "Lo sentimos, en este momento nuestro asistente automático presenta intermitencias de conexión. Por favor, intente nuevamente en unos minutos.";
            }
        }

        /// <summary>
        /// Normaliza el historial para los proveedores: descarta turnos vacíos, evita
        /// mensajes consecutivos del mismo rol y garantiza que la secuencia empiece
        /// con el usuario. El mensaje actual se agrega aparte, nunca desde aquí.
        /// </summary>
        private static List<ChatTurn> NormalizeHistory(IReadOnlyList<ChatTurn>? history)
        {
            var normalized = new List<ChatTurn>();
            if (history is null)
                return normalized;

            foreach (var turn in history)
            {
                if (string.IsNullOrWhiteSpace(turn.Content))
                    continue;

                string role = turn.Role.Equals("assistant", StringComparison.OrdinalIgnoreCase)
                    ? "assistant"
                    : "user";
                string content = turn.Content.Trim();

                // Un historial no debe comenzar con una respuesta del asistente.
                if (normalized.Count == 0 && role == "assistant")
                    continue;

                if (normalized.Count > 0 && normalized[^1].Role == role)
                {
                    normalized[^1] = normalized[^1] with { Content = normalized[^1].Content + "\n" + content };
                }
                else
                {
                    normalized.Add(new ChatTurn(role, content));
                }
            }

            if (normalized.Count > MaxHistoryMessages)
                normalized.RemoveRange(0, normalized.Count - MaxHistoryMessages);

            // Tras recortar, el primer turno restante podría ser del asistente.
            if (normalized.Count > 0 && normalized[0].Role == "assistant")
                normalized.RemoveAt(0);

            return normalized;
        }

        /// <summary>
        /// Construye la secuencia final que se enviará al proveedor. El mensaje actual
        /// siempre queda al final con rol "user"; si el historial ya terminaba en una
        /// pregunta sin respuesta, se fusiona para no enviar dos turnos "user" seguidos.
        /// </summary>
        private static List<ChatTurn> BuildConversation(IReadOnlyList<ChatTurn>? history, string userQuestion)
        {
            var conversation = NormalizeHistory(history);
            string question = userQuestion.Trim();

            if (conversation.Count > 0 && conversation[^1].Role == "user")
            {
                conversation[^1] = conversation[^1] with { Content = conversation[^1].Content + "\n" + question };
            }
            else
            {
                conversation.Add(new ChatTurn("user", question));
            }

            return conversation;
        }

        private async Task<string> CallGeminiApiAsync(string apiUrl, string apiKey, string systemPrompt, IReadOnlyList<ChatTurn> conversation)
        {
            // Nunca incluir la clave en la URL: HttpClient registra las URI en sus logs.
            // Quitar también claves de configuraciones antiguas, conservando otros parámetros.
            var requestUri = new UriBuilder(apiUrl);
            var query = QueryHelpers.ParseQuery(requestUri.Query);
            query.Remove("key");
            requestUri.Query = QueryString.Create(query).Value;
            string requestUrl = requestUri.Uri.AbsoluteUri;

            var contents = new List<object>();
            foreach (var turn in conversation)
            {
                contents.Add(new
                {
                    role = turn.Role == "assistant" ? "model" : "user",
                    parts = new[] { new { text = turn.Content } }
                });
            }

            var payload = new
            {
                system_instruction = new
                {
                    parts = new[] { new { text = systemPrompt } }
                },
                contents,
                generationConfig = new
                {
                    temperature = 0.2,
                    maxOutputTokens = 800
                }
            };

            string responseString;
            int statusCode;

            // El presupuesto incluye todos los intentos y sus pausas, no solo cada petición.
            using var primaryCts = new CancellationTokenSource(TimeSpan.FromSeconds(45));
            const int maxAttempts = 5;
            for (var attempt = 1; ; attempt++)
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, requestUrl);
                request.Headers.Add("x-goog-api-key", apiKey);
                request.Content = new StringContent(
                    JsonSerializer.Serialize(payload),
                    Encoding.UTF8,
                    "application/json");

                using var response = await _httpClient.SendAsync(request, primaryCts.Token);
                responseString = await response.Content.ReadAsStringAsync(primaryCts.Token);
                statusCode = (int)response.StatusCode;

                if (response.IsSuccessStatusCode)
                    break;

                // Un 429 indica falta de cupo: pasar al respaldo sin insistir contra Google.
                var transient = statusCode is 500 or 502 or 503 or 504;
                if (!transient || attempt >= maxAttempts)
                {
                    _logger.LogError("Error de Gemini API ({StatusCode}): {Response}", response.StatusCode, responseString);
                    throw new HttpRequestException($"La API de Gemini devolvió el código de estado {response.StatusCode}");
                }

                _logger.LogWarning("Gemini no está disponible ({StatusCode}). Reintento {Attempt}/{MaxAttempts}.", statusCode, attempt, maxAttempts);
                await Task.Delay(TimeSpan.FromSeconds(1), primaryCts.Token);
            }

            using var doc = JsonDocument.Parse(responseString);
            var root = doc.RootElement;

            if (root.TryGetProperty("candidates", out var candidates) && candidates.GetArrayLength() > 0)
            {
                var firstCandidate = candidates[0];
                if (firstCandidate.TryGetProperty("content", out var content) &&
                    content.TryGetProperty("parts", out var parts) &&
                    parts.GetArrayLength() > 0 &&
                    parts[0].TryGetProperty("text", out var textElement))
                {
                    return textElement.GetString()?.Trim()
                        ?? "No fue posible generar una respuesta en este momento.";
                }
            }

            return "No fue posible obtener una respuesta clara del asistente.";
        }

        private async Task<string> CallOpenAiApiAsync(string apiUrl, string apiKey, string systemPrompt, IReadOnlyList<ChatTurn> conversation)
        {
            var messages = new List<object>
            {
                new { role = "system", content = systemPrompt }
            };

            foreach (var turn in conversation)
            {
                messages.Add(new { role = turn.Role, content = turn.Content });
            }

            var payload = new
            {
                model = "gpt-4o-mini",
                messages,
                temperature = 0.2,
                max_tokens = 800
            };

            using var request = new HttpRequestMessage(HttpMethod.Post, apiUrl);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
            request.Content = new StringContent(
                JsonSerializer.Serialize(payload),
                Encoding.UTF8,
                "application/json");

            using var response = await _httpClient.SendAsync(request);
            var responseString = await response.Content.ReadAsStringAsync();

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogError("Error de OpenAI API ({StatusCode}): {Response}", response.StatusCode, responseString);
                throw new HttpRequestException($"La API de OpenAI devolvió el código de estado {response.StatusCode}");
            }

            using var doc = JsonDocument.Parse(responseString);
            var root = doc.RootElement;

            if (root.TryGetProperty("choices", out var choices) && choices.GetArrayLength() > 0)
            {
                var message = choices[0].GetProperty("message");
                if (message.TryGetProperty("content", out var contentElement))
                {
                    return contentElement.GetString()?.Trim()
                        ?? "No fue posible generar una respuesta en este momento.";
                }
            }

            return "No fue posible obtener una respuesta clara del asistente.";
        }

        private async Task<string> CallFreeFallbackLlmAsync(string systemPrompt, IReadOnlyList<ChatTurn> conversation)
        {
            var messages = new List<object>
            {
                new { role = "system", content = systemPrompt }
            };

            foreach (var turn in conversation)
            {
                messages.Add(new { role = turn.Role, content = turn.Content });
            }

            var payload = new
            {
                model = "openai",
                messages,
                temperature = 0.4
            };

            using var content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            using var fallbackCts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            using var response = await _httpClient.PostAsync("https://text.pollinations.ai/openai", content, fallbackCts.Token);
            var responseString = await response.Content.ReadAsStringAsync(fallbackCts.Token);

            if (response.IsSuccessStatusCode)
            {
                using var doc = JsonDocument.Parse(responseString);
                if (doc.RootElement.TryGetProperty("choices", out var choices) && choices.GetArrayLength() > 0)
                {
                    var text = choices[0].GetProperty("message").GetProperty("content").GetString();
                    if (!string.IsNullOrWhiteSpace(text))
                        return text.Trim();
                }
            }

            throw new HttpRequestException("El proveedor de respaldo no devolvió una respuesta válida.");
        }
    }
}
