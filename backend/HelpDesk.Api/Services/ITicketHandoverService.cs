using HelpDesk.Api.DTOs;

namespace HelpDesk.Api.Services;

public interface ITicketHandoverService
{
    Task<TicketResult<TicketHandoverDto>> HandoverAsync(
        int ticketId,
        HandoverTicketRequestDto request,
        TicketCaller caller,
        CancellationToken cancellationToken);
}