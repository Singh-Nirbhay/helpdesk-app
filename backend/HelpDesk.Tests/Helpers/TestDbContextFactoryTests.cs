using System;
using System.Linq;
using System.Threading.Tasks;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace HelpDesk.Tests.Helpers;

public sealed class TestDbContextFactoryTests
{
    [Fact]
    public async Task Creates_schema_with_required_seed_data()
    {
        // Arrange
        using var factory = new TestDbContextFactory();
        await using var context = factory.CreateContext();

        // Act
        var activeCategory = await context.Categories
            .FindAsync(TestDbContextFactory.ActiveCategoryId);

        var inactiveCategory = await context.Categories
            .FindAsync(TestDbContextFactory.InactiveCategoryId);

        var defaultPriority = await context.Priorities
            .FindAsync(TestDbContextFactory.DefaultPriorityId);

        var alternatePriority = await context.Priorities
            .FindAsync(TestDbContextFactory.AlternatePriorityId);

        var memberships = await (
            from membership in context.UserRoles
            join role in context.Roles
                on membership.RoleId equals role.Id
            select new
            {
                membership.UserId,
                Role = role.Name
            })
            .ToListAsync();

        // Assert
        Assert.NotNull(activeCategory);
        Assert.True(activeCategory.IsActive);

        Assert.NotNull(inactiveCategory);
        Assert.False(inactiveCategory.IsActive);

        Assert.NotNull(defaultPriority);
        Assert.NotNull(alternatePriority);

        Assert.Contains(memberships, x =>
            x.UserId == TestDbContextFactory.Customer1Id
            && x.Role == AppRoles.Customer);

        Assert.Contains(memberships, x =>
            x.UserId == TestDbContextFactory.Customer2Id
            && x.Role == AppRoles.Customer);

        Assert.Contains(memberships, x =>
            x.UserId == TestDbContextFactory.AgentId
            && x.Role == AppRoles.Agent);

        Assert.Contains(memberships, x =>
            x.UserId == TestDbContextFactory.ManagerId
            && x.Role == AppRoles.Manager);

        Assert.Contains(memberships, x =>
            x.UserId == TestDbContextFactory.AdminId
            && x.Role == AppRoles.Admin);

        Assert.Empty(await context.Tickets.ToListAsync());
    }

    [Fact]
    public async Task Shares_data_between_contexts_but_not_factories()
    {
        // Arrange
        using var firstFactory = new TestDbContextFactory();
        using var secondFactory = new TestDbContextFactory();

        // Act
        var ticket = await firstFactory.SeedTicketAsync();

        await using var firstContext =
            firstFactory.CreateContext();

        await using var secondContext =
            secondFactory.CreateContext();

        // Assert
        Assert.True(await firstContext.Tickets
            .AnyAsync(t => t.Id == ticket.Id));

        Assert.Empty(await secondContext.Tickets.ToListAsync());
    }

    [Fact]
    public async Task Generates_row_version_for_new_ticket()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var ticket = BuildTicket("HD-0001");

        // Act
        context.Tickets.Add(ticket);

        await context.SaveChangesAsync();

        // Assert
        Assert.True(ticket.Id > 0);
        Assert.NotNull(ticket.RowVersion);
        Assert.Equal(8, ticket.RowVersion.Length);

        Assert.Equal(
            12,
            Convert.ToBase64String(ticket.RowVersion).Length);

        await using var verificationContext =
            factory.CreateContext();

        var persisted = await verificationContext.Tickets
            .SingleAsync(t => t.Id == ticket.Id);

        Assert.Equal(ticket.RowVersion, persisted.RowVersion);
    }

    [Fact]
    public async Task Supports_timestamp_ordering_and_id_tie_breaker()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var newestTime = new DateTimeOffset(
            2026, 12, 1, 12, 0, 0, TimeSpan.Zero);

        var first = await factory.SeedTicketAsync(
            createdAt: newestTime);

        var older = await factory.SeedTicketAsync(
            createdAt: newestTime.AddHours(-1));

        var second = await factory.SeedTicketAsync(
            createdAt: newestTime.ToOffset(
                TimeSpan.FromHours(5.5)));

        await using var context = factory.CreateContext();

        // Act
        var orderedIds = await context.Tickets
            .OrderByDescending(t => t.CreatedAt)
            .ThenByDescending(t => t.Id)
            .Select(t => t.Id)
            .ToListAsync();

        // Assert
        Assert.Equal(
            new[] { second.Id, first.Id, older.Id },
            orderedIds);
    }

    [Fact]
    public async Task Generates_new_version_and_rejects_stale_write()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var seeded = await factory.SeedTicketAsync();

        await using var firstContext =
            factory.CreateContext();

        await using var secondContext =
            factory.CreateContext();

        var firstTicket = await firstContext.Tickets
            .SingleAsync(t => t.Id == seeded.Id);

        var secondTicket = await secondContext.Tickets
            .SingleAsync(t => t.Id == seeded.Id);

        var originalVersion = firstTicket.RowVersion.ToArray();

        // Act: first writer succeeds.
        firstTicket.Title = "First update";

        firstContext.SaveChanges();

        // Assert: version has advanced.
        Assert.Equal(8, firstTicket.RowVersion.Length);

        Assert.False(originalVersion.SequenceEqual(
            firstTicket.RowVersion));

        // Act and Assert: second writer has a stale token.
        secondTicket.Title = "Stale update";

        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(
            () => secondContext.SaveChangesAsync());

        // Assert: stale update did not overwrite the first.
        await using var verificationContext =
            factory.CreateContext();

        var persisted = await verificationContext.Tickets
            .SingleAsync(t => t.Id == seeded.Id);

        Assert.Equal("First update", persisted.Title);

        Assert.Equal(
            firstTicket.RowVersion,
            persisted.RowVersion);
    }

    [Fact]
    public async Task Enforces_foreign_key_constraints()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var ticket = BuildTicket("HD-0001");

        ticket.CreatedById = "nonexistent-user";

        context.Tickets.Add(ticket);

        // Act and Assert
        await Assert.ThrowsAsync<DbUpdateException>(
            () => context.SaveChangesAsync());
    }

    [Fact]
    public async Task Enforces_unique_ticket_numbers()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var existing = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        context.Tickets.Add(
            BuildTicket(existing.TicketNumber));

        // Act and Assert
        await Assert.ThrowsAsync<DbUpdateException>(
            () => context.SaveChangesAsync());
    }

    private static Ticket BuildTicket(string ticketNumber)
    {
        var now = DateTimeOffset.UtcNow;

        return new Ticket
        {
            TicketNumber = ticketNumber,
            Title = "Test ticket",
            Description = "Fixture verification ticket.",
            CategoryId = TestDbContextFactory.ActiveCategoryId,
            PriorityId = TestDbContextFactory.DefaultPriorityId,
            CreatedById = TestDbContextFactory.Customer1Id,
            Status = TicketStatus.New,
            CreatedAt = now,
            UpdatedAt = now
        };
    }
}