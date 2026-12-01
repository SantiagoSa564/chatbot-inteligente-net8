namespace ChatbotApi.Services.Interfaces
{
    /// <summary>
    /// Turno previo de la conversación enviado al proveedor de IA.
    /// El rol debe ser "user" o "assistant".
    /// </summary>
    public sealed record ChatTurn(string Role, string Content);

    public interface IAiIntegrationService
    {
        Task<string> GenerateResponseAsync(string userQuestion, IReadOnlyList<ChatTurn>? history = null);
    }
}
