using HelpDesk.Api.DTOs;

namespace HelpDesk.Api.Services;

public interface ITicketService
{
    Task<TicketResult<TicketDetailDto>> CreateAsync(
        CreateTicketRequestDto request,
        TicketCaller caller,
        CancellationToken cancellationToken);

    Task<TicketResult<IReadOnlyList<TicketListItemDto>>> ListAsync(
        TicketCaller caller,
        CancellationToken cancellationToken);

    Task<TicketResult<TicketDetailDto>> GetByIdAsync(
        int id,
        TicketCaller caller,
        CancellationToken cancellationToken);

    Task<TicketResult<TicketDetailDto>> UpdateAsync(
        int id,
        UpdateTicketRequestDto request,
        TicketCaller caller,
        CancellationToken cancellationToken);
}