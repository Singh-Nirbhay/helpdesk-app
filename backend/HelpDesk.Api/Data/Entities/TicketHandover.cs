namespace HelpDesk.Api.Data.Entities;

public class TicketHandover
{
    public long Id { get; private set; }

    public int TicketId { get; init; }
    public Ticket Ticket { get; init; } = null!;

    public string? FromUserId { get; init; }
    public ApplicationUser? FromUser { get; init; }

    public string ToUserId { get; init; } = string.Empty;
    public ApplicationUser ToUser { get; init; } = null!;

    public string PerformedByUserId { get; init; } = string.Empty;
    public ApplicationUser PerformedBy { get; init; } = null!;

    public string Reason { get; init; } = string.Empty;

    public DateTimeOffset OccurredAt { get; init; }
}