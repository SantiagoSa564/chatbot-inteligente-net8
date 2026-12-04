using System.ComponentModel.DataAnnotations;

namespace ChatbotApi.Models.Entities;

public sealed class AssistantSetting
{
    public int Id { get; set; }
    [MaxLength(1500)] public string Instructions { get; set; } = "";
}
