using HelpDesk.Api.DTOs;

namespace HelpDesk.Api.Services;

public interface ITicketTimelineService
{
    Task<TicketResult<IReadOnlyList<TicketAuditEventDto>>>
        GetTimelineAsync(
            int ticketId,
            TicketCaller caller,
            CancellationToken cancellationToken);
}