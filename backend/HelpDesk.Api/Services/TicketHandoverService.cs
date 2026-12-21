using HelpDesk.Api.Data;
using HelpDesk.Api.DTOs;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

public sealed class TicketHandoverService : ITicketHandoverService
{
    private readonly HelpDeskDbContext _context;
    private readonly TimeProvider _timeProvider;
    private readonly ITicketAuditRecorder _auditRecorder;

    public TicketHandoverService(
        HelpDeskDbContext context,
        TimeProvider timeProvider,
        ITicketAuditRecorder auditRecorder)
    {
        _context = context;
        _timeProvider = timeProvider;
        _auditRecorder = auditRecorder;
    }

    public async Task<TicketResult<TicketHandoverDto>> HandoverAsync(
        int ticketId,
        HandoverTicketRequestDto request,
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        var preparation = await TicketHandoverPreparation.PrepareAsync(
            _context,
            ticketId,
            request,
            caller,
            cancellationToken);

        if (preparation.Status != TicketResultStatus.Success)
        {
            return MapFailure(preparation);
        }

        var persistence = await TicketHandoverPersistence.PersistAsync(
            _context,
            preparation.Value!,
            caller,
            _timeProvider,
            _auditRecorder,
            cancellationToken);

        if (persistence.Status != TicketResultStatus.Success)
        {
            return MapFailure(persistence);
        }

        var response = await LoadResponseAsync(
            persistence.Value!.Id,
            cancellationToken);

        return TicketResult<TicketHandoverDto>.Success(response);
    }

    private async Task<TicketHandoverDto> LoadResponseAsync(
        long handoverId,
        CancellationToken cancellationToken)
    {
        var history = await _context.TicketHandovers
            .AsNoTracking()
            .Where(handover => handover.Id == handoverId)
            .Select(handover => new
            {
                handover.Id,
                handover.TicketId,

                handover.FromUserId,
                FromUserName = handover.FromUser == null
                    ? null
                    : handover.FromUser.FullName,

                handover.ToUserId,
                ToUserName = handover.ToUser.FullName,

                handover.PerformedByUserId,
                PerformedByUserName = handover.PerformedBy.FullName,

                handover.Reason,
                handover.OccurredAt
            })
            .SingleAsync(cancellationToken);

        var ticket = await _context.Tickets
            .AsNoTracking()
            .Where(ticket => ticket.Id == history.TicketId)
            .Select(TicketQueries.DetailProjection)
            .SingleAsync(cancellationToken);

        return new TicketHandoverDto(
            Id: history.Id,
            FromUserId: history.FromUserId,
            FromUserName: history.FromUserName,
            ToUserId: history.ToUserId,
            ToUserName: history.ToUserName,
            PerformedByUserId: history.PerformedByUserId,
            PerformedByUserName: history.PerformedByUserName,
            Reason: history.Reason,
            OccurredAt: history.OccurredAt,
            Ticket: ticket);
    }

    private static TicketResult<TicketHandoverDto> MapFailure<T>(
        TicketResult<T> result)
        where T : class
    {
        var error = result.Error
            ?? throw new InvalidOperationException(
                "A failed handover result must contain an error.");

        return result.Status switch
        {
            TicketResultStatus.InvalidInput =>
                TicketResult<TicketHandoverDto>.InvalidInput(error),

            TicketResultStatus.Forbidden =>
                TicketResult<TicketHandoverDto>.Forbidden(error),

            TicketResultStatus.NotFound =>
                TicketResult<TicketHandoverDto>.NotFound(error),

            TicketResultStatus.Conflict =>
                TicketResult<TicketHandoverDto>.Conflict(error),

            _ => throw new InvalidOperationException(
                $"Unexpected handover result status: {result.Status}.")
        };
    }
}