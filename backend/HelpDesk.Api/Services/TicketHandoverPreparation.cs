using HelpDesk.Api.Common;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Validators;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

internal sealed record PreparedTicketHandover(
    Ticket Ticket,
    string ToUserId,
    string ToUserName,
    string Reason);

internal static class TicketHandoverPreparation
{
    public static async Task<TicketResult<PreparedTicketHandover>>
        PrepareAsync(
            HelpDeskDbContext context,
            int ticketId,
            HandoverTicketRequestDto request,
            TicketCaller caller,
            CancellationToken cancellationToken)
    {
        if (!CanPerformHandover(caller))
        {
            return TicketResult<PreparedTicketHandover>.Forbidden(
                "You are not permitted to hand over tickets.");
        }

        var ticket = await FindTicketAsync(
            context,
            ticketId,
            cancellationToken);

        if (ticket is null)
        {
            return TicketResult<PreparedTicketHandover>.NotFound(
                "Ticket not found.");
        }

        if (IsAgentWithoutOwnership(ticket, caller))
        {
            return TicketResult<PreparedTicketHandover>.Forbidden(
                "Only a manager, admin, or the currently assigned agent can hand over this ticket.");
        }

        if (ticket.Status == TicketStatus.Closed)
        {
            return TicketResult<PreparedTicketHandover>.Conflict(
                "Closed tickets cannot be handed over.");
        }

        if (!RowVersionParser.IsValid(request.RowVersion))
        {
            return TicketResult<PreparedTicketHandover>.InvalidInput(
                "A valid ticket version must be provided.");
        }

        if (HasStaleRowVersion(ticket, request.RowVersion))
        {
            return TicketResult<PreparedTicketHandover>.Conflict(
                "The ticket has changed since you opened it. "
                + "Reload it and try again.");
        }

        var validationError = ValidateRequest(request);

        if (validationError is not null)
        {
            return TicketResult<PreparedTicketHandover>.InvalidInput(
                validationError);
        }

        return await PrepareRecipientAsync(
            context,
            ticket,
            request,
            cancellationToken);
    }

    private static bool CanPerformHandover(TicketCaller caller)
    {
        return TicketQueries.IsSupportedCaller(caller)
            && caller.Role is (
                AppRoles.Agent
                or AppRoles.Manager
                or AppRoles.Admin);
    }

    private static Task<Ticket?> FindTicketAsync(
        HelpDeskDbContext context,
        int ticketId,
        CancellationToken cancellationToken)
    {
        return context.Tickets
            .AsTracking()
            .Include(ticket => ticket.AssignedTo)
            .SingleOrDefaultAsync(
                ticket => ticket.Id == ticketId,
                cancellationToken);
    }

    private static bool IsAgentWithoutOwnership(
        Ticket ticket,
        TicketCaller caller)
    {
        return caller.Role == AppRoles.Agent
            && !string.Equals(
                ticket.AssignedToId,
                caller.UserId,
                StringComparison.Ordinal);
    }

    private static bool HasStaleRowVersion(
        Ticket ticket,
        string? rowVersion)
    {
        var currentVersion = Convert.ToBase64String(
            ticket.RowVersion);

        return !string.Equals(
            currentVersion,
            rowVersion,
            StringComparison.Ordinal);
    }

    private static string? ValidateRequest(
        HandoverTicketRequestDto request)
    {
        var validator = new HandoverTicketRequestValidator();

        var result = validator.Validate(request);

        return result.IsValid
            ? null
            : result.Errors[0].ErrorMessage;
    }

    private static async Task<TicketResult<PreparedTicketHandover>>
        PrepareRecipientAsync(
            HelpDeskDbContext context,
            Ticket ticket,
            HandoverTicketRequestDto request,
            CancellationToken cancellationToken)
    {
        var recipient = await EligibleAssigneeQuery
            .Create(context)
            .AsNoTracking()
            .Where(user => user.Id == request.ToUserId)
            .Select(user => new
            {
                user.Id,
                user.FullName
            })
            .SingleOrDefaultAsync(cancellationToken);

        if (recipient is null)
        {
            return TicketResult<PreparedTicketHandover>.InvalidInput(
                "The selected recipient is invalid or ineligible.");
        }

        if (string.Equals(
                ticket.AssignedToId,
                recipient.Id,
                StringComparison.Ordinal))
        {
            return TicketResult<PreparedTicketHandover>.Conflict(
                "The ticket is already assigned to this user.");
        }

        var prepared = new PreparedTicketHandover(
            ticket,
            recipient.Id,
            recipient.FullName,
            request.Reason!.Trim());

        return TicketResult<PreparedTicketHandover>
            .Success(prepared);
    }
}