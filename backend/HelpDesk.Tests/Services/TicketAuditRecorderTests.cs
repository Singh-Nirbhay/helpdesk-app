using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.Services;
using HelpDesk.Tests.Helpers;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace HelpDesk.Tests.Services;

public sealed class TicketAuditRecorderTests
{
    private static readonly DateTimeOffset FixedTime =
        new(2026, 12, 8, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task Record_stages_event_without_saving_independently()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seededTicket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var ticket = await context.Tickets
            .SingleAsync(t => t.Id == seededTicket.Id);

        var originalVersion = ticket.RowVersion.ToArray();

        var caller = new TicketCaller(
            TestDbContextFactory.AgentId,
            AppRoles.Agent);

        var recorder = new TicketAuditRecorder(context);

        // Act
        recorder.Record(
            ticket,
            TicketAuditEventType.MetadataChanged,
            caller,
            FixedTime,
            fieldName: nameof(Ticket.Title),
            oldValue: ticket.Title,
            newValue: "Updated title",
            note: "Audit test",
            isPublic: true);

        // Assert: the audit event is staged.
        var entry = Assert.Single(
            context.ChangeTracker.Entries<TicketAuditEvent>());

        Assert.Equal(EntityState.Added, entry.State);
        Assert.Same(ticket, entry.Entity.Ticket);

        // Assert: nothing has been persisted yet.
        await using var verificationContext =
            factory.CreateContext();

        Assert.False(await verificationContext.TicketAuditEvents
            .AnyAsync());

        // Persist explicitly as the calling service would.
        await context.SaveChangesAsync();

        var persisted = await verificationContext.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync();

        Assert.Equal(ticket.Id, persisted.TicketId);
        Assert.Equal(
            TicketAuditEventType.MetadataChanged,
            persisted.EventType);

        Assert.Equal(caller.UserId, persisted.ActorUserId);
        Assert.Equal(caller.Role, persisted.ActorRole);
        Assert.Equal(nameof(Ticket.Title), persisted.FieldName);
        Assert.Equal(ticket.Title, persisted.OldValue);
        Assert.Equal("Updated title", persisted.NewValue);
        Assert.Equal("Audit test", persisted.Note);
        Assert.Equal(FixedTime, persisted.OccurredAt);
        Assert.True(persisted.IsPublic);

        var persistedTicket = await verificationContext.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == ticket.Id);

        Assert.Equal(originalVersion, persistedTicket.RowVersion);
    }

    [Fact]
    public async Task Record_links_new_ticket_using_generated_id()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var ticket = BuildNewTicket();

        var caller = new TicketCaller(
            TestDbContextFactory.Customer1Id,
            AppRoles.Customer);

        var recorder = new TicketAuditRecorder(context);

        // Act
        context.Tickets.Add(ticket);

        recorder.Record(
            ticket,
            TicketAuditEventType.TicketCreated,
            caller,
            FixedTime,
            newValue: ticket.Status.ToString(),
            isPublic: true);

        await using var verificationContext =
            factory.CreateContext();

        // Neither record should exist before saving.
        Assert.False(await verificationContext.Tickets.AnyAsync());
        Assert.False(await verificationContext.TicketAuditEvents.AnyAsync());

        // Persist both entities with one SaveChanges call.
        await context.SaveChangesAsync();

        // Assert
        Assert.True(ticket.Id > 0);

        var persistedTicket = await verificationContext.Tickets
            .AsNoTracking()
            .SingleAsync();

        var persistedEvent = await verificationContext.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync();

        Assert.Equal(ticket.Id, persistedTicket.Id);
        Assert.Equal(persistedTicket.Id, persistedEvent.TicketId);

        Assert.Equal(
            TicketAuditEventType.TicketCreated,
            persistedEvent.EventType);

        Assert.Equal("New", persistedEvent.NewValue);
        Assert.Equal(FixedTime, persistedTicket.CreatedAt);
        Assert.Equal(FixedTime, persistedEvent.OccurredAt);
    }

    [Fact]
    public async Task Record_supports_system_actor_and_private_default()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seededTicket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var ticket = await context.Tickets
            .SingleAsync(t => t.Id == seededTicket.Id);

        var recorder = new TicketAuditRecorder(context);

        // Act
        recorder.Record(
            ticket,
            TicketAuditEventType.MetadataChanged,
            actor: null,
            occurredAt: FixedTime);

        await context.SaveChangesAsync();

        // Assert
        await using var verificationContext =
            factory.CreateContext();

        var persisted = await verificationContext.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync();

        Assert.Null(persisted.ActorUserId);
        Assert.Null(persisted.ActorRole);
        Assert.Null(persisted.FieldName);
        Assert.Null(persisted.OldValue);
        Assert.Null(persisted.NewValue);
        Assert.Null(persisted.Note);

        Assert.False(persisted.IsPublic);
        Assert.Equal(FixedTime, persisted.OccurredAt);
    }

    [Fact]
    public async Task Failed_audit_insert_rolls_back_ticket_creation()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var ticket = BuildNewTicket();

        var invalidCaller = new TicketCaller(
            "nonexistent-audit-actor",
            AppRoles.Customer);

        var recorder = new TicketAuditRecorder(context);

        context.Tickets.Add(ticket);

        recorder.Record(
            ticket,
            TicketAuditEventType.TicketCreated,
            invalidCaller,
            FixedTime,
            newValue: ticket.Status.ToString(),
            isPublic: true);

        // Act: the invalid actor FK causes persistence to fail.
        await Assert.ThrowsAsync<DbUpdateException>(
            () => context.SaveChangesAsync());

        // Assert: neither entity was committed.
        await using var verificationContext =
            factory.CreateContext();

        Assert.False(await verificationContext.Tickets.AnyAsync());

        Assert.False(await verificationContext.TicketAuditEvents
            .AnyAsync());
    }

    private static Ticket BuildNewTicket()
    {
        return new Ticket
        {
            TicketNumber = "AUDIT-0001",
            Title = "VPN connection issue",
            Description = "Unable to connect to the corporate VPN.",
            CategoryId = TestDbContextFactory.ActiveCategoryId,
            PriorityId = TestDbContextFactory.DefaultPriorityId,
            CreatedById = TestDbContextFactory.Customer1Id,
            Status = TicketStatus.New,
            CreatedAt = FixedTime,
            UpdatedAt = FixedTime
        };
    }
}