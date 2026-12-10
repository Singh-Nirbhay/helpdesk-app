using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using Xunit;
using static HelpDesk.Tests.Helpers.TestDbContextFactory;
using HelpDesk.Tests.Helpers;
using HelpDesk.Api.Data;

namespace HelpDesk.Tests.Services;

public sealed class TicketServiceTests
{
    private static readonly TicketCaller Customer =
        new(Customer1Id, AppRoles.Customer);

    private static readonly TicketCaller Agent =
        new(AgentId, AppRoles.Agent);

    private static readonly CancellationToken Ct = CancellationToken.None;

    private static readonly DateTimeOffset FixedTime =
    new(2026, 12, 9, 10, 0, 0, TimeSpan.Zero);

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
        var service = CreateService(context, generator.Object);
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
        Assert.Null(saved.ClosureType);
        Assert.Null(detail.ClosureType);

        Assert.Equal(0, saved.HandoverCount);
        Assert.Equal(0, detail.HandoverCount);

        // Verify deterministic business timestamps.
        Assert.Equal(FixedTime, saved.CreatedAt);
        Assert.Equal(FixedTime, saved.UpdatedAt);

        Assert.Equal(FixedTime, detail.CreatedAt);
        Assert.Equal(FixedTime, detail.UpdatedAt);

        // Verify exactly one creation audit event.
        var auditEvent = await verification.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync(Ct);

        Assert.Equal(saved.Id, auditEvent.TicketId);

        Assert.Equal(
            TicketAuditEventType.TicketCreated,
            auditEvent.EventType);

        Assert.Equal(userId, auditEvent.ActorUserId);
        Assert.Equal(role, auditEvent.ActorRole);

        Assert.Equal("New", auditEvent.NewValue);
        Assert.True(auditEvent.IsPublic);

        Assert.Equal(FixedTime, auditEvent.OccurredAt);

        Assert.Null(auditEvent.FieldName);
        Assert.Null(auditEvent.OldValue);
        Assert.Null(auditEvent.Note);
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
        var service = CreateService(context, generator.Object);

