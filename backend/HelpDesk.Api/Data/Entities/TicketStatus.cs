namespace HelpDesk.Api.Data.Entities;

public enum TicketStatus
{
    New = 1,

    InProgress = 2,

    // value 3 was previously used by Pending
    // retired to preserve historical data semantics

    Resolved = 4,

    Closed = 5,

    Reopened = 6
}