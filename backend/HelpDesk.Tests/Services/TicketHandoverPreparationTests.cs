using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using HelpDesk.Tests.Helpers;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static HelpDesk.Tests.Helpers.TestDbContextFactory;

namespace HelpDesk.Tests.Services;

public sealed class TicketHandoverPreparationTests
{
    private static readonly CancellationToken Ct =
        CancellationToken.None;

    private static readonly TicketCaller Manager =
        new(ManagerId, AppRoles.Manager);

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer)]
    [InlineData(AgentId, "UnsupportedRole")]
    [InlineData("", AppRoles.Agent)]
    [InlineData("   ", AppRoles.Admin)]
    public async Task Prepare_rejects_unauthorized_caller_before_lookup(
        string userId,
        string role)
    {
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();

        var result = await TicketHandoverPreparation.PrepareAsync(
            context,
            int.MaxValue,
            new HandoverTicketRequestDto(),
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);

        Assert.Empty(context.ChangeTracker.Entries<Ticket>());
        Assert.False(context.ChangeTracker.HasChanges());
    }

    [Fact]
    public async Task Prepare_missing_ticket_returns_not_found()
    {
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();

        var result = await TicketHandoverPreparation.PrepareAsync(
            context,
            int.MaxValue,
            new HandoverTicketRequestDto(),
            Manager,
            Ct);

        Assert.Equal(TicketResultStatus.NotFound, result.Status);
        Assert.Null(result.Value);
        Assert.False(context.ChangeTracker.HasChanges());
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent, null,
        TicketStatus.New, TicketResultStatus.Forbidden)]
    [InlineData(AgentId, AppRoles.Agent, ManagerId,
        TicketStatus.New, TicketResultStatus.Forbidden)]
    [InlineData(AgentId, AppRoles.Agent, ManagerId,
        TicketStatus.Closed, TicketResultStatus.Forbidden)]
    [InlineData(AgentId, AppRoles.Agent, AgentId,
        TicketStatus.Closed, TicketResultStatus.Conflict)]
    [InlineData(ManagerId, AppRoles.Manager, null,
        TicketStatus.Closed, TicketResultStatus.Conflict)]
    [InlineData(AdminId, AppRoles.Admin, AgentId,
        TicketStatus.Closed, TicketResultStatus.Conflict)]
    public async Task Prepare_enforces_ownership_and_closed_ticket_guards(
        string userId,
        string role,
        string? assignedToId,
        TicketStatus status,
        TicketResultStatus expected)
    {
        using var factory = new TestDbContextFactory();

        var ticket = await SeedTicketAsync(
            factory, assignedToId, status);

        await using var context = factory.CreateContext();

        var result = await TicketHandoverPreparation.PrepareAsync(
            context,
            ticket.Id,
            new HandoverTicketRequestDto(),
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(expected, result.Status);
        Assert.Null(result.Value);
        Assert.False(context.ChangeTracker.HasChanges());

        var expectedError = expected == TicketResultStatus.Forbidden
            ? "Only a manager, admin, or the currently assigned agent can hand over this ticket."
            : "Closed tickets cannot be handed over.";

        Assert.Equal(expectedError, result.Error);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("AAAAAAAAAAB=")]
    public async Task Prepare_rejects_invalid_row_version(
        string? rowVersion)
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var request = new HandoverTicketRequestDto(
            ToUserId: AgentId,
            Reason: "Initial assignment",
            RowVersion: rowVersion);

        var result = await TicketHandoverPreparation.PrepareAsync(
            context, ticket.Id, request, Manager, Ct);

        Assert.Equal(TicketResultStatus.InvalidInput, result.Status);
        Assert.Null(result.Value);
        Assert.False(context.ChangeTracker.HasChanges());
    }

    [Fact]
    public async Task Prepare_rejects_stale_version_before_recipient_validation()
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();

        var staleVersionBytes = ticket.RowVersion.ToArray();
        staleVersionBytes[0] ^= 1;

        var staleVersion = Convert.ToBase64String(
            staleVersionBytes);

        await using var context = factory.CreateContext();

        var request = new HandoverTicketRequestDto(
            ToUserId: "missing-user",
            Reason: "Valid reason",
            RowVersion: staleVersion);

        var result = await TicketHandoverPreparation.PrepareAsync(
            context, ticket.Id, request, Manager, Ct);

        Assert.Equal(TicketResultStatus.Conflict, result.Status);
        Assert.Null(result.Value);

        Assert.Equal(
            "The ticket has changed since you opened it. "
            + "Reload it and try again.",
            result.Error);

        Assert.False(context.ChangeTracker.HasChanges());
    }

    [Theory]
    [InlineData(null, "Valid reason")]
    [InlineData("   ", "Valid reason")]
    [InlineData(" agent-1 ", "Valid reason")]
    [InlineData(Customer1Id, "Valid reason")]
    [InlineData("missing-user", "Valid reason")]
    [InlineData(AgentId, null)]
    [InlineData(AgentId, "   ")]
    public async Task Prepare_rejects_invalid_recipient_or_reason(
        string? recipientId,
        string? reason)
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var request = new HandoverTicketRequestDto(
            ToUserId: recipientId,
            Reason: reason,
            RowVersion: VersionOf(ticket));

        var result = await TicketHandoverPreparation.PrepareAsync(
            context, ticket.Id, request, Manager, Ct);

        Assert.Equal(TicketResultStatus.InvalidInput, result.Status);
        Assert.Null(result.Value);
        Assert.False(context.ChangeTracker.HasChanges());
    }

    [Theory]
    [InlineData(ManagerId, AppRoles.Manager)]
    [InlineData(AgentId, AppRoles.Agent)]
    public async Task Prepare_rejects_assignment_to_current_owner(
        string userId,
        string role)
    {
        using var factory = new TestDbContextFactory();

        var ticket = await SeedTicketAsync(
            factory, AgentId, TicketStatus.InProgress);

        await using var context = factory.CreateContext();

        var request = new HandoverTicketRequestDto(
            ToUserId: AgentId,
            Reason: "Ownership unchanged",
            RowVersion: VersionOf(ticket));

        var result = await TicketHandoverPreparation.PrepareAsync(
            context,
            ticket.Id,
            request,
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(TicketResultStatus.Conflict, result.Status);

        Assert.Equal(
            "The ticket is already assigned to this user.",
            result.Error);

        Assert.Null(result.Value);
        Assert.False(context.ChangeTracker.HasChanges());
    }

    [Theory]
    [InlineData(ManagerId, AppRoles.Manager, null,
        AgentId, "Test Agent", TicketStatus.New)]
    [InlineData(AdminId, AppRoles.Admin, null,
        ManagerId, "Test Manager", TicketStatus.New)]
    [InlineData(AgentId, AppRoles.Agent, AgentId,
        ManagerId, "Test Manager", TicketStatus.InProgress)]
    [InlineData(ManagerId, AppRoles.Manager, AgentId,
        AdminId, "Test Admin", TicketStatus.Resolved)]
    [InlineData(AdminId, AppRoles.Admin, ManagerId,
        AgentId, "Test Agent", TicketStatus.Reopened)]
    public async Task Prepare_valid_request_returns_tracked_ticket_without_mutation(
        string userId,
        string role,
        string? currentAssigneeId,
        string recipientId,
        string recipientName,
        TicketStatus status)
    {
        using var factory = new TestDbContextFactory();

        var ticket = await SeedTicketAsync(
            factory, currentAssigneeId, status);

        await using var context = factory.CreateContext();

        var request = new HandoverTicketRequestDto(
            ToUserId: recipientId,
            Reason: "  End of shift  ",
            RowVersion: VersionOf(ticket));

        var saveCalls = 0;
        context.SavingChanges += (_, _) => saveCalls++;

        var result = await TicketHandoverPreparation.PrepareAsync(
            context,
            ticket.Id,
            request,
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        Assert.Null(result.Error);

        var prepared = Assert.IsType<PreparedTicketHandover>(
            result.Value);

        Assert.Equal(ticket.Id, prepared.Ticket.Id);
        Assert.Equal(recipientId, prepared.ToUserId);
        Assert.Equal(recipientName, prepared.ToUserName);
        Assert.Equal("End of shift", prepared.Reason);

        Assert.Equal(
            EntityState.Unchanged,
            context.Entry(prepared.Ticket).State);

        Assert.Equal(
            currentAssigneeId,
            prepared.Ticket.AssignedToId);

        Assert.Equal(
            currentAssigneeId,
            prepared.Ticket.AssignedTo?.Id);

        Assert.Equal(status, prepared.Ticket.Status);
        Assert.Equal(ticket.HandoverCount, prepared.Ticket.HandoverCount);
        Assert.Equal(ticket.UpdatedAt, prepared.Ticket.UpdatedAt);
        Assert.Equal(VersionOf(ticket), VersionOf(prepared.Ticket));

        Assert.Equal(0, saveCalls);
        Assert.False(context.ChangeTracker.HasChanges());

        await using var verification = factory.CreateContext();

        var persisted = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == ticket.Id, Ct);

        Assert.Equal(ticket.AssignedToId, persisted.AssignedToId);
        Assert.Equal(ticket.HandoverCount, persisted.HandoverCount);
        Assert.Equal(ticket.UpdatedAt, persisted.UpdatedAt);
        Assert.Equal(VersionOf(ticket), VersionOf(persisted));

        Assert.False(await verification.TicketHandovers.AnyAsync(Ct));
        Assert.False(await verification.TicketAuditEvents.AnyAsync(Ct));
    }

    private static async Task<Ticket> SeedTicketAsync(
        TestDbContextFactory factory,
        string? assignedToId,
        TicketStatus status)
    {
        var ticket = await factory.SeedTicketAsync(
            status: status);

        if (assignedToId is null)
        {
            return ticket;
        }

        await using var context = factory.CreateContext();

        var assignedTicket = await context.Tickets
            .SingleAsync(t => t.Id == ticket.Id, Ct);

        assignedTicket.AssignedToId = assignedToId;

        await context.SaveChangesAsync(Ct);

        return assignedTicket;
    }

    private static string VersionOf(Ticket ticket)
    {
        return Convert.ToBase64String(ticket.RowVersion);
    }
}