        var result = await service.CreateAsync(
            ValidCreate(), new TicketCaller(userId, role), Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);
        generator.Verify(g => g.GenerateAsync(It.IsAny<CancellationToken>()),
            Times.Never);
        await AssertNoCreationSideEffectsAsync(factory, context);
    }

    [Fact]
    public async Task Create_inactive_category_is_invalid()
    {
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();
        var generator = new Mock<ITicketNumberGenerator>(MockBehavior.Strict);
        var service = CreateService(context, generator.Object);
        var request = ValidCreate() with { CategoryId = InactiveCategoryId };

        var result = await service.CreateAsync(request, Customer, Ct);

        Assert.Equal(TicketResultStatus.InvalidInput, result.Status);
        Assert.Null(result.Value);
        generator.Verify(g => g.GenerateAsync(It.IsAny<CancellationToken>()),
            Times.Never);
        await AssertNoCreationSideEffectsAsync(factory, context);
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
        var service = CreateService(context, UnusedGenerator());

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
        var service = CreateService(context, UnusedGenerator());

        var result = await service.GetByIdAsync(other.Id, Customer, Ct);
        var missing = await service.GetByIdAsync(int.MaxValue, Customer, Ct);

        Assert.Equal(TicketResultStatus.NotFound, result.Status);
        Assert.Null(result.Value);
        Assert.Equal(missing.Status, result.Status);
        Assert.Equal(missing.Error, result.Error);
    }

    [Theory]
    [InlineData(TicketStatus.New)]
    [InlineData(TicketStatus.Closed)]
    public async Task Update_other_customers_ticket_is_not_found(
    TicketStatus status)
    {
        using var factory = new TestDbContextFactory();

        var other = await factory.SeedTicketAsync(
            createdById: Customer2Id,
            status: status);

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var request = new UpdateTicketRequestDto(
            Title: "Unauthorized edit",
            RowVersion: VersionOf(other));

        var result = await service.UpdateAsync(
            other.Id,
            request,
            Customer,
            Ct);

        Assert.Equal(
            TicketResultStatus.NotFound,
            result.Status);

        Assert.Equal(
            "Ticket not found.",
            result.Error);

        Assert.Null(result.Value);

        Assert.Empty(
            context.ChangeTracker.Entries<Ticket>());

        Assert.False(
            context.ChangeTracker.HasChanges());

        await AssertUnchangedAsync(factory, other);
    }

    [Fact]
    public async Task Update_customer_can_edit_own_new_ticket()
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = CreateService(context, UnusedGenerator());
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
        Assert.Equal(FixedTime, saved.UpdatedAt);
        Assert.Equal(FixedTime, detail.UpdatedAt);

        Assert.Equal(ticket.CreatedAt, saved.CreatedAt);
    }

    [Fact]
    public async Task Update_customer_cannot_edit_own_open_ticket()
    {
        using var factory = new TestDbContextFactory();
        var ticket = await factory.SeedTicketAsync(status: TicketStatus.InProgress);
        await using var context = factory.CreateContext();
        var service = CreateService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Title: "Rejected title", RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(ticket.Id, request, Customer, Ct);

        Assert.Equal(TicketResultStatus.Conflict, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, ticket);
    }

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer)]
    [InlineData(AgentId, AppRoles.Agent)]
    [InlineData(ManagerId, AppRoles.Manager)]
    [InlineData(AdminId, AppRoles.Admin)]
    public async Task Update_closed_ticket_rejects_every_patch_without_saving(
    string userId,
    string role)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            status: TicketStatus.Closed,
            createdAt: FixedTime.AddMinutes(-10));

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var caller = new TicketCaller(userId, role);

        var before = Assert.IsType<TicketDetailDto>(
            (await service.GetByIdAsync(
                ticket.Id, caller, Ct)).Value);

        var requests = new[]
        {
        // Actual classification change.
        new UpdateTicketRequestDto(
            PriorityId: AlternatePriorityId,
            RowVersion: before.RowVersion),

        // Actual content change.
        new UpdateTicketRequestDto(
            Title: "Rejected title",
            Description: "Rejected description",
            RowVersion: before.RowVersion),

        // Combined metadata and workflow mutation.
        new UpdateTicketRequestDto(
            PriorityId: AlternatePriorityId,
            Status: TicketStatus.InProgress,
            RowVersion: before.RowVersion),

        // Classification no-op.
        new UpdateTicketRequestDto(
            PriorityId: before.PriorityId,
            RowVersion: before.RowVersion),

        // Status no-op.
        new UpdateTicketRequestDto(
            Status: TicketStatus.Closed,
            RowVersion: before.RowVersion)
    };

        var saveCalls = 0;

        context.SavingChanges += (_, _) => saveCalls++;

        // Act and assert
        foreach (var request in requests)
        {
            var result = await service.UpdateAsync(
                ticket.Id,
                request,
                caller,
                Ct);

            Assert.Equal(
                TicketResultStatus.Conflict,
                result.Status);

            Assert.Equal(
                "Closed tickets cannot be modified.",
                result.Error);

            Assert.Null(result.Value);

            Assert.False(
                context.ChangeTracker.HasChanges());
        }

        // None of the rejected commands may enter persistence.
        Assert.Equal(0, saveCalls);

        Assert.Empty(
            context.ChangeTracker.Entries<TicketAuditEvent>());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketHandover>());

        await AssertUnchangedAsync(factory, ticket);

        // Verify the complete persisted representation.
        var after = Assert.IsType<TicketDetailDto>(
            (await service.GetByIdAsync(
                ticket.Id, caller, Ct)).Value);

        Assert.Equal(before, after);

        await using var verification = factory.CreateContext();

        Assert.False(await verification.TicketAuditEvents
            .AnyAsync(e => e.TicketId == ticket.Id, Ct));

        Assert.False(await verification.TicketHandovers
            .AnyAsync(h => h.TicketId == ticket.Id, Ct));
    }

    [Fact]
    public async Task Update_customer_cannot_change_status()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var request = new UpdateTicketRequestDto(
            Status: TicketStatus.InProgress,
            RowVersion: VersionOf(ticket));

        // Act
        var result = await service.UpdateAsync(
            ticket.Id, request, Customer, Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);
        Assert.Equal(
            "Customers cannot change ticket status.",
            result.Error);

        await AssertUnchangedAsync(factory, ticket);
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent, false)]
    [InlineData(AgentId, AppRoles.Agent, true)]
    [InlineData(ManagerId, AppRoles.Manager, false)]
    [InlineData(ManagerId, AppRoles.Manager, true)]
    public async Task Update_support_staff_can_change_status_without_changing_assignment(
    string userId,
    string role,
    bool hasAssignee)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        if (hasAssignee)
        {
            await using var setup = factory.CreateContext();

            ticket = await setup.Tickets
                .SingleAsync(t => t.Id == ticket.Id);

            ticket.AssignedToId = AgentId;

            await setup.SaveChangesAsync(Ct);
        }

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var request = new UpdateTicketRequestDto(
            Status: TicketStatus.InProgress,
            RowVersion: VersionOf(ticket));

        // Act
        var result = await service.UpdateAsync(
            ticket.Id,
            request,
            new TicketCaller(userId, role),
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Success, result.Status);

        var detail = Assert.IsType<TicketDetailDto>(
            result.Value);

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .SingleAsync(t => t.Id == ticket.Id);

        Assert.Equal(TicketStatus.InProgress, saved.Status);
        Assert.Equal(saved.Status, detail.Status);

        Assert.Equal(ticket.AssignedToId, saved.AssignedToId);
        Assert.Equal(ticket.AssignedToId, detail.AssignedToId);

        Assert.Equal(ticket.HandoverCount, saved.HandoverCount);
        Assert.Equal(ticket.HandoverCount, detail.HandoverCount);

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
        var service = CreateService(context, UnusedGenerator());
        var request = new UpdateTicketRequestDto(
            Title: title, Description: description, RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(
            ticket.Id, request, new TicketCaller(userId, role), Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);
        await AssertUnchangedAsync(factory, ticket);
    }

    [Fact]
    public async Task Update_without_editable_fields_is_invalid()
    {
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var request = new UpdateTicketRequestDto(
            RowVersion: VersionOf(ticket));

        var result = await service.UpdateAsync(
            ticket.Id, request, Agent, Ct);

        Assert.Equal(TicketResultStatus.InvalidInput, result.Status);
        Assert.Null(result.Value);

        Assert.Equal(
            "At least one update field must be provided.",
            result.Error);

        await AssertUnchangedAsync(factory, ticket);
    }

    [Fact]
    public async Task Update_stale_version_cannot_overwrite_saved_changes()
    {
        using var factory = new TestDbContextFactory();
        var original = await factory.SeedTicketAsync();
        await using var context = factory.CreateContext();
        var service = CreateService(
                    context,
                    UnusedGenerator());
        var firstRequest = new UpdateTicketRequestDto(
            Title: "First saved edit", RowVersion: VersionOf(original));

        var firstResult = await service.UpdateAsync(original.Id, firstRequest, Customer, Ct);
        Assert.Equal(TicketResultStatus.Success, firstResult.Status);
        var current = Assert.IsType<TicketDetailDto>(firstResult.Value);
        Assert.NotEqual(VersionOf(original), current.RowVersion);

        await using var secondContext = factory.CreateContext();
        var secondService = CreateService(
             secondContext,
             UnusedGenerator());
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

    [Theory]
    [InlineData(TicketStatus.New, null, 0)]
    [InlineData(TicketStatus.InProgress, null, 2)]
    [InlineData(TicketStatus.Closed, null, 1)]
    [InlineData(TicketStatus.Closed, ClosureType.CustomerVerified, 3)]
    [InlineData(
    TicketStatus.Closed,
    ClosureType.ClosedWithoutVerification,
    2)]
    public async Task Read_operations_return_persisted_workflow_fields(
    TicketStatus status,
    ClosureType? closureType,
    int handoverCount)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seededTicket = await factory.SeedTicketAsync(
            status: status);

        string originalVersion;

        await using (var setup = factory.CreateContext())
        {
            var ticket = await setup.Tickets
                .SingleAsync(t => t.Id == seededTicket.Id);

            ticket.ClosureType = closureType;
            ticket.HandoverCount = handoverCount;

            await setup.SaveChangesAsync(Ct);

            originalVersion = VersionOf(ticket);
        }

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        // Act
        var listResult = await service.ListAsync(Customer, Ct);

        var detailResult = await service.GetByIdAsync(
            seededTicket.Id,
            Customer,
            Ct);

        // Assert: list projection
        Assert.Equal(TicketResultStatus.Success, listResult.Status);

        var tickets = Assert.IsAssignableFrom<
            IReadOnlyList<TicketListItemDto>>(listResult.Value);

        var listItem = Assert.Single(tickets);

        Assert.Equal(seededTicket.Id, listItem.Id);
        Assert.Equal(status, listItem.Status);
        Assert.Equal(closureType, listItem.ClosureType);
        Assert.Equal(handoverCount, listItem.HandoverCount);

        // Assert: detail projection
        Assert.Equal(TicketResultStatus.Success, detailResult.Status);

        var detail = Assert.IsType<TicketDetailDto>(
            detailResult.Value);

        Assert.Equal(seededTicket.Id, detail.Id);
        Assert.Equal(status, detail.Status);
        Assert.Equal(closureType, detail.ClosureType);
        Assert.Equal(handoverCount, detail.HandoverCount);
        Assert.Equal(originalVersion, detail.RowVersion);

        // Assert: read operations do not track Ticket entities.
        Assert.Empty(context.ChangeTracker.Entries<Ticket>());

        // Assert: persisted version is unchanged.
        await using var verification = factory.CreateContext();

        var persisted = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == seededTicket.Id);

        Assert.Equal(originalVersion, VersionOf(persisted));
        Assert.Equal(closureType, persisted.ClosureType);
        Assert.Equal(handoverCount, persisted.HandoverCount);
    }


    [Theory]
    [InlineData(Customer1Id, "UnsupportedRole")]
    [InlineData("", AppRoles.Customer)]
    [InlineData("   ", AppRoles.Agent)]
    [InlineData("", AppRoles.Admin)]
    public async Task Unsupported_caller_cannot_access_ticket_operations(
    string userId,
    string role)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var caller = new TicketCaller(userId, role);

        var request = new UpdateTicketRequestDto(
            Title: "Unauthorized edit",
            RowVersion: VersionOf(ticket));

        // Act
        var listResult = await service.ListAsync(caller, Ct);

        var detailResult = await service.GetByIdAsync(
            ticket.Id,
            caller,
            Ct);

        var updateResult = await service.UpdateAsync(
            ticket.Id,
            request,
            caller,
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Forbidden, listResult.Status);
        Assert.Equal(TicketResultStatus.Forbidden, detailResult.Status);
        Assert.Equal(TicketResultStatus.Forbidden, updateResult.Status);

        Assert.Null(listResult.Value);
        Assert.Null(detailResult.Value);
        Assert.Null(updateResult.Value);

        Assert.Empty(context.ChangeTracker.Entries<Ticket>());

        await AssertUnchangedAsync(factory, ticket);
    }

    [Fact]
    public async Task Create_missing_caller_account_is_forbidden()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var generator = new Mock<ITicketNumberGenerator>(
            MockBehavior.Strict);

        var service = CreateService(
            context,
            generator.Object);

        var caller = new TicketCaller(
            "nonexistent-customer",
            AppRoles.Customer);

        // Act
        var result = await service.CreateAsync(
            ValidCreate(),
            caller,
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        Assert.Null(result.Value);

        generator.Verify(
            g => g.GenerateAsync(It.IsAny<CancellationToken>()),
            Times.Never);

        await AssertNoCreationSideEffectsAsync(factory, context);
    }

    [Fact]
    public async Task Create_failed_ticket_insert_does_not_persist_audit()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var existingTicket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var generator = new Mock<ITicketNumberGenerator>(
            MockBehavior.Strict);

        generator.Setup(g => g.GenerateAsync(Ct))
            .ReturnsAsync(existingTicket.TicketNumber);

        var service = CreateService(
            context,
            generator.Object);

        // Act: a duplicate ticket number violates the unique index.
        await Assert.ThrowsAsync<DbUpdateException>(
            () => service.CreateAsync(
                ValidCreate(),
                Customer,
                Ct));

        // Assert: no additional ticket or audit record was committed.
        await using var verification = factory.CreateContext();

        var persisted = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(Ct);

        Assert.Equal(existingTicket.Id, persisted.Id);

        Assert.Equal(
            existingTicket.TicketNumber,
            persisted.TicketNumber);

        Assert.Equal(
            VersionOf(existingTicket),
            VersionOf(persisted));

        Assert.False(
            await verification.TicketAuditEvents.AnyAsync(Ct));

        generator.Verify(
            g => g.GenerateAsync(Ct),
            Times.Once);
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent,
    TicketStatus.New, TicketStatus.Closed)]
    [InlineData(AgentId, AppRoles.Agent,
    TicketStatus.InProgress, TicketStatus.Resolved)]
    [InlineData(AgentId, AppRoles.Agent,
    TicketStatus.InProgress, TicketStatus.New)]
    [InlineData(AgentId, AppRoles.Agent,
    TicketStatus.Resolved, TicketStatus.InProgress)]
    [InlineData(ManagerId, AppRoles.Manager,
    TicketStatus.Resolved, TicketStatus.Closed)]
    [InlineData(ManagerId, AppRoles.Manager,
    TicketStatus.Resolved, TicketStatus.Reopened)]
    [InlineData(AdminId, AppRoles.Admin,
    TicketStatus.New, TicketStatus.Resolved)]
    [InlineData(AdminId, AppRoles.Admin,
    TicketStatus.New, TicketStatus.Reopened)]
    [InlineData(AdminId, AppRoles.Admin,
    TicketStatus.Reopened, TicketStatus.Closed)]
    public async Task Update_rejects_illegal_workflow_transition(
    string userId,
    string role,
    TicketStatus currentStatus,
    TicketStatus targetStatus)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            status: currentStatus);

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var caller = new TicketCaller(userId, role);

        var request = new UpdateTicketRequestDto(
            PriorityId: AlternatePriorityId,
            Status: targetStatus,
            RowVersion: VersionOf(ticket));

        // Act
        var result = await service.UpdateAsync(
            ticket.Id, request, caller, Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Conflict, result.Status);
        Assert.Null(result.Value);

        Assert.False(string.IsNullOrWhiteSpace(result.Error));

        Assert.Equal(
            TicketStatusWorkflow.GetPatchRejectionReason(
                currentStatus, targetStatus),
            result.Error);

        Assert.False(context.ChangeTracker.HasChanges());

        await AssertUnchangedAsync(factory, ticket);

        await using var verification = factory.CreateContext();

        Assert.False(await verification.TicketAuditEvents
            .AnyAsync(e => e.TicketId == ticket.Id, Ct));

        Assert.False(await verification.TicketHandovers
            .AnyAsync(h => h.TicketId == ticket.Id, Ct));
    }

    [Theory]
    [InlineData(AgentId, AppRoles.Agent, TicketStatus.Reopened)]
    [InlineData(ManagerId, AppRoles.Manager, TicketStatus.Reopened)]
    [InlineData(AdminId, AppRoles.Admin, TicketStatus.New)]
    [InlineData(AdminId, AppRoles.Admin, TicketStatus.Reopened)]
    public async Task Update_allows_valid_start_work_transition(
    string userId,
    string role,
    TicketStatus currentStatus)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            status: currentStatus);

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var request = new UpdateTicketRequestDto(
            Status: TicketStatus.InProgress,
            RowVersion: VersionOf(ticket));

        // Act
        var result = await service.UpdateAsync(
            ticket.Id,
            request,
            new TicketCaller(userId, role),
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Success, result.Status);

        var detail = Assert.IsType<TicketDetailDto>(result.Value);

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == ticket.Id, Ct);

        Assert.Equal(TicketStatus.InProgress, saved.Status);
        Assert.Equal(saved.Status, detail.Status);

        Assert.Equal(ticket.Title, saved.Title);
        Assert.Equal(ticket.Description, saved.Description);
        Assert.Equal(ticket.AssignedToId, saved.AssignedToId);
        Assert.Equal(ticket.HandoverCount, saved.HandoverCount);
        Assert.Equal(ticket.ClosureType, saved.ClosureType);

        Assert.Equal(FixedTime, saved.UpdatedAt);
        Assert.NotEqual(VersionOf(ticket), VersionOf(saved));
        Assert.Equal(VersionOf(saved), detail.RowVersion);
    }


    [Fact]
    public async Task Update_same_status_allows_permitted_metadata_change()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            status: TicketStatus.InProgress);

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var request = new UpdateTicketRequestDto(
            PriorityId: AlternatePriorityId,
            Status: TicketStatus.InProgress,
            RowVersion: VersionOf(ticket));

        // Act
        var result = await service.UpdateAsync(
            ticket.Id, request, Agent, Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Success, result.Status);

        var detail = Assert.IsType<TicketDetailDto>(result.Value);

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == ticket.Id, Ct);

        Assert.Equal(TicketStatus.InProgress, saved.Status);
        Assert.Equal(ticket.Status, detail.Status);

        Assert.Equal(AlternatePriorityId, saved.PriorityId);
        Assert.Equal(saved.PriorityId, detail.PriorityId);

        Assert.NotEqual(VersionOf(ticket), VersionOf(saved));
        Assert.Equal(VersionOf(saved), detail.RowVersion);

        var auditEvent = await verification.TicketAuditEvents
    .AsNoTracking()
    .SingleAsync(e => e.TicketId == ticket.Id, Ct);

        Assert.Equal(
            TicketAuditEventType.MetadataChanged,
            auditEvent.EventType);

        Assert.Equal("Priority", auditEvent.FieldName);
        Assert.Equal(detail.PriorityName, auditEvent.NewValue);

        Assert.Equal(Agent.UserId, auditEvent.ActorUserId);
        Assert.Equal(Agent.Role, auditEvent.ActorRole);

        Assert.True(auditEvent.IsPublic);
        Assert.Equal(FixedTime, auditEvent.OccurredAt);
    }

    [Fact]
    public async Task Update_records_one_audit_event_per_changed_field()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            createdAt: FixedTime.AddMinutes(-10));

        const int newCategoryId = 2001;

        await using (var setup = factory.CreateContext())
        {
            setup.Categories.Add(new Category
            {
                Id = newCategoryId,
                Name = "Network Test Category",
                IsActive = true
            });

            await setup.SaveChangesAsync(Ct);
        }

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var caller = new TicketCaller(
            AdminId,
            AppRoles.Admin);

        var before = Assert.IsType<TicketDetailDto>(
            (await service.GetByIdAsync(
                ticket.Id, caller, Ct)).Value);

        var request = new UpdateTicketRequestDto(
            Title: "  Updated VPN issue  ",
            Description: "  Updated description  ",
            CategoryId: newCategoryId,
            PriorityId: AlternatePriorityId,
            Status: TicketStatus.InProgress,
            RowVersion: before.RowVersion);

        var saveCalls = 0;

        context.SavingChanges += (_, _) => saveCalls++;

        // Act
        var result = await service.UpdateAsync(
            ticket.Id, request, caller, Ct);

        // Assert: successful atomic mutation.
        Assert.Equal(TicketResultStatus.Success, result.Status);
        Assert.Equal(1, saveCalls);

        var detail = Assert.IsType<TicketDetailDto>(
            result.Value);

        await using var verification = factory.CreateContext();

        var saved = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == ticket.Id, Ct);

        Assert.Equal("Updated VPN issue", saved.Title);
        Assert.Equal("Updated description", saved.Description);
        Assert.Equal(newCategoryId, saved.CategoryId);
        Assert.Equal(AlternatePriorityId, saved.PriorityId);
        Assert.Equal(TicketStatus.InProgress, saved.Status);

        Assert.Equal(FixedTime, saved.UpdatedAt);
        Assert.Equal(ticket.CreatedAt, saved.CreatedAt);

        Assert.NotEqual(before.RowVersion, detail.RowVersion);
        Assert.Equal(VersionOf(saved), detail.RowVersion);

        // Assert: all five audit events were persisted.
        var events = await verification.TicketAuditEvents
            .AsNoTracking()
            .Where(e => e.TicketId == ticket.Id)
            .ToListAsync(Ct);

        Assert.Equal(5, events.Count);

        AssertAuditChange(
            events,
            TicketAuditEventType.MetadataChanged,
            "Title",
            before.Title,
            "Updated VPN issue");

        AssertAuditChange(
            events,
            TicketAuditEventType.MetadataChanged,
            "Description",
            before.Description,
            "Updated description");

        AssertAuditChange(
            events,
            TicketAuditEventType.MetadataChanged,
            "Category",
            before.CategoryName,
            "Network Test Category");

        AssertAuditChange(
            events,
            TicketAuditEventType.MetadataChanged,
            "Priority",
            before.PriorityName,
            detail.PriorityName);

        AssertAuditChange(
            events,
            TicketAuditEventType.StatusChanged,
            "Status",
            "New",
            "InProgress");

        Assert.All(events, auditEvent =>
        {
            Assert.Equal(ticket.Id, auditEvent.TicketId);
            Assert.Equal(caller.UserId, auditEvent.ActorUserId);
            Assert.Equal(caller.Role, auditEvent.ActorRole);
            Assert.Equal(FixedTime, auditEvent.OccurredAt);
            Assert.True(auditEvent.IsPublic);
            Assert.Null(auditEvent.Note);
        });
    }

    private static void AssertAuditChange(
    IReadOnlyList<TicketAuditEvent> events,
    TicketAuditEventType eventType,
    string fieldName,
    string oldValue,
    string newValue)
    {
        var auditEvent = Assert.Single(events, e => e.FieldName == fieldName);

        Assert.Equal(eventType, auditEvent.EventType);
        Assert.Equal(oldValue, auditEvent.OldValue);
        Assert.Equal(newValue, auditEvent.NewValue);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Update_no_op_preserves_ticket_without_saving(
    bool statusOnly)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            createdAt: FixedTime.AddMinutes(-10));

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var caller = statusOnly
            ? Agent
            : new TicketCaller(AdminId, AppRoles.Admin);

        var before = Assert.IsType<TicketDetailDto>(
            (await service.GetByIdAsync(
                ticket.Id, caller, Ct)).Value);

        var request = statusOnly
            ? new UpdateTicketRequestDto(
                Status: ticket.Status,
                RowVersion: before.RowVersion)
            : new UpdateTicketRequestDto(
                Title: $"  {ticket.Title}  ",
                Description: $"  {ticket.Description}  ",
                CategoryId: ticket.CategoryId,
                PriorityId: ticket.PriorityId,
                Status: ticket.Status,
                RowVersion: before.RowVersion);

        var saveCalls = 0;

        context.SavingChanges += (_, _) => saveCalls++;

        // Act
        var result = await service.UpdateAsync(
            ticket.Id, request, caller, Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Success, result.Status);

        var detail = Assert.IsType<TicketDetailDto>(
            result.Value);

        Assert.Equal(before, detail);
        Assert.Equal(0, saveCalls);

        Assert.False(context.ChangeTracker.HasChanges());

        await AssertUnchangedAsync(factory, ticket);

        await using var verification = factory.CreateContext();

        Assert.False(await verification.TicketAuditEvents
            .AnyAsync(e => e.TicketId == ticket.Id, Ct));
    }

    [Fact]
    public async Task Update_stale_version_rejects_effective_no_op()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            createdAt: FixedTime);

        var originalVersion = VersionOf(ticket);

        await using var firstContext = factory.CreateContext();

        var firstService = CreateService(
            firstContext,
            UnusedGenerator());

        var firstResult = await firstService.UpdateAsync(
            ticket.Id,
            new UpdateTicketRequestDto(
                Title: "First saved edit",
                RowVersion: originalVersion),
            Customer,
            Ct);

        Assert.Equal(
            TicketResultStatus.Success,
            firstResult.Status);

        var current = Assert.IsType<TicketDetailDto>(
            firstResult.Value);

        // A real mutation must advance RowVersion even
        // when the business clock has not advanced.
        Assert.Equal(FixedTime, current.UpdatedAt);

        Assert.NotEqual(
            originalVersion,
            current.RowVersion);

        await using var secondContext = factory.CreateContext();

        var secondService = CreateService(
            secondContext,
            UnusedGenerator());

        var staleRequest = new UpdateTicketRequestDto(
            Title: current.Title,
            RowVersion: originalVersion);

        // Act
        var result = await secondService.UpdateAsync(
            ticket.Id,
            staleRequest,
            Customer,
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Conflict, result.Status);
        Assert.Null(result.Value);

        Assert.False(secondContext.ChangeTracker.HasChanges());

        var persisted = Assert.IsType<TicketDetailDto>(
            (await secondService.GetByIdAsync(
                ticket.Id, Customer, Ct)).Value);

        Assert.Equal(current, persisted);

        await using var verification = factory.CreateContext();

        var auditEvent = await verification.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync(e => e.TicketId == ticket.Id, Ct);

        Assert.Equal("Title", auditEvent.FieldName);
        Assert.Equal("First saved edit", auditEvent.NewValue);
    }


    [Fact]
    public async Task Update_failed_audit_insert_rolls_back_ticket_changes()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var service = CreateService(
            context,
            UnusedGenerator());

        var invalidActor = new TicketCaller(
            "nonexistent-audit-actor",
            AppRoles.Agent);

        var request = new UpdateTicketRequestDto(
            PriorityId: AlternatePriorityId,
            RowVersion: VersionOf(ticket));

        // Act: the audit actor foreign key cannot be satisfied.
        await Assert.ThrowsAsync<DbUpdateException>(
            () => service.UpdateAsync(
                ticket.Id,
                request,
                invalidActor,
                Ct));

        // Assert: rejected changes are no longer staged.
        Assert.Empty(context.ChangeTracker.Entries<Ticket>());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketAuditEvent>());

        Assert.False(context.ChangeTracker.HasChanges());

        // A subsequent save must not persist the failed command.
        Assert.Equal(0, await context.SaveChangesAsync(Ct));

        await AssertUnchangedAsync(factory, ticket);

        await using var verification = factory.CreateContext();

        Assert.False(await verification.TicketAuditEvents
            .AnyAsync(e => e.TicketId == ticket.Id, Ct));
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
        Assert.Equal(original.ClosureType, saved.ClosureType);
        Assert.Equal(original.HandoverCount, saved.HandoverCount);
    }



    private static TicketService CreateService(
    HelpDeskDbContext context,
    ITicketNumberGenerator generator)
    {
        return new TicketService(
            context,
            generator,
            new FixedTimeProvider(),
            new TicketAuditRecorder(context));
    }

    private sealed class FixedTimeProvider : TimeProvider
    {
        public override DateTimeOffset GetUtcNow()
            => FixedTime;
    }


    private static async Task AssertNoCreationSideEffectsAsync(
    TestDbContextFactory factory,
    HelpDeskDbContext context)
    {
        Assert.Empty(context.ChangeTracker.Entries<Ticket>());

        Assert.Empty(
            context.ChangeTracker.Entries<TicketAuditEvent>());

        await using var verification = factory.CreateContext();

        Assert.False(await verification.Tickets.AnyAsync(Ct));

        Assert.False(
            await verification.TicketAuditEvents.AnyAsync(Ct));
    }

}
