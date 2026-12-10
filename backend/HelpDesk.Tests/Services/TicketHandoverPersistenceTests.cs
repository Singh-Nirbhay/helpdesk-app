using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using HelpDesk.Tests.Helpers;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static HelpDesk.Tests.Helpers.TestDbContextFactory;

namespace HelpDesk.Tests.Services;

public sealed class TicketHandoverPersistenceTests
{
    private static readonly CancellationToken Ct =
        CancellationToken.None;

    private static readonly DateTimeOffset FixedTime =
        new(2026, 12, 9, 10, 0, 0, TimeSpan.Zero);

    private static readonly TicketCaller Manager =
        new(ManagerId, AppRoles.Manager);

    private static readonly TicketCaller Agent =
        new(AgentId, AppRoles.Agent);

    private static readonly TicketCaller Admin =
        new(AdminId, AppRoles.Admin);

    private static async Task<PreparedTicketHandover> PrepareAsync(
        HelpDeskDbContext context,
        Ticket ticket,
        string recipientId,
        TicketCaller caller,
        string reason = "  End of shift  ")
    {
        var request = new HandoverTicketRequestDto(
            ToUserId: recipientId,
            Reason: reason,
            RowVersion: VersionOf(ticket));

        var result = await TicketHandoverPreparation.PrepareAsync(
            context,
            ticket.Id,
            request,
            caller,
            Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);

        return Assert.IsType<PreparedTicketHandover>(
            result.Value);
    }

    private static Task<TicketResult<TicketHandover>> PersistAsync(
        HelpDeskDbContext context,
        PreparedTicketHandover prepared,
        TicketCaller caller,
        ITicketAuditRecorder? recorder = null)
    {
        return TicketHandoverPersistence.PersistAsync(
            context,
            prepared,
            caller,
            new FixedTimeProvider(),
            recorder ?? new TicketAuditRecorder(context),
            Ct);
    }

    private static string VersionOf(Ticket ticket)
    {
        return Convert.ToBase64String(ticket.RowVersion);
    }

    private sealed class FixedTimeProvider : TimeProvider
    {
        public override DateTimeOffset GetUtcNow()
            => FixedTime;
    }

    [Fact]
    public async Task Persist_initial_assignment_and_transfers_preserve_history()
    {
        using var factory = new TestDbContextFactory();

        var original = await factory.SeedTicketAsync(
            status: TicketStatus.InProgress,
            createdAt: FixedTime.AddMinutes(-10));

        var current = await AssertSuccessfulHandoverAsync(
            factory,
            original,
            Manager,
            AgentId,
            "Unassigned",
            "Test Agent",
            expectedCount: 0);

        current = await AssertSuccessfulHandoverAsync(
            factory,
            current,
            Agent,
            ManagerId,
            "Test Agent",
            "Test Manager",
            expectedCount: 1);

        current = await AssertSuccessfulHandoverAsync(
            factory,
            current,
            Manager,
            AdminId,
            "Test Manager",
            "Test Admin",
            expectedCount: 2);

        await using var verification = factory.CreateContext();

        Assert.Equal(AdminId, current.AssignedToId);
        Assert.Equal(2, current.HandoverCount);

        Assert.Equal(3, await verification.TicketHandovers
            .CountAsync(h => h.TicketId == original.Id, Ct));

        Assert.Equal(3, await verification.TicketAuditEvents
            .CountAsync(e => e.TicketId == original.Id, Ct));

        Assert.Equal(original.Status, current.Status);
        Assert.Equal(original.CreatedAt, current.CreatedAt);
    }

    private static async Task<Ticket> AssertSuccessfulHandoverAsync(
    TestDbContextFactory factory,
    Ticket before,
    TicketCaller caller,
    string recipientId,
    string previousOwnerName,
    string recipientName,
    int expectedCount)
    {
        await using var context = factory.CreateContext();

        var prepared = await PrepareAsync(
            context, before, recipientId, caller);

        var saveCalls = 0;
        context.SavingChanges += (_, _) => saveCalls++;

        var result = await PersistAsync(
            context, prepared, caller);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        Assert.Equal(1, saveCalls);

        var handover = Assert.IsType<TicketHandover>(
            result.Value);

        Assert.True(handover.Id > 0);
        Assert.False(context.ChangeTracker.HasChanges());

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == before.Id, Ct);

