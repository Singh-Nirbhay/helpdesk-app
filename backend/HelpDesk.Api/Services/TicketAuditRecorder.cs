using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.Services;

public sealed class TicketAuditRecorder : ITicketAuditRecorder
{
    private readonly HelpDeskDbContext _context;

    public TicketAuditRecorder(HelpDeskDbContext context)
    {
        _context = context;
    }

    public void Record(
        Ticket ticket,
        TicketAuditEventType eventType,
        TicketCaller? actor,
        DateTimeOffset occurredAt,
        string? fieldName = null,
        string? oldValue = null,
        string? newValue = null,
        string? note = null,
        bool isPublic = false)
    {
        var auditEvent = new TicketAuditEvent
        {
            Ticket = ticket,
            EventType = eventType,
            ActorUserId = actor?.UserId,
            ActorRole = actor?.Role,
            FieldName = fieldName,
            OldValue = oldValue,
            NewValue = newValue,
            Note = note,
            IsPublic = isPublic,
            OccurredAt = occurredAt
        };

        _context.TicketAuditEvents.Add(auditEvent);
    }
}