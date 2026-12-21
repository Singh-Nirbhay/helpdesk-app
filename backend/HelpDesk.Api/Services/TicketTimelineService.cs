using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

public sealed class TicketTimelineService
    : ITicketTimelineService
{
    private readonly HelpDeskDbContext _context;

    public TicketTimelineService(
        HelpDeskDbContext context)
    {
        _context = context;
    }

    public async Task<TicketResult<IReadOnlyList<TicketAuditEventDto>>>
        GetTimelineAsync(
            int ticketId,
            TicketCaller caller,
            CancellationToken cancellationToken)
    {
        if (!TicketQueries.IsSupportedCaller(caller))
        {
            return TicketResult<IReadOnlyList<TicketAuditEventDto>>
                .Forbidden(
                    "You are not permitted to view ticket timelines.");
        }

        if (!await CanViewTicketAsync(
                ticketId, caller, cancellationToken))
        {
            return TicketResult<IReadOnlyList<TicketAuditEventDto>>
                .NotFound("Ticket not found.");
        }

        var timeline = await LoadTimelineAsync(
            ticketId,
            caller,
            cancellationToken);

        return TicketResult<IReadOnlyList<TicketAuditEventDto>>
            .Success(timeline);
    }

    private Task<bool> CanViewTicketAsync(
        int ticketId,
        TicketCaller caller,
        CancellationToken cancellationToken)
    {
        return TicketQueries
            .VisibleTo(_context.Tickets, caller)
            .AsNoTracking()
            .AnyAsync(
                ticket => ticket.Id == ticketId,
                cancellationToken);
    }

    private async Task<IReadOnlyList<TicketAuditEventDto>>
        LoadTimelineAsync(
            int ticketId,
            TicketCaller caller,
            CancellationToken cancellationToken)
    {
        var isCustomer = caller.Role == AppRoles.Customer;

        var events = _context.TicketAuditEvents
            .AsNoTracking()
            .Where(e => e.TicketId == ticketId);

        if (isCustomer)
        {
            events = events.Where(e => e.IsPublic);
        }

        return await events
            .OrderBy(e => e.OccurredAt)
            .ThenBy(e => e.Id)
            .Select(e => new TicketAuditEventDto(
                e.Id,
                e.TicketId,
                e.EventType,

                e.Actor == null
                    ? null
                    : e.Actor.FullName,

                e.ActorRole,
                e.FieldName,
                e.OldValue,
                e.NewValue,

                isCustomer
                    && e.EventType == TicketAuditEventType.AssignmentChanged
                    ? null
                    : e.Note,

                e.IsPublic,
                e.OccurredAt))
            .ToListAsync(cancellationToken);
    }
}