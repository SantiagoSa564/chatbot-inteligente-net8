namespace ChatbotApi.Models.Entities;

public sealed class KnowledgeDocument
{
    public Guid Id { get; set; }
    public int OwnerId { get; set; }
    public string Name { get; set; } = "";
    public string Category { get; set; } = "";
    public bool Shared { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<KnowledgeFragment> Fragments { get; set; } = [];
}

public sealed class KnowledgeFragment
{
    public long Id { get; set; }
    public Guid DocumentId { get; set; }
    public KnowledgeDocument Document { get; set; } = null!;
    public int? Page { get; set; }
    public string Text { get; set; } = "";
}
