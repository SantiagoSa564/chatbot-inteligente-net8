using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using ChatbotApi.Data;
using ChatbotApi.Models.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ChatbotApi.Controllers;

[ApiController]
[Authorize]
[Route("api/chat/sessions")]
public sealed class ChatSessionsController(ApplicationDbContext context) : ControllerBase
{
    private int OwnerId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet]
    public async Task<IActionResult> List([FromQuery, Range(0, int.MaxValue)] int offset, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        var groups = await context.Conversaciones.AsNoTracking()
            .Where(turn => turn.UsuarioId == owner)
            .GroupBy(turn => turn.SessionId)
            .Select(group => new
            {
                SessionId = group.Key,
                CreatedAt = group.Min(turn => turn.Timestamp),
                UpdatedAt = group.Max(turn => turn.Timestamp),
                Question = group.OrderBy(turn => turn.Timestamp).ThenBy(turn => turn.Id)
                    .Select(turn => turn.PreguntaUsuario).First()
            })
            .OrderByDescending(session => session.UpdatedAt).ThenBy(session => session.SessionId)
            .Skip(offset).Take(100).ToListAsync(cancellationToken);
        var ids = groups.Select(group => group.SessionId).ToArray();
        var metadata = await context.ChatSessions.AsNoTracking()
            .Where(session => session.UsuarioId == owner && ids.Contains(session.SessionId))
            .ToDictionaryAsync(session => session.SessionId, cancellationToken);

        return Ok(groups.Select(group =>
        {
            metadata.TryGetValue(group.SessionId, out var session);
            return new
            {
                group.SessionId,
                group.CreatedAt,
                group.UpdatedAt,
                Title = session?.Title ?? group.Question[..Math.Min(60, group.Question.Length)],
                Favorite = session?.Favorite ?? false,
                Archived = session?.Archived ?? false
            };
        }));
    }

    [HttpPut("{sessionId:guid}")]
    public async Task<IActionResult> Update(Guid sessionId, SessionUpdate update, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(update.Title)) return BadRequest(new { mensaje = "Indique un título." });
        int owner = OwnerId;
        var createdAt = await context.Conversaciones.Where(turn => turn.UsuarioId == owner && turn.SessionId == sessionId)
            .MinAsync(turn => (DateTime?)turn.Timestamp, cancellationToken);
        if (createdAt is null) return NotFound();

        // UPSERT keeps concurrent edits from racing to insert a duplicate metadata row.
        await context.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "ChatSessions" ("UsuarioId", "SessionId", "Title", "Favorite", "Archived", "CreatedAt", "UpdatedAt")
            VALUES ({owner}, {sessionId}, {update.Title.Trim()}, {update.Favorite}, {update.Archived}, {createdAt.Value}, {DateTime.UtcNow})
            ON CONFLICT ("UsuarioId", "SessionId") DO UPDATE SET
              "Title" = EXCLUDED."Title", "Favorite" = EXCLUDED."Favorite", "Archived" = EXCLUDED."Archived", "UpdatedAt" = EXCLUDED."UpdatedAt"
            """, cancellationToken);
        return NoContent();
    }

    [HttpDelete("{sessionId:guid}")]
    public async Task<IActionResult> Delete(Guid sessionId, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken);
        await context.ChatSessions.Where(session => session.UsuarioId == owner && session.SessionId == sessionId)
            .ExecuteDeleteAsync(cancellationToken);
        await context.Conversaciones.Where(turn => turn.UsuarioId == owner && turn.SessionId == sessionId)
            .ExecuteDeleteAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return NoContent();
    }

    [HttpPut("messages/{messageId:int}/rating")]
    public async Task<IActionResult> Rate(int messageId, RatingUpdate update, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        int affected = await context.Conversaciones.Where(turn => turn.UsuarioId == owner && turn.Id == messageId)
            .ExecuteUpdateAsync(setters => setters.SetProperty(turn => turn.ValoracionPositiva, update.Positive), cancellationToken);
        return affected == 0 ? NotFound() : NoContent();
    }

    public sealed record SessionUpdate([Required, MaxLength(120)] string Title, bool Favorite, bool Archived);
    public sealed record RatingUpdate(bool? Positive);
}
