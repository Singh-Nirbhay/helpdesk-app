namespace HelpDesk.Api.Data.Entities;

public enum TicketAuditEventType
{
    TicketCreated = 1,
    MetadataChanged = 2,
    StatusChanged = 3,
    AssignmentChanged = 4
}