        Assert.Equal(recipientId, saved.AssignedToId);
        Assert.Equal(expectedCount, saved.HandoverCount);
        Assert.Equal(FixedTime, saved.UpdatedAt);

        Assert.NotEqual(
            VersionOf(before), VersionOf(saved));

        Assert.Equal(
            VersionOf(prepared.Ticket), VersionOf(saved));

        AssertProtectedFieldsUnchanged(before, saved);

        var history = await verification.TicketHandovers
            .AsNoTracking()
            .SingleAsync(h => h.Id == handover.Id, Ct);

        Assert.Equal(saved.Id, history.TicketId);
        Assert.Equal(before.AssignedToId, history.FromUserId);
        Assert.Equal(recipientId, history.ToUserId);
        Assert.Equal(caller.UserId, history.PerformedByUserId);
        Assert.Equal("End of shift", history.Reason);
        Assert.Equal(FixedTime, history.OccurredAt);

        var auditEvent = await verification.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync(e =>
                e.TicketId == saved.Id
                && e.EventType == TicketAuditEventType.AssignmentChanged
                && e.NewValue == recipientName,
                Ct);

        Assert.Equal(caller.UserId, auditEvent.ActorUserId);
        Assert.Equal(caller.Role, auditEvent.ActorRole);

        Assert.Equal("AssignedTo", auditEvent.FieldName);
        Assert.Equal(previousOwnerName, auditEvent.OldValue);
        Assert.Equal(recipientName, auditEvent.NewValue);

        Assert.Equal("End of shift", auditEvent.Note);
        Assert.Equal(history.OccurredAt, auditEvent.OccurredAt);
        Assert.Equal(saved.UpdatedAt, auditEvent.OccurredAt);
        Assert.True(auditEvent.IsPublic);

