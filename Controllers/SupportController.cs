using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using ChatbotApi.Data;
using ChatbotApi.Models.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace ChatbotApi.Controllers;

[ApiController]
[Authorize]
[Route("api/support")]
public sealed class SupportController(ApplicationDbContext context) : ControllerBase
{
    private int OwnerId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        return Ok(await context.SupportTickets.AsNoTracking().Where(ticket => ticket.OwnerId == owner)
            .OrderByDescending(ticket => ticket.RepliedAt != null && ticket.ReadAt == null)
            .ThenByDescending(ticket => ticket.CreatedAt).Take(100).ToListAsync(cancellationToken));
    }

    [HttpPost]
    [EnableRateLimiting("chat")]
    public async Task<IActionResult> Create(TicketInput input, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(input.Message)) return BadRequest(new { mensaje = "Describe cómo podemos ayudarte." });
        var ticket = new SupportTicket
        {
            Id = Guid.NewGuid(), OwnerId = OwnerId, Message = input.Message.Trim(), CreatedAt = DateTime.UtcNow
        };
        context.SupportTickets.Add(ticket);
        await context.SaveChangesAsync(cancellationToken);
        return StatusCode(201, new { ticket.Id, ticket.CreatedAt });
    }

    [HttpPut("{id:guid}/read")]
    public async Task<IActionResult> MarkRead(Guid id, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        await context.SupportTickets.Where(ticket => ticket.Id == id && ticket.OwnerId == owner
                && ticket.RepliedAt != null && ticket.ReadAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(ticket => ticket.ReadAt, DateTime.UtcNow), cancellationToken);
        return NoContent();
    }

    [Authorize(Roles = "Admin")]
    [HttpGet("inbox")]
    public async Task<IActionResult> Inbox(CancellationToken cancellationToken) =>
        Ok(await context.SupportTickets.AsNoTracking().Where(ticket => ticket.RepliedAt == null)
            .OrderBy(ticket => ticket.CreatedAt).Take(100).ToListAsync(cancellationToken));

    [Authorize(Roles = "Admin")]
    [HttpPut("inbox/{id:guid}")]
    public async Task<IActionResult> Reply(Guid id, ReplyInput input, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(input.Reply)) return BadRequest(new { mensaje = "Escribe una respuesta." });
        string reply = input.Reply.Trim();
        int changed = await context.SupportTickets.Where(ticket => ticket.Id == id && ticket.RepliedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(ticket => ticket.Reply, reply)
                .SetProperty(ticket => ticket.RepliedAt, DateTime.UtcNow), cancellationToken);
        return changed == 0 ? Conflict(new { mensaje = "La solicitud ya fue atendida o no está disponible." }) : NoContent();
    }

    public sealed record TicketInput([Required, MaxLength(1500)] string Message);
    public sealed record ReplyInput([Required, MaxLength(3000)] string Reply);
}
