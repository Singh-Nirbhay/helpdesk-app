using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

internal static class TicketHandoverPersistence
{
    public static async Task<TicketResult<TicketHandover>>
        PersistAsync(
            HelpDeskDbContext context,
            PreparedTicketHandover prepared,
            TicketCaller caller,
            TimeProvider timeProvider,
            ITicketAuditRecorder auditRecorder,
            CancellationToken cancellationToken)
    {
        var ticket = prepared.Ticket;
        var now = timeProvider.GetUtcNow();

        TicketHandover handover;

        try
        {
            var previousAssigneeName =
                GetPreviousAssigneeName(ticket);

            handover = BuildHandover(
                prepared, caller, now);

            ApplyOwnershipChange(
                prepared, now);

            context.TicketHandovers.Add(handover);

            auditRecorder.Record(
                ticket,
                TicketAuditEventType.AssignmentChanged,
                caller,
                now,
                fieldName: "AssignedTo",
                oldValue: previousAssigneeName,
                newValue: prepared.ToUserName,
                note: prepared.Reason,
                isPublic: true);

            await context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            DetachFailedHandover(context, ticket);

            return TicketResult<TicketHandover>.Conflict(
                "The ticket was modified by another user. "
                + "Reload it and try again.");
        }
        catch
        {
            DetachFailedHandover(context, ticket);
            throw;
        }

        return TicketResult<TicketHandover>.Success(handover);
    }

    private static string GetPreviousAssigneeName(Ticket ticket)
    {
        if (ticket.AssignedToId is null)
        {
            return "Unassigned";
        }

        return ticket.AssignedTo?.FullName
            ?? throw new InvalidOperationException(
                "The current ticket assignee was not loaded.");
    }

    private static TicketHandover BuildHandover(
        PreparedTicketHandover prepared,
        TicketCaller caller,
        DateTimeOffset now)
    {
        return new TicketHandover
        {
            Ticket = prepared.Ticket,
            FromUserId = prepared.Ticket.AssignedToId,
            ToUserId = prepared.ToUserId,
            PerformedByUserId = caller.UserId,
            Reason = prepared.Reason,
            OccurredAt = now
        };
    }

    private static void ApplyOwnershipChange(
        PreparedTicketHandover prepared,
        DateTimeOffset now)
    {
        var ticket = prepared.Ticket;

        if (ticket.AssignedToId is not null)
        {
            ticket.HandoverCount =
                checked(ticket.HandoverCount + 1);
        }

        ticket.AssignedToId = prepared.ToUserId;
        ticket.UpdatedAt = now;
    }

    private static void DetachFailedHandover(
        HelpDeskDbContext context,
        Ticket ticket)
    {
        var handoverEntries = context.ChangeTracker
            .Entries<TicketHandover>()
            .Where(entry =>
                entry.State == EntityState.Added
                && ReferenceEquals(entry.Entity.Ticket, ticket))
            .ToArray();

        var auditEntries = context.ChangeTracker
            .Entries<TicketAuditEvent>()
            .Where(entry =>
                entry.State == EntityState.Added
                && ReferenceEquals(entry.Entity.Ticket, ticket))
            .ToArray();

        foreach (var entry in handoverEntries)
        {
            entry.State = EntityState.Detached;
        }

        foreach (var entry in auditEntries)
        {
            entry.State = EntityState.Detached;
        }

        context.Entry(ticket).State = EntityState.Detached;
    }
}