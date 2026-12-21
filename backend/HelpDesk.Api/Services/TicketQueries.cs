using System.Linq.Expressions;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;

namespace HelpDesk.Api.Services;

internal static class TicketQueries
{
    public static bool IsSupportedCaller(TicketCaller caller)
    {
        return !string.IsNullOrWhiteSpace(caller.UserId)
            && caller.Role is AppRoles.Customer
                or AppRoles.Agent
                or AppRoles.Manager
                or AppRoles.Admin;
    }

    public static IQueryable<Ticket> VisibleTo(
        IQueryable<Ticket> tickets,
        TicketCaller caller)
    {
        if (!IsSupportedCaller(caller))
        {
            return tickets.Where(ticket => false);
        }

        return caller.Role == AppRoles.Customer
            ? tickets.Where(ticket => ticket.CreatedById == caller.UserId)
            : tickets;
    }

    public static readonly Expression<Func<Ticket, TicketListItemDto>>
        ListProjection = ticket => new TicketListItemDto(
            ticket.Id,
            ticket.TicketNumber,
            ticket.Title,
            ticket.Category.Name,
            ticket.Priority.Name,
            ticket.Status,
            ticket.CreatedBy.FullName,
            ticket.AssignedTo == null
                ? null
                : ticket.AssignedTo.FullName,
            ticket.CreatedAt,
            ticket.UpdatedAt,
            ticket.ClosureType,
            ticket.HandoverCount
        );

    public static readonly Expression<Func<Ticket, TicketDetailDto>>
        DetailProjection = ticket => new TicketDetailDto(
            ticket.Id,
            ticket.TicketNumber,
            ticket.Title,
            ticket.Category.Name,
            ticket.Priority.Name,
            ticket.Status,
            ticket.CreatedBy.FullName,
            ticket.AssignedTo == null
                ? null
                : ticket.AssignedTo.FullName,
            ticket.CreatedAt,
            ticket.UpdatedAt,
            ticket.Description,
            ticket.CategoryId,
            ticket.PriorityId,
            ticket.CreatedById,
            ticket.AssignedToId,
            Convert.ToBase64String(ticket.RowVersion),
            ticket.ClosureType,
            ticket.HandoverCount
        );
}