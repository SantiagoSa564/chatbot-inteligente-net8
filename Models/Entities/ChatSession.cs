using System.ComponentModel.DataAnnotations;

namespace ChatbotApi.Models.Entities;

public sealed class ChatSession
{
    public int UsuarioId { get; set; }
    public Guid SessionId { get; set; }
    [MaxLength(120)]
    public string Title { get; set; } = string.Empty;
    public bool Favorite { get; set; }
    public bool Archived { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}
