using System.ComponentModel.DataAnnotations;

namespace ChatbotApi.Models.Entities;

public sealed class SupportTicket
{
    public Guid Id { get; set; }
    public int OwnerId { get; set; }
    [MaxLength(1500)] public string Message { get; set; } = "";
    [MaxLength(3000)] public string? Reply { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? RepliedAt { get; set; }
    public DateTime? ReadAt { get; set; }
}
