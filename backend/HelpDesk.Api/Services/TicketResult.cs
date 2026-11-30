namespace HelpDesk.Api.Services;

public enum TicketResultStatus
{
    Success,
    InvalidInput,
    Forbidden,
    NotFound,
    Conflict
}

public sealed class TicketResult<T> where T : class
{
    public TicketResultStatus Status { get; }

    public T? Value { get; }

    public string? Error { get; }

    private TicketResult(
        TicketResultStatus status,
        T? value,
        string? error)
    {
        Status = status;
        Value = value;
        Error = error;
    }

    public static TicketResult<T> Success(T value)
    {
        ArgumentNullException.ThrowIfNull(value);

        return new(TicketResultStatus.Success, value, null);
    }

    public static TicketResult<T> InvalidInput(string error)
        => Failure(TicketResultStatus.InvalidInput, error);

    public static TicketResult<T> Forbidden(string error)
        => Failure(TicketResultStatus.Forbidden, error);

    public static TicketResult<T> NotFound(string error)
        => Failure(TicketResultStatus.NotFound, error);

    public static TicketResult<T> Conflict(string error)
        => Failure(TicketResultStatus.Conflict, error);

    private static TicketResult<T> Failure(
        TicketResultStatus status,
        string error)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(error);

        return new(status, null, error);
    }
}