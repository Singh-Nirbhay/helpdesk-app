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

public sealed class TicketHandoverServiceTests
{
    private static readonly CancellationToken Ct =
        CancellationToken.None;

    private static readonly DateTimeOffset FixedTime =
        new(2026, 12, 9, 10, 0, 0, TimeSpan.Zero);

    private static readonly TicketCaller Manager =
        new(ManagerId, AppRoles.Manager);

    private static readonly TicketCaller Agent =
        new(AgentId, AppRoles.Agent);

    private static ITicketHandoverService CreateService(
        HelpDeskDbContext context)
    {
        return new TicketHandoverService(
            context,
            new FixedTimeProvider(),
            new TicketAuditRecorder(context));
    }

    private static HandoverTicketRequestDto BuildRequest(
        TicketDetailDto ticket,
        string recipientId)
    {
        return new HandoverTicketRequestDto(
            ToUserId: recipientId,
            Reason: "  End of shift  ",
            RowVersion: ticket.RowVersion);
    }

    private static async Task<TicketDetailDto> ReadTicketAsync(
        TestDbContextFactory factory,
        int ticketId)
    {
        await using var context = factory.CreateContext();

        return await context.Tickets
            .AsNoTracking()
            .Where(ticket => ticket.Id == ticketId)
            .Select(TicketQueries.DetailProjection)
            .SingleAsync(Ct);
    }

    private sealed class FixedTimeProvider : TimeProvider
    {
        public override DateTimeOffset GetUtcNow()
            => FixedTime;
    }

    [Theory]
    [InlineData(ManagerId, AppRoles.Manager, "Test Manager")]
    [InlineData(AdminId, AppRoles.Admin, "Test Admin")]
    public async Task Handover_returns_complete_response_and_fresh_version(
    string userId,
    string role,
    string callerName)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seeded = await factory.SeedTicketAsync(
            status: TicketStatus.InProgress,
            createdAt: FixedTime.AddMinutes(-10));

        var original = await ReadTicketAsync(
            factory, seeded.Id);

        var caller = new TicketCaller(userId, role);

        // Act and assert: initial assignment.
        var initial = await AssertSuccessfulHandoverAsync(
            factory,
            original,
            caller,
            callerName,
            AgentId,
            "Test Agent",
            expectedCount: 0);

        Assert.Null(initial.FromUserId);
        Assert.Null(initial.FromUserName);

        // Act and assert: ownership transfer.
        var transfer = await AssertSuccessfulHandoverAsync(
            factory,
            initial.Ticket,
            Agent,
            "Test Agent",
            ManagerId,
            "Test Manager",
            expectedCount: 1);

        Assert.Equal(AgentId, transfer.FromUserId);
        Assert.Equal("Test Agent", transfer.FromUserName);

        Assert.NotEqual(initial.Id, transfer.Id);

        // Both commands use the same controlled business clock.
        Assert.Equal(initial.OccurredAt, transfer.OccurredAt);

        // The version must nevertheless advance.
        Assert.NotEqual(
            initial.Ticket.RowVersion,
            transfer.Ticket.RowVersion);

        await using var verification = factory.CreateContext();

        Assert.Equal(2, await verification.TicketHandovers
            .CountAsync(h => h.TicketId == seeded.Id, Ct));

