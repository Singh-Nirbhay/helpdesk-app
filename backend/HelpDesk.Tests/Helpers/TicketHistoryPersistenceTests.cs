
using System;
using System.Threading.Tasks;
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace HelpDesk.Tests.Helpers;

public sealed class TicketHistoryPersistenceTests
{
    [Fact]
    public async Task Appending_audit_event_preserves_ticket_row_version()
    {
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        var originalVersion = ticket.RowVersion;

        await using var context = factory.CreateContext();

        var auditEvent = new TicketAuditEvent
        {
            TicketId = ticket.Id,
            EventType = TicketAuditEventType.TicketCreated,
            ActorUserId = TestDbContextFactory.Customer1Id,
            ActorRole = "Customer",
            IsPublic = true,
            OccurredAt = DateTimeOffset.UtcNow
        };

        context.TicketAuditEvents.Add(auditEvent);

        await context.SaveChangesAsync();

        await using var verificationContext =
            factory.CreateContext();

        var storedTicket = await verificationContext.Tickets
            .SingleAsync(t => t.Id == ticket.Id);

        var storedEvent =
            await verificationContext.TicketAuditEvents
                .SingleAsync(e => e.TicketId == ticket.Id);

        Assert.Equal(originalVersion, storedTicket.RowVersion);

        Assert.Equal(
            TicketAuditEventType.TicketCreated,
            storedEvent.EventType);

        Assert.True(storedEvent.IsPublic);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(false, true)]
    public async Task History_records_cannot_be_modified_or_deleted(
        bool isAuditEvent,
        bool delete)
    {
        using var factory = new TestDbContextFactory();

        var seeded = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var ticket = await context.Tickets
            .SingleAsync(t => t.Id == seeded.Id);

        var now = DateTimeOffset.UtcNow;

        ticket.AssignedToId = TestDbContextFactory.AgentId;
        ticket.UpdatedAt = now;

        var auditEvent = new TicketAuditEvent
        {
            TicketId = ticket.Id,
            EventType = TicketAuditEventType.AssignmentChanged,
            ActorUserId = TestDbContextFactory.ManagerId,
            ActorRole = "Manager",
            FieldName = "AssignedToId",
            NewValue = TestDbContextFactory.AgentId,
            OccurredAt = now
        };

        var handover = new TicketHandover
        {
            TicketId = ticket.Id,
            FromUserId = null,
            ToUserId = TestDbContextFactory.AgentId,
            PerformedByUserId = TestDbContextFactory.ManagerId,
            Reason = "Initial assignment",
            OccurredAt = now
        };

        context.TicketAuditEvents.Add(auditEvent);
        context.TicketHandovers.Add(handover);

        await context.SaveChangesAsync();

        object history = isAuditEvent
            ? auditEvent
            : handover;

        if (delete)
        {
            context.Remove(history);
        }
        else
        {
            context.Entry(history)
                .Property("OccurredAt")
                .CurrentValue = now.AddMinutes(1);
        }

        var exception =
            await Assert.ThrowsAsync<InvalidOperationException>(
                () => context.SaveChangesAsync());

        Assert.Contains("append-only", exception.Message);
    }
}