        return saved;
    }

    private static void AssertProtectedFieldsUnchanged(
        Ticket before,
        Ticket after)
    {
        Assert.Equal(before.Id, after.Id);
        Assert.Equal(before.TicketNumber, after.TicketNumber);
        Assert.Equal(before.Title, after.Title);
        Assert.Equal(before.Description, after.Description);
        Assert.Equal(before.CategoryId, after.CategoryId);
        Assert.Equal(before.PriorityId, after.PriorityId);
        Assert.Equal(before.Status, after.Status);
        Assert.Equal(before.ClosureType, after.ClosureType);
        Assert.Equal(before.CreatedById, after.CreatedById);
        Assert.Equal(before.CreatedAt, after.CreatedAt);
    }

    [Fact]
    public async Task Persist_competing_handover_rolls_back_losing_command()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var original = await factory.SeedTicketAsync(
            status: TicketStatus.InProgress);

        await using var winnerContext = factory.CreateContext();
        await using var loserContext = factory.CreateContext();

        var winner = await PrepareAsync(
            winnerContext,
            original,
            AgentId,
            Manager,
            reason: "Winning assignment");

        var loser = await PrepareAsync(
            loserContext,
            original,
            ManagerId,
            Admin,
            reason: "Losing assignment");

        Assert.Equal(
            VersionOf(winner.Ticket),
            VersionOf(loser.Ticket));

        // Act: both requests passed preparation,
        // but only the first command should commit.
        var winningResult = await PersistAsync(
            winnerContext,
            winner,
            Manager);

        Assert.Equal(
            TicketResultStatus.Success,
            winningResult.Status);

        var losingResult = await PersistAsync(
            loserContext,
            loser,
            Admin);

        // Assert: actual database concurrency conflict.
        Assert.Equal(
            TicketResultStatus.Conflict,
            losingResult.Status);

        Assert.Null(losingResult.Value);

        Assert.Equal(
            "The ticket was modified by another user. "
            + "Reload it and try again.",
            losingResult.Error);

        await AssertFailedCommandCleanedUpAsync(loserContext);

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == original.Id, Ct);

        Assert.Equal(AgentId, saved.AssignedToId);
        Assert.Equal(0, saved.HandoverCount);

        Assert.NotEqual(
            VersionOf(original), VersionOf(saved));

        Assert.Equal(
            VersionOf(winner.Ticket), VersionOf(saved));

        AssertProtectedFieldsUnchanged(original, saved);

        var history = await verification.TicketHandovers
            .AsNoTracking()
            .SingleAsync(Ct);

        Assert.Null(history.FromUserId);
        Assert.Equal(AgentId, history.ToUserId);
        Assert.Equal(ManagerId, history.PerformedByUserId);
        Assert.Equal("Winning assignment", history.Reason);

        var auditEvent = await verification.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync(Ct);

        Assert.Equal(
            TicketAuditEventType.AssignmentChanged,
            auditEvent.EventType);

        Assert.Equal(ManagerId, auditEvent.ActorUserId);
        Assert.Equal("Unassigned", auditEvent.OldValue);
        Assert.Equal("Test Agent", auditEvent.NewValue);
        Assert.Equal("Winning assignment", auditEvent.Note);
    }

    private static async Task AssertFailedCommandCleanedUpAsync(
    HelpDeskDbContext context)
    {
        Assert.Empty(
            context.ChangeTracker.Entries<Ticket>());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketHandover>());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketAuditEvent>());

        Assert.False(context.ChangeTracker.HasChanges());

        // A later save cannot accidentally persist
        // any part of the rejected command.
        Assert.Equal(0, await context.SaveChangesAsync(Ct));
    }

    private sealed class InvalidActorAuditRecorder
    : ITicketAuditRecorder
    {
        private readonly TicketAuditRecorder _recorder;

        public InvalidActorAuditRecorder(
            HelpDeskDbContext context)
        {
            _recorder = new TicketAuditRecorder(context);
        }

        public void Record(
            Ticket ticket,
            TicketAuditEventType eventType,
            TicketCaller? actor,
            DateTimeOffset occurredAt,
            string? fieldName = null,
            string? oldValue = null,
            string? newValue = null,
            string? note = null,
            bool isPublic = false)
        {
            var invalidActor = new TicketCaller(
                "nonexistent-audit-actor",
                AppRoles.Agent);

            _recorder.Record(
                ticket,
                eventType,
                invalidActor,
                occurredAt,
                fieldName,
                oldValue,
                newValue,
                note,
                isPublic);
        }
    }

    [Fact]
    public async Task Persist_failed_audit_insert_rolls_back_entire_handover()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var original = await factory.SeedTicketAsync(
            status: TicketStatus.InProgress);

        // Establish an assigned ticket with existing ownership friction.
        await using (var setup = factory.CreateContext())
        {
            original = await setup.Tickets
                .SingleAsync(t => t.Id == original.Id, Ct);

            original.AssignedToId = AgentId;
            original.HandoverCount = 2;

            await setup.SaveChangesAsync(Ct);
        }

        await using var context = factory.CreateContext();

        var prepared = await PrepareAsync(
            context,
            original,
            ManagerId,
            Agent);

        var failingRecorder =
            new InvalidActorAuditRecorder(context);

        // Act: the handover is valid, but its audit insert fails.
        await Assert.ThrowsAsync<DbUpdateException>(
            () => PersistAsync(
                context,
                prepared,
                Agent,
                failingRecorder));

        // Assert: rejected changes are no longer tracked.
        await AssertFailedCommandCleanedUpAsync(context);

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == original.Id, Ct);

        Assert.Equal(AgentId, saved.AssignedToId);
        Assert.Equal(2, saved.HandoverCount);
        Assert.Equal(original.UpdatedAt, saved.UpdatedAt);

        Assert.Equal(
            VersionOf(original), VersionOf(saved));

        AssertProtectedFieldsUnchanged(original, saved);

        Assert.False(
            await verification.TicketHandovers.AnyAsync(Ct));

        Assert.False(
            await verification.TicketAuditEvents.AnyAsync(Ct));
    }
}