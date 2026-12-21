using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.Services;

public interface ITicketAuditRecorder
{
    /// <summary>
    /// Stages an audit event in the current database unit of work.
    /// The calling service owns persistence and transaction boundaries.
    /// </summary>
    void Record(
        Ticket ticket,
        TicketAuditEventType eventType,
        TicketCaller? actor,
        DateTimeOffset occurredAt,
        string? fieldName = null,
        string? oldValue = null,
        string? newValue = null,
        string? note = null,
        bool isPublic = false);
}