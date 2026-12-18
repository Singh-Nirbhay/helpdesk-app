using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Tests.Helpers;

public sealed class TestDbContextFactory : IDisposable
{
    public const int ActiveCategoryId = 1001;
    public const int InactiveCategoryId = 1002;

    public const int DefaultPriorityId = 1001;
    public const int AlternatePriorityId = 1002;

    public const string Customer1Id = "customer-1";
    public const string Customer2Id = "customer-2";
    public const string AgentId = "agent-1";
    public const string ManagerId = "manager-1";
    public const string AdminId = "admin-1";

    private readonly SqliteConnection _connection;

    private readonly DbContextOptions<HelpDeskDbContext>
        _options;

    private int _seedTicketNumber;

    public TestDbContextFactory()
    {
        _connection = new SqliteConnection(
            "Data Source=:memory:;Foreign Keys=True;Pooling=False");

        try
        {
            _connection.Open();

            _options =
                new DbContextOptionsBuilder<HelpDeskDbContext>()
                    .UseSqlite(_connection)
                    .AddInterceptors(
                        new TestRowVersionInterceptor())
                    .Options;

            using var context = CreateContext();

            context.Database.EnsureCreated();

            SeedLookups(context);
            SeedIdentityData(context);

            context.SaveChanges();
        }
        catch
        {
            _connection.Dispose();
            throw;
        }
    }

    public HelpDeskDbContext CreateContext()
    {
        return new SqliteTicketDbContext(_options);
    }

    public async Task<Ticket> SeedTicketAsync(
        string createdById = Customer1Id,
        TicketStatus status = TicketStatus.New,
        int priorityId = DefaultPriorityId,
        DateTimeOffset? createdAt = null,
        string title = "Test ticket",
        CancellationToken cancellationToken = default,
        string? assignedToId = null)
    {
        await using var context = CreateContext();

        var timestamp = createdAt ?? DateTimeOffset.UtcNow;

        var number = Interlocked.Increment(
            ref _seedTicketNumber);

        var ticket = new Ticket
        {
            TicketNumber = $"TEST-{number:D4}",
            Title = title,
            Description = "Ticket seeded for testing.",
            CategoryId = ActiveCategoryId,
            PriorityId = priorityId,
            Status = status,
            CreatedById = createdById,
            AssignedToId = assignedToId,
            CreatedAt = timestamp,
            UpdatedAt = timestamp
        };

        context.Tickets.Add(ticket);

        await context.SaveChangesAsync(cancellationToken);

        return ticket;
    }

    private static void SeedLookups(
        HelpDeskDbContext context)
    {
        context.Categories.AddRange(
            new Category
            {
                Id = ActiveCategoryId,
                Name = "Test Active Category",
                IsActive = true
            },
            new Category
            {
                Id = InactiveCategoryId,
                Name = "Test Inactive Category",
                IsActive = false
            });

        context.Priorities.AddRange(
            new Priority
            {
                Id = DefaultPriorityId,
                Name = "Test Default Priority",
                SortOrder = 1001
            },
            new Priority
            {
                Id = AlternatePriorityId,
                Name = "Test Alternate Priority",
                SortOrder = 1002
            });
    }

    private static void SeedIdentityData(
        HelpDeskDbContext context)
    {
        var customerRole = GetOrCreateRole(
            context, AppRoles.Customer);

        var agentRole = GetOrCreateRole(
            context, AppRoles.Agent);

        var managerRole = GetOrCreateRole(
            context, AppRoles.Manager);

        var adminRole = GetOrCreateRole(
            context, AppRoles.Admin);

        AddUser(context, Customer1Id,
            "Test Customer One", customerRole);

        AddUser(context, Customer2Id,
            "Test Customer Two", customerRole);

        AddUser(context, AgentId,
            "Test Agent", agentRole);

        AddUser(context, ManagerId,
            "Test Manager", managerRole);

        AddUser(context, AdminId,
            "Test Admin", adminRole);
    }

    private static IdentityRole GetOrCreateRole(
        HelpDeskDbContext context,
        string roleName)
    {
        var normalizedName = roleName.ToUpperInvariant();

        var existingRole = context.Roles.SingleOrDefault(
            role => role.NormalizedName == normalizedName);

        if (existingRole is not null)
        {
            return existingRole;
        }

        var role = new IdentityRole
        {
            Id = $"test-role-{normalizedName}",
            Name = roleName,
            NormalizedName = normalizedName
        };

        context.Roles.Add(role);

        return role;
    }

    private static void AddUser(
        HelpDeskDbContext context,
        string userId,
        string fullName,
        IdentityRole role)
    {
        var email = $"{userId}@example.test";

        var user = new ApplicationUser
        {
            Id = userId,
            FullName = fullName,
            Email = email,
            NormalizedEmail = email.ToUpperInvariant(),
            UserName = email,
            NormalizedUserName = email.ToUpperInvariant(),
            EmailConfirmed = true
        };

        context.Users.Add(user);

        context.UserRoles.Add(
            new IdentityUserRole<string>
            {
                UserId = user.Id,
                RoleId = role.Id
            });
    }

    public void Dispose()
    {
        _connection.Dispose();
    }
}