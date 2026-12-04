using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using System.Text;
using System.Xml;
using ChatbotApi.Data;
using ChatbotApi.Models.Entities;
using ChatbotApi.Services.Implementations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace ChatbotApi.Controllers;

[ApiController]
[Authorize]
[Route("api/documents")]
public sealed class DocumentsController(ApplicationDbContext context) : ControllerBase
{
    private int OwnerId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet]
    public async Task<IActionResult> List([FromQuery, MaxLength(120)] string? q, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        var query = context.KnowledgeDocuments.AsNoTracking().Where(document => document.OwnerId == owner || document.Shared);
        if (!string.IsNullOrWhiteSpace(q))
        {
            string term = q.Trim().ToLowerInvariant();
            query = query.Where(document => document.Name.ToLower().Contains(term) || document.Category.ToLower().Contains(term));
        }
        return Ok(await query.OrderByDescending(document => document.UpdatedAt).Take(100)
            .Select(document => new { document.Id, document.Name, document.Category, document.Shared, document.UpdatedAt,
                CanEdit = document.OwnerId == owner }).ToListAsync(cancellationToken));
    }

    [HttpPost]
    [EnableRateLimiting("chat")]
    [RequestSizeLimit(DocumentTextExtractor.MaximumBytes + 32768)]
    public async Task<IActionResult> Upload([FromForm] UploadDocument input, CancellationToken cancellationToken)
    {
        if (input.Shared && !User.IsInRole("Admin")) return Forbid();
        string name = string.IsNullOrWhiteSpace(input.Name) ? Path.GetFileName(input.File.FileName.Replace('\\', '/')) : input.Name.Trim();
        if (name.Length is 0 or > 120 || name.Any(char.IsControl))
            return BadRequest(new { mensaje = "Indique un nombre de hasta 120 caracteres sin caracteres de control." });

        var fragments = await Extract(input.File, cancellationToken);
        if (fragments.Result is not null) return fragments.Result;

        var document = new KnowledgeDocument
        {
            Id = Guid.NewGuid(), OwnerId = OwnerId, Name = name, Category = input.Category?.Trim() ?? "",
            Shared = input.Shared, UpdatedAt = DateTime.UtcNow,
            Fragments = fragments.Value!
        };
        context.KnowledgeDocuments.Add(document);
        await context.SaveChangesAsync(cancellationToken);
        return StatusCode(201, new { document.Id, document.Name, document.Category, document.Shared, document.UpdatedAt, CanEdit = true });
    }

    [HttpPut("{id:guid}/content")]
    [EnableRateLimiting("chat")]
    [RequestSizeLimit(DocumentTextExtractor.MaximumBytes + 32768)]
    public async Task<IActionResult> Replace(Guid id, [FromForm] UploadDocument input, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        var document = await context.KnowledgeDocuments.Include(item => item.Fragments)
            .SingleOrDefaultAsync(item => item.Id == id && item.OwnerId == owner, cancellationToken);
        if (document is null) return NotFound();

        var fragments = await Extract(input.File, cancellationToken);
        if (fragments.Result is not null) return fragments.Result;
        context.KnowledgeFragments.RemoveRange(document.Fragments);
        document.Fragments = fragments.Value!;
        document.UpdatedAt = DateTime.UtcNow;
        try { await context.SaveChangesAsync(cancellationToken); }
        catch (DbUpdateConcurrencyException) { return Conflict(new { mensaje = "El documento cambió mientras lo reemplazabas. Actualiza la lista." }); }
        return NoContent();
    }

    private async Task<ActionResult<List<KnowledgeFragment>>> Extract(IFormFile file, CancellationToken cancellationToken)
    {
        try
        {
            var extracted = await DocumentTextExtractor.Extract(file, cancellationToken);
            return extracted.Select(fragment => new KnowledgeFragment { Page = fragment.Page, Text = fragment.Text }).ToList();
        }
        catch (NotSupportedException error) { return StatusCode(503, new { mensaje = error.Message }); }
        catch (InvalidDataException error) { return UnprocessableEntity(new { mensaje = error.Message }); }
        catch (DecoderFallbackException) { return UnprocessableEntity(new { mensaje = "El archivo de texto debe estar codificado en UTF-8." }); }
        catch (XmlException) { return UnprocessableEntity(new { mensaje = "El documento DOCX no es válido." }); }
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, DocumentUpdate input, CancellationToken cancellationToken)
    {
        if (input.Shared && !User.IsInRole("Admin")) return Forbid();
        string name = input.Name.Trim();
        if (name.Length == 0 || name.Any(char.IsControl)) return BadRequest(new { mensaje = "Indique un nombre válido." });
        int owner = OwnerId;
        int affected = await context.KnowledgeDocuments.Where(document => document.Id == id && document.OwnerId == owner)
            .ExecuteUpdateAsync(setters => setters.SetProperty(document => document.Name, name)
                .SetProperty(document => document.Category, input.Category ?? "")
                .SetProperty(document => document.Shared, input.Shared)
                .SetProperty(document => document.UpdatedAt, DateTime.UtcNow), cancellationToken);
        return affected == 0 ? NotFound() : NoContent();
    }

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken cancellationToken)
    {
        int owner = OwnerId;
        int affected = await context.KnowledgeDocuments.Where(document => document.Id == id && document.OwnerId == owner)
            .ExecuteDeleteAsync(cancellationToken);
        return affected == 0 ? NotFound() : NoContent();
    }

    public sealed class UploadDocument
    {
        [Required] public IFormFile File { get; set; } = null!;
        [MaxLength(120)] public string? Name { get; set; }
        [MaxLength(100)] public string? Category { get; set; }
        public bool Shared { get; set; }
    }

    public sealed record DocumentUpdate([Required, MaxLength(120)] string Name, [MaxLength(100)] string? Category, bool Shared);
}
