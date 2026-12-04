using System.ComponentModel.DataAnnotations;
using ChatbotApi.Data;
using ChatbotApi.Services.Implementations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ChatbotApi.Controllers;

[ApiController]
[Authorize(Roles = "Admin")]
[Route("api/admin")]
public sealed class AdminController(ApplicationDbContext context, IConfiguration configuration, ApiActivity activity) : ControllerBase
{
    [HttpGet("service")]
    public async Task<IActionResult> Service(CancellationToken cancellationToken)
    {
        var ai = configuration.GetSection("AiSettings");
        return Ok(new
        {
            Provider = ai["Provider"] ?? "Gemini",
            CredentialConfigured = !string.IsNullOrWhiteSpace(ai["ApiKey"]) && ai["ApiKey"] != "TU_API_KEY_DE_GEMINI_O_OPENAI",
            ChatPermitLimit = configuration.GetValue("RateLimiting:Chat:PermitLimit", 20),
            ChatWindowSeconds = configuration.GetValue("RateLimiting:Chat:WindowSeconds", 60),
            MaximumAttachmentBytes = DocumentTextExtractor.MaximumBytes,
            activity.StartedAt, activity.Failures, activity.Throttled,
            Instructions = await context.AssistantSettings.AsNoTracking().Where(setting => setting.Id == 1)
                .Select(setting => setting.Instructions).SingleOrDefaultAsync(cancellationToken) ?? ""
        });
    }

    [HttpPut("service")]
    public async Task<IActionResult> UpdateService(AssistantInput input, CancellationToken cancellationToken)
    {
        string instructions = input.Instructions?.Trim() ?? "";
        await context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "AssistantSettings" ("Id", "Instructions") VALUES (1, {instructions})
            ON CONFLICT ("Id") DO UPDATE SET "Instructions" = EXCLUDED."Instructions"
            """, cancellationToken);
        return NoContent();
    }

    public sealed record AssistantInput([MaxLength(1500)] string? Instructions);

    [HttpGet("users")]
    public async Task<IActionResult> Users([FromQuery] int after, CancellationToken cancellationToken) =>
        Ok(await context.Usuarios.AsNoTracking().Where(user => user.Id > Math.Max(0, after))
            .OrderBy(user => user.Id).Take(50)
            .Select(user => new { user.Id, user.Nombre, user.Email, user.Rol, user.FechaCreacion }).ToListAsync(cancellationToken));

    [HttpGet("stats")]
    public async Task<IActionResult> Stats(DateOnly? from, DateOnly? to, CancellationToken cancellationToken)
    {
        if (from > to) return BadRequest(new { mensaje = "Fecha inicial posterior a la fecha final." });
        var turns = context.Conversaciones.AsNoTracking();
        if (from is { } first)
        {
            var start = first.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            turns = turns.Where(turn => turn.Timestamp >= start);
        }
        if (to is { } last)
        {
            var end = last.ToDateTime(TimeOnly.MaxValue, DateTimeKind.Utc);
            turns = turns.Where(turn => turn.Timestamp <= end);
        }

        var totals = await turns.GroupBy(_ => 1).Select(group => new
        {
            Total = group.Count(),
            Positive = group.Count(turn => turn.ValoracionPositiva == true)
        }).SingleOrDefaultAsync(cancellationToken);
        var sessions = await turns.Select(turn => new { turn.SessionId, turn.UsuarioId }).Distinct().CountAsync(cancellationToken);
        var days = await turns.GroupBy(turn => turn.Timestamp.Date)
            .Select(group => new { Day = group.Key, Total = group.Count() })
            .OrderByDescending(day => day.Day).Take(7).ToListAsync(cancellationToken);
        return Ok(new
        {
            Total = totals?.Total ?? 0,
            Sessions = sessions,
            Positive = totals?.Positive ?? 0,
            Days = days.OrderBy(day => day.Day).Select(day => new { Day = DateOnly.FromDateTime(day.Day), day.Total })
        });
    }
}
