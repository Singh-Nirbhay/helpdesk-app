using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using Xunit;
using static HelpDesk.Tests.Helpers.TestDbContextFactory;
using HelpDesk.Tests.Helpers;

namespace HelpDesk.Tests.Services;

public sealed class TicketServiceTests
{
    private static readonly TicketCaller Customer =
        new(Customer1Id, AppRoles.Customer);

    private static readonly TicketCaller Agent =
        new(AgentId, AppRoles.Agent);

    private static readonly CancellationToken Ct = CancellationToken.None;

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer)]
    [InlineData(AdminId, AppRoles.Admin)]
    public async Task Create_allowed_caller_persists_server_owned_fields(
        string userId, string role)
    {
        // Arrange
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();
        var generator = new Mock<ITicketNumberGenerator>(MockBehavior.Strict);
        generator.Setup(g => g.GenerateAsync(Ct))
            .ReturnsAsync("HD-9001");
        var service = new TicketService(context, generator.Object);
        var request = ValidCreate();

        // Act
        var result = await service.CreateAsync(
            request, new TicketCaller(userId, role), Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Success, result.Status);
        var detail = Assert.IsType<TicketDetailDto>(result.Value);
        generator.Verify(g => g.GenerateAsync(Ct), Times.Once);

        await using var verification = factory.CreateContext();
        var saved = await verification.Tickets.SingleAsync();

        Assert.Equal(saved.Id, detail.Id);
        Assert.Equal("HD-9001", saved.TicketNumber);
        Assert.Equal("HD-9001", detail.TicketNumber);
        Assert.Equal("VPN issue", saved.Title);
        Assert.Equal("Unable to connect.", saved.Description);
        Assert.Equal(saved.Title, detail.Title);
        Assert.Equal(saved.Description, detail.Description);
        Assert.Equal(TicketStatus.New, saved.Status);
        Assert.Equal(TicketStatus.New, detail.Status);
        Assert.Equal(userId, saved.CreatedById);
        Assert.Equal(userId, detail.CreatedById);
        Assert.Null(saved.AssignedToId);
        Assert.Null(detail.AssignedToId);
        Assert.Equal(ActiveCategoryId, saved.CategoryId);
        Assert.Equal(DefaultPriorityId, saved.PriorityId);
        Assert.Equal(8, saved.RowVersion.Length);
        Assert.Equal(VersionOf(saved), detail.RowVersion);
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent)]
    [InlineData(ManagerId, AppRoles.Manager)]
    public async Task Create_support_staff_is_forbidden(
        string userId, string role)
    {
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();
        var generator = new Mock<ITicketNumberGenerator>(MockBehavior.Strict);
        var service = new TicketService(context, generator.Object);

        var result = await service.CreateAsync(
            ValidCreate(), new TicketCaller(userId, role), Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);
        generator.Verify(g => g.GenerateAsync(It.IsAny<CancellationToken>()),
            Times.Never);
        Assert.False(await context.Tickets.AnyAsync());
    }

    [Fact]
    public async Task Create_inactive_category_is_invalid()
    {
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();
        var generator = new Mock<ITicketNumberGenerator>(MockBehavior.Strict);
        var service = new TicketService(context, generator.Object);
        var request = ValidCreate() with { CategoryId = InactiveCategoryId };

        var result = await service.CreateAsync(request, Customer, Ct);

        Assert.Equal(TicketResultStatus.InvalidInput, result.Status);
        Assert.Null(result.Value);
        generator.Verify(g => g.GenerateAsync(It.IsAny<CancellationToken>()),
            Times.Never);
        Assert.False(await context.Tickets.AnyAsync());
    }

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer, false)]
    [InlineData(AgentId, AppRoles.Agent, true)]
    [InlineData(ManagerId, AppRoles.Manager, true)]
    [InlineData(AdminId, AppRoles.Admin, true)]
    public async Task List_applies_role_scope(
        string userId, string role, bool canSeeAll)
    {
        using var factory = new TestDbContextFactory();
        var first = await factory.SeedTicketAsync();
        var second = await factory.SeedTicketAsync(createdById: Customer2Id);
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());

        var result = await service.ListAsync(new TicketCaller(userId, role), Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        var tickets = Assert.IsAssignableFrom<IReadOnlyList<TicketListItemDto>>(
            result.Value);
        var expectedIds = canSeeAll
            ? new[] { first.Id, second.Id }
            : new[] { first.Id };
        Assert.Equal(expectedIds.OrderBy(id => id).ToArray(),
            tickets.Select(ticket => ticket.Id).OrderBy(id => id).ToArray());
    }

    [Fact]
    public async Task GetById_other_customers_ticket_is_not_found()
    {
        using var factory = new TestDbContextFactory();
        var other = await factory.SeedTicketAsync(createdById: Customer2Id);
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());

        var result = await service.GetByIdAsync(other.Id, Customer, Ct);
        var missing = await service.GetByIdAsync(int.MaxValue, Customer, Ct);

        Assert.Equal(TicketResultStatus.NotFound, result.Status);
        Assert.Null(result.Value);
        Assert.Equal(missing.Status, result.Status);
        Assert.Equal(missing.Error, result.Error);
    }

    [Fact]
    public async Task Update_other_customers_ticket_is_not_found()
    {
        using var factory = new TestDbContextFactory();
        var other = await factory.SeedTicketAsync(createdById: Customer2Id);
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Title: "Unauthorized edit", RowVersion: VersionOf(other));

        var result = await service.UpdateAsync(other.Id, request, Customer, Ct);

        Assert.Equal(TicketResultStatus.NotFound, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, other);
    }

    [Fact]
    public async Task Update_customer_can_edit_own_new_ticket()
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Title: "  Updated title  ",
            PriorityId: AlternatePriorityId,
            RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(ticket.Id, request, Customer, Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        var detail = Assert.IsType<TicketDetailDto>(result.Value);
        await using var verification = factory.CreateContext();
        var saved = await verification.Tickets.SingleAsync(t => t.Id == ticket.Id);

        Assert.Equal("Updated title", saved.Title);
        Assert.Equal(AlternatePriorityId, saved.PriorityId);
        Assert.Equal(saved.Title, detail.Title);
        Assert.Equal(saved.PriorityId, detail.PriorityId);
        Assert.Equal(ticket.Description, saved.Description);
        Assert.Equal(ticket.Status, saved.Status);
        Assert.Equal(ticket.CreatedById, saved.CreatedById);
        Assert.Equal(ticket.AssignedToId, saved.AssignedToId);
        Assert.NotEqual(VersionOf(ticket), VersionOf(saved));
        Assert.Equal(VersionOf(saved), detail.RowVersion);
    }

    [Fact]
    public async Task Update_customer_cannot_edit_own_open_ticket()
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync(status: TicketStatus.InProgress);
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Title: "Rejected title", RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(ticket.Id, request, Customer, Ct);

        Assert.Equal(TicketResultStatus.Conflict, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, ticket);
    }

    [Theory]
    [InlineData(TicketStatus.InProgress, null)]
    [InlineData(null, AgentId)]
    public async Task Update_customer_cannot_change_status_or_assignment(
        TicketStatus? status, string? assigneeId)
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Status: status, AssignedToId: assigneeId,
            RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(ticket.Id, request, Customer, Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, ticket);
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent)]
    [InlineData(ManagerId, AppRoles.Manager)]
    public async Task Update_support_staff_can_change_status_and_assignment(
        string userId, string role)
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Status: TicketStatus.InProgress, AssignedToId: AgentId,
            RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(
            ticket.Id, request, new TicketCaller(userId, role), Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        var detail = Assert.IsType<TicketDetailDto>(result.Value);
        await using var verification = factory.CreateContext();
        var saved = await verification.Tickets.SingleAsync(t => t.Id == ticket.Id);
        Assert.Equal(TicketStatus.InProgress, saved.Status);
        Assert.Equal(AgentId, saved.AssignedToId);
        Assert.Equal(saved.Status, detail.Status);
        Assert.Equal(saved.AssignedToId, detail.AssignedToId);
        Assert.Equal(ticket.Title, saved.Title);
        Assert.Equal(ticket.Description, saved.Description);
        Assert.NotEqual(VersionOf(ticket), VersionOf(saved));
        Assert.Equal(VersionOf(saved), detail.RowVersion);
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent, "Changed title", null)]
    [InlineData(AgentId, AppRoles.Agent, null, "Changed description")]
    [InlineData(ManagerId, AppRoles.Manager, "Changed title", null)]
    [InlineData(ManagerId, AppRoles.Manager, null, "Changed description")]
    public async Task Update_support_staff_cannot_edit_customer_content(
        string userId, string role, string? title, string? description)
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Title: title, Description: description, RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(
            ticket.Id, request, new TicketCaller(userId, role), Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, ticket);
    }

    [Fact]
    public async Task Update_agent_cannot_assign_ticket_to_customer()
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Status: TicketStatus.InProgress, AssignedToId: Customer2Id,
            RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(ticket.Id, request, Agent, Ct);

        Assert.Equal(TicketResultStatus.InvalidInput, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, ticket);
    }

    [Fact]
    public async Task Update_stale_version_cannot_overwrite_saved_changes()
    {
        using var factory = new TestDbContextFactory();
        var original = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = new TicketService(context, UnusedGenerator());
        var firstRequest = new UpdateTicketRequestDto(
            Title: "First saved edit", RowVersion: VersionOf(original));

        var firstResult = await service.UpdateAsync(original.Id, firstRequest, Customer, Ct);
        Assert.Equal(TicketResultStatus.Success, firstResult.Status);
        var current = Assert.IsType<TicketDetailDto>(firstResult.Value);
        Assert.NotEqual(VersionOf(original), current.RowVersion);

        await using var secondContext = factory.CreateContext();
        var secondService = new TicketService(secondContext, UnusedGenerator());
        var staleRequest = new UpdateTicketRequestDto(
            Title: "Stale overwrite", RowVersion: VersionOf(original));

        var result = await secondService.UpdateAsync(
            original.Id, staleRequest, Customer, Ct);

        Assert.Equal(TicketResultStatus.Conflict, result.Status);
        Assert.Null(result.Value);
        await using var verification = factory.CreateContext();
        var saved = await verification.Tickets.SingleAsync(t => t.Id == original.Id);
        Assert.Equal("First saved edit", saved.Title);
        Assert.Equal(current.RowVersion, VersionOf(saved));
    }

    private static CreateTicketRequestDto ValidCreate() =>
        new("  VPN issue  ", "  Unable to connect.  ",
            ActiveCategoryId, DefaultPriorityId);

    private static ITicketNumberGenerator UnusedGenerator() =>
        new Mock<ITicketNumberGenerator>(MockBehavior.Strict).Object;

    private static string VersionOf(Ticket ticket) =>
        Convert.ToBase64String(ticket.RowVersion);

    private static async Task AssertUnchangedAsync(
        TestDbContextFactory factory, Ticket original)
    {
        await using var verification = factory.CreateContext();
        var saved = await verification.Tickets.SingleAsync(t => t.Id == original.Id);

        Assert.Equal(original.Title, saved.Title);
        Assert.Equal(original.Description, saved.Description);
        Assert.Equal(original.Status, saved.Status);
        Assert.Equal(original.CategoryId, saved.CategoryId);
        Assert.Equal(original.PriorityId, saved.PriorityId);
        Assert.Equal(original.CreatedById, saved.CreatedById);
        Assert.Equal(original.AssignedToId, saved.AssignedToId);
        Assert.Equal(original.UpdatedAt, saved.UpdatedAt);
        Assert.Equal(VersionOf(original), VersionOf(saved));
    }
}
