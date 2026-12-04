namespace ChatbotApi.Services.Implementations;

public sealed class ApiActivity
{
    private long _failures;
    private long _throttled;

    public DateTime StartedAt { get; } = DateTime.UtcNow;
    public long Failures => Interlocked.Read(ref _failures);
    public long Throttled => Interlocked.Read(ref _throttled);

    public void Record(int status)
    {
        if (status >= 500) Interlocked.Increment(ref _failures);
        else if (status == StatusCodes.Status429TooManyRequests) Interlocked.Increment(ref _throttled);
    }
}
