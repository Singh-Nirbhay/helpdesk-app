namespace HelpDesk.Api.Data.Entities;

public class TicketAuditEvent
{
    public long Id { get; private set; }

    public int TicketId { get; init; }
    public Ticket Ticket { get; init; } = null!;

    public TicketAuditEventType EventType { get; init; }

    public string? ActorUserId { get; init; }
    public ApplicationUser? Actor { get; init; }

    public string? ActorRole { get; init; }

    public string? FieldName { get; init; }

    public string? OldValue { get; init; }

    public string? NewValue { get; init; }

    public string? Note { get; init; }

    public bool IsPublic { get; init; } = false;

    public DateTimeOffset OccurredAt { get; init; }
}