        Assert.Equal(2, await verification.TicketAuditEvents
            .CountAsync(e => e.TicketId == seeded.Id, Ct));
    }

    private static async Task<TicketHandoverDto>
    AssertSuccessfulHandoverAsync(
        TestDbContextFactory factory,
        TicketDetailDto before,
        TicketCaller caller,
        string callerName,
        string recipientId,
        string recipientName,
        int expectedCount)
    {
        await using var context = factory.CreateContext();

        var service = CreateService(context);

        var saveCalls = 0;
        context.SavingChanges += (_, _) => saveCalls++;

        var result = await service.HandoverAsync(
            before.Id,
            BuildRequest(before, recipientId),
            caller,
            Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        Assert.Null(result.Error);

        var response = Assert.IsType<TicketHandoverDto>(
            result.Value);

        Assert.Equal(1, saveCalls);
        Assert.True(response.Id > 0);

        // Verify the handover response.
        Assert.Equal(before.AssignedToId, response.FromUserId);
        Assert.Equal(before.AssignedToName, response.FromUserName);

        Assert.Equal(recipientId, response.ToUserId);
        Assert.Equal(recipientName, response.ToUserName);

        Assert.Equal(caller.UserId, response.PerformedByUserId);
        Assert.Equal(callerName, response.PerformedByUserName);

        Assert.Equal("End of shift", response.Reason);
        Assert.Equal(FixedTime, response.OccurredAt);

        // Verify the updated ticket response.
        var updated = response.Ticket;

        Assert.Equal(recipientId, updated.AssignedToId);
        Assert.Equal(recipientName, updated.AssignedToName);
        Assert.Equal(expectedCount, updated.HandoverCount);

        Assert.Equal(FixedTime, updated.UpdatedAt);

        Assert.NotEqual(before.RowVersion, updated.RowVersion);

        Assert.Equal(
            8,
            Convert.FromBase64String(updated.RowVersion).Length);

        AssertProtectedFieldsUnchanged(before, updated);

        // Compare the returned ticket against persisted state.
        var persisted = await ReadTicketAsync(
            factory, before.Id);

        Assert.Equal(persisted, updated);

        // Verify the response identifies the exact saved handover.
        await using var verification = factory.CreateContext();

        var history = await verification.TicketHandovers
            .AsNoTracking()
            .SingleAsync(h => h.Id == response.Id, Ct);

        Assert.Equal(before.Id, history.TicketId);
        Assert.Equal(response.FromUserId, history.FromUserId);
        Assert.Equal(response.ToUserId, history.ToUserId);
        Assert.Equal(response.PerformedByUserId, history.PerformedByUserId);
        Assert.Equal(response.Reason, history.Reason);
        Assert.Equal(response.OccurredAt, history.OccurredAt);

        Assert.False(context.ChangeTracker.HasChanges());

        return response;
    }

    private static void AssertProtectedFieldsUnchanged(
    TicketDetailDto before,
    TicketDetailDto after)
    {
        Assert.Equal(before.Id, after.Id);
        Assert.Equal(before.TicketNumber, after.TicketNumber);

        Assert.Equal(before.Title, after.Title);
        Assert.Equal(before.Description, after.Description);

        Assert.Equal(before.CategoryId, after.CategoryId);
        Assert.Equal(before.CategoryName, after.CategoryName);

        Assert.Equal(before.PriorityId, after.PriorityId);
        Assert.Equal(before.PriorityName, after.PriorityName);

        Assert.Equal(before.Status, after.Status);
        Assert.Equal(before.ClosureType, after.ClosureType);

        Assert.Equal(before.CreatedById, after.CreatedById);
        Assert.Equal(before.CreatedByName, after.CreatedByName);

        Assert.Equal(before.CreatedAt, after.CreatedAt);
    }

    [Theory]
    [InlineData(
    Customer1Id,
    AppRoles.Customer,
    AgentId,
    TicketResultStatus.Forbidden,
    "You are not permitted to hand over tickets.")]
    [InlineData(
    AgentId,
    AppRoles.Agent,
    ManagerId,
    TicketResultStatus.Forbidden,
    "Only a manager, admin, or the currently assigned agent can hand over this ticket.")]
    [InlineData(
    ManagerId,
    AppRoles.Manager,
    Customer1Id,
    TicketResultStatus.InvalidInput,
    "The selected recipient is invalid or ineligible.")]
    [InlineData(
    ManagerId,
    AppRoles.Manager,
    "missing-user",
    TicketResultStatus.InvalidInput,
    "The selected recipient is invalid or ineligible.")]
    public async Task Handover_preserves_preparation_failure_without_saving(
    string userId,
    string role,
    string recipientId,
    TicketResultStatus expectedStatus,
    string expectedError)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seeded = await factory.SeedTicketAsync();

        var before = await ReadTicketAsync(
            factory, seeded.Id);

        await using var context = factory.CreateContext();

        var service = CreateService(context);

        var saveCalls = 0;
        context.SavingChanges += (_, _) => saveCalls++;

        // Act
        var result = await service.HandoverAsync(
            before.Id,
            BuildRequest(before, recipientId),
            new TicketCaller(userId, role),
            Ct);

        // Assert
        Assert.Equal(expectedStatus, result.Status);
        Assert.Equal(expectedError, result.Error);
        Assert.Null(result.Value);

        Assert.Equal(0, saveCalls);

        await AssertNoHandoverSideEffectsAsync(
            factory, context, before);
    }

    private static async Task AssertNoHandoverSideEffectsAsync(
    TestDbContextFactory factory,
    HelpDeskDbContext context,
    TicketDetailDto before)
    {
        Assert.False(context.ChangeTracker.HasChanges());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketHandover>());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketAuditEvent>());

        var persisted = await ReadTicketAsync(
            factory, before.Id);

        Assert.Equal(before, persisted);

        await using var verification = factory.CreateContext();

        Assert.False(await verification.TicketHandovers
            .AnyAsync(h => h.TicketId == before.Id, Ct));

        Assert.False(await verification.TicketAuditEvents
            .AnyAsync(e => e.TicketId == before.Id, Ct));
    }

    [Fact]
    public async Task Handover_missing_ticket_preserves_not_found()
    {
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var service = CreateService(context);

        var saveCalls = 0;
        context.SavingChanges += (_, _) => saveCalls++;

        var result = await service.HandoverAsync(
            int.MaxValue,
            new HandoverTicketRequestDto(
                ToUserId: AgentId,
                Reason: "Initial assignment",
                RowVersion: "AAAAAAAAAAA="),
            Manager,
            Ct);

        Assert.Equal(TicketResultStatus.NotFound, result.Status);
        Assert.Equal("Ticket not found.", result.Error);
        Assert.Null(result.Value);

        Assert.Equal(0, saveCalls);

        Assert.Empty(context.ChangeTracker.Entries<Ticket>());
        Assert.False(context.ChangeTracker.HasChanges());

        await using var verification = factory.CreateContext();

        Assert.False(await verification.TicketHandovers.AnyAsync(Ct));
        Assert.False(await verification.TicketAuditEvents.AnyAsync(Ct));
    }

    [Fact]
    public async Task Handover_rejects_stale_request_without_extra_history()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seeded = await factory.SeedTicketAsync(
            createdAt: FixedTime.AddMinutes(-10));

        var original = await ReadTicketAsync(
            factory, seeded.Id);

        var committed = await AssertSuccessfulHandoverAsync(
            factory,
            original,
            Manager,
            "Test Manager",
            AgentId,
            "Test Agent",
            expectedCount: 0);

        await using var context = factory.CreateContext();

        var service = CreateService(context);

        var saveCalls = 0;
        context.SavingChanges += (_, _) => saveCalls++;

        // Act: use the original, outdated ticket version.
        var result = await service.HandoverAsync(
            original.Id,
            BuildRequest(original, AdminId),
            Manager,
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Conflict, result.Status);

        Assert.Equal(
            "The ticket has changed since you opened it. "
            + "Reload it and try again.",
            result.Error);

        Assert.Null(result.Value);
        Assert.Equal(0, saveCalls);

        Assert.False(context.ChangeTracker.HasChanges());

        var persisted = await ReadTicketAsync(
            factory, original.Id);

        Assert.Equal(committed.Ticket, persisted);

        await using var verification = factory.CreateContext();

        var history = await verification.TicketHandovers
            .AsNoTracking()
            .SingleAsync(h => h.TicketId == original.Id, Ct);

        Assert.Equal(committed.Id, history.Id);
        Assert.Equal(AgentId, history.ToUserId);

        var auditEvent = await verification.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync(e => e.TicketId == original.Id, Ct);

        Assert.Equal(
            TicketAuditEventType.AssignmentChanged,
            auditEvent.EventType);

        Assert.Equal("Test Agent", auditEvent.NewValue);
    }

    [Fact]
    public async Task Handover_preserves_persistence_concurrency_conflict()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seeded = await factory.SeedTicketAsync();

        var before = await ReadTicketAsync(
            factory, seeded.Id);

        await using var context = factory.CreateContext();

        var service = CreateService(context);

        var saveAttempted = false;

        context.SavingChanges += (_, _) =>
        {
            if (!saveAttempted)
            {
                saveAttempted = true;

                throw new DbUpdateConcurrencyException(
                    "Simulated competing ticket update.");
            }
        };

        // Act
        var result = await service.HandoverAsync(
            before.Id,
            BuildRequest(before, AgentId),
            Manager,
            Ct);

        // Assert
        Assert.True(saveAttempted);

        Assert.Equal(TicketResultStatus.Conflict, result.Status);

        Assert.Equal(
            "The ticket was modified by another user. "
            + "Reload it and try again.",
            result.Error);

        Assert.Null(result.Value);

        Assert.Empty(
            context.ChangeTracker.Entries<Ticket>());

        await AssertNoHandoverSideEffectsAsync(
            factory, context, before);

        // Confirm the failed command cannot be persisted later.
        Assert.Equal(0, await context.SaveChangesAsync(Ct));
    }
}