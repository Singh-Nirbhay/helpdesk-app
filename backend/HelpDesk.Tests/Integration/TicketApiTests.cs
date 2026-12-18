using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;
using HelpDesk.Api.Data;
using Microsoft.Data.SqlClient;
using static HelpDesk.Tests.Integration.TicketTestFixture;

namespace HelpDesk.Tests.Integration;

[Trait("Category", "TicketIntegration")]
public sealed partial class TicketApiTests : IClassFixture<TicketTestFixture>
{
    private const string Tickets = "/api/tickets";
    private static readonly JsonSerializerOptions TicketJsonOptions =
    new(JsonSerializerDefaults.Web)
    {
        Converters =
        {
            new JsonStringEnumConverter<TicketStatus>(
                namingPolicy: null,
                allowIntegerValues: false),

            new JsonStringEnumConverter<ClosureType>(
                namingPolicy: null,
                allowIntegerValues: false),

            new JsonStringEnumConverter<TicketAuditEventType>(
                namingPolicy: null,
                allowIntegerValues: false)
        }
    };
    private readonly TicketTestFixture _fixture;

    private static async Task<JsonDocument> ReadProblemResponseAsync(
    HttpResponseMessage response,
    HttpStatusCode expectedStatus)
    {
        Assert.Equal(expectedStatus, response.StatusCode);

        Assert.Equal(
            "application/problem+json",
            response.Content.Headers.ContentType?.MediaType);

        var body = await response.Content.ReadAsStringAsync();

        var document = JsonDocument.Parse(body);

        try
        {
            var problem = document.RootElement;

            Assert.Equal(
                (int)expectedStatus,
                problem.GetProperty("status").GetInt32());

            Assert.False(string.IsNullOrWhiteSpace(
                problem.GetProperty("traceId").GetString()));

            return document;
        }
        catch
        {
            document.Dispose();
            throw;
        }
    }

    public TicketApiTests(TicketTestFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task Anonymous_caller_cannot_access_any_ticket_endpoint()
    {
        using var client =
            await _fixture.AnonymousClientAsync();

        using var list = await client.GetAsync(Tickets);

        using var detail = await client.GetAsync(
            $"{Tickets}/1");

        using var create = await client.PostAsJsonAsync(
            Tickets, ValidCreate());

        using var update = await client.PatchAsJsonAsync(
            $"{Tickets}/1",
            new { title = "Changed" });

        using var handover = await client.PostAsJsonAsync(
            $"{Tickets}/1/handover",
            new
            {
                toUserId = _fixture.UserId(Agent),
                reason = "Initial assignment",
                rowVersion = "AAAAAAAAAAA="
            });

        using var timeline = await client.GetAsync(
            $"{Tickets}/1/timeline");

        Assert.All(
            new[]
            {
            list,
            detail,
            create,
            update,
            handover,
            timeline
            },
            response => Assert.Equal(
                HttpStatusCode.Unauthorized,
                response.StatusCode));
    }

    [Theory]
    [InlineData(Customer, true)]
    [InlineData(Admin, true)]
    [InlineData(Agent, false)]
    [InlineData(Manager, false)]
    public async Task Creation_enforces_role_and_server_owned_fields(string key, bool allowed)
    {
        using var client = await _fixture.LoginAsync(key);
        if (!allowed)
        {
            using var response = await client.PostAsJsonAsync(Tickets, ValidCreate());
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            return;
        }

        var ticket = await CreateTicketAsync(client);
        Assert.Equal(_fixture.UserId(key), ticket.CreatedById);
        Assert.Equal(TicketStatus.New, ticket.Status);
        Assert.Null(ticket.AssignedToId);
        Assert.Null(ticket.AssignedToName);
        Assert.Equal(ticket.CreatedAt, ticket.UpdatedAt);
        Assert.Equal(TimeSpan.Zero, ticket.CreatedAt.Offset);
        Assert.Matches(@"^HD-\d{4,}$", ticket.TicketNumber);
    }

    [Theory]
    [InlineData("status", 5)]
    [InlineData("createdById", "another-user")]
    [InlineData("assignedToId", "another-user")]
    public async Task Create_rejects_overposting(string field, object value)
    {
        using var client = await _fixture.LoginAsync(Customer);
        var payload = new Dictionary<string, object>
        {
            ["title"] = "Overposting test",
            ["description"] = "Must not be created",
            ["categoryId"] = 2,
            ["priorityId"] = 3,
            [field] = value
        };
        using var response = await client.PostAsJsonAsync(Tickets, payload);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        await using var db = _fixture.CreateDbContext();
        Assert.False(await db.Tickets.AnyAsync(t => t.Title == "Overposting test"));
    }

    [Theory]
    [InlineData(" ", 2, 3)]
    [InlineData("Valid title", 0, 3)]
    [InlineData("Valid title", 2147483647, 3)]
    [InlineData("Valid title", 2, 2147483647)]
    public async Task Create_rejects_invalid_input(string title, int categoryId, int priorityId)
    {
        using var client = await _fixture.LoginAsync(Customer);
        using var response = await client.PostAsJsonAsync(Tickets,
            new { title, description = "Validation", categoryId, priorityId });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Theory]
    [InlineData(Customer)]
    [InlineData(Agent)]
    [InlineData(Manager)]
    [InlineData(Admin)]
    public async Task Patch_rejects_assignment_property_for_every_role(
    string key)
    {
        // Arrange
        using var owner = await _fixture.LoginAsync(Customer);
        using var caller = await _fixture.LoginAsync(key);

        var ticket = await CreateTicketAsync(owner);

        var recipientId = _fixture.UserId(Agent);

        object[] invalidPayloads =
        {
        new { assignedToId = recipientId },

        new
        {
            assignedToId = recipientId,
            priorityId = 4
        },

        new
        {
            assignedToId = (string?)null,
            priorityId = 4
        }
    };

        // Act and assert
        foreach (var payload in invalidPayloads)
        {
            await AssertRejectedUnchangedAsync(
                caller,
                ticket,
                payload,
                HttpStatusCode.BadRequest);
        }

        // Verify that no history was introduced by rejected requests.
        await using var db = _fixture.CreateDbContext();

        var auditEvents = await db.TicketAuditEvents
            .AsNoTracking()
            .Where(e => e.TicketId == ticket.Id)
            .ToListAsync();

        var creationEvent = Assert.Single(auditEvents);

        Assert.Equal(
            TicketAuditEventType.TicketCreated,
            creationEvent.EventType);

        Assert.False(await db.TicketHandovers
            .AnyAsync(h => h.TicketId == ticket.Id));
    }

    [Fact]
    public async Task Inactive_category_is_rejected_on_create_and_update()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var agent = await _fixture.LoginAsync(Agent);
        var ticket = await CreateTicketAsync(customer);
        await using var db = _fixture.CreateDbContext();
        var category = await db.Categories.SingleAsync(c => c.Id == 2);
        var wasActive = category.IsActive;
        Assert.True(wasActive);
        try
        {
            category.IsActive = false;
            await db.SaveChangesAsync();
            using var response = await customer.PostAsJsonAsync(Tickets, ValidCreate());
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            await AssertRejectedUnchangedAsync(agent, ticket, new { categoryId = 2 }, HttpStatusCode.BadRequest);
        }
        finally
        {
            category.IsActive = wasActive;
            await db.SaveChangesAsync();
        }
    }

    [Fact]
    public async Task Service_rejects_unsupported_roles_and_staff_creation_without_controller()
    {
        using var client = await _fixture.LoginAsync(Customer);
        var ticket = await CreateTicketAsync(client);
        await using var db = _fixture.CreateDbContext();
        var service = new TicketService(
                    db,
                    new SqlServerTicketNumberGenerator(db),
                    TimeProvider.System,
                    new TicketAuditRecorder(db));
        var request = new CreateTicketRequestDto("Valid title", "Valid description", 2, 3);
        foreach (var key in new[] { Agent, Manager })
        {
            var role = key == Agent ? AppRoles.Agent : AppRoles.Manager;
            var result = await service.CreateAsync(request,
                new TicketCaller(_fixture.UserId(key), role), CancellationToken.None);
            Assert.Equal(TicketResultStatus.Forbidden, result.Status);
        }
        var unsupported = new TicketCaller(_fixture.UserId(Customer), "UnsupportedRole");
        Assert.Equal(TicketResultStatus.Forbidden,
            (await service.CreateAsync(request, unsupported, CancellationToken.None)).Status);
        Assert.Equal(TicketResultStatus.Forbidden,
            (await service.ListAsync(unsupported, CancellationToken.None)).Status);
        Assert.Equal(TicketResultStatus.Forbidden,
            (await service.GetByIdAsync(ticket.Id, unsupported, CancellationToken.None)).Status);
        Assert.Equal(TicketResultStatus.Forbidden,
            (await service.UpdateAsync(ticket.Id, new UpdateTicketRequestDto(Title: "Denied", RowVersion: ticket.RowVersion),
                unsupported, CancellationToken.None)).Status);
    }

    [Fact]
    public async Task Visibility_is_owner_scoped_for_customers_and_global_for_staff()
    {
        using var owner = await _fixture.LoginAsync(Customer);
        using var other = await _fixture.LoginAsync(OtherCustomer);
        var ticket = await CreateTicketAsync(owner);
        var otherTicket = await CreateTicketAsync(other);

        var ownList = await ReadListAsync(owner);
        var otherList = await ReadListAsync(other);
        Assert.Contains(ownList, t => t.Id == ticket.Id);
        Assert.DoesNotContain(ownList, t => t.Id == otherTicket.Id);
        Assert.Contains(otherList, t => t.Id == otherTicket.Id);
        Assert.DoesNotContain(otherList, t => t.Id == ticket.Id);

        using var hidden = await other.GetAsync($"{Tickets}/{ticket.Id}");
        using var missing = await other.GetAsync($"{Tickets}/2147483647");
        using var forbiddenUpdate = await other.PatchAsJsonAsync($"{Tickets}/{ticket.Id}", new { title = "Not mine", rowVersion = ticket.RowVersion });
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, forbiddenUpdate.StatusCode);
        Assert.Equal(ticket, await ReadTicketAsync(owner, ticket.Id));

        foreach (var key in new[] { Agent, Manager, Admin })
        {
            using var staff = await _fixture.LoginAsync(key);
            var visible = await ReadListAsync(staff);
            Assert.Contains(visible, t => t.Id == ticket.Id);
            Assert.Contains(visible, t => t.Id == otherTicket.Id);
            Assert.Equal(ticket, await ReadTicketAsync(staff, ticket.Id));
        }
    }

    [Fact]
    public async Task List_is_lightweight_and_stably_ordered()
    {
        using var client = await _fixture.LoginAsync(Customer);
        var first = await CreateTicketAsync(client);
        var second = await CreateTicketAsync(client);
        await using (var db = _fixture.CreateDbContext())
        {
            var tickets = await db.Tickets.Where(t => t.Id == first.Id || t.Id == second.Id).ToListAsync();
            foreach (var ticket in tickets) ticket.CreatedAt = first.CreatedAt;
            await db.SaveChangesAsync();
        }

        using var response = await client.GetAsync(Tickets);
        response.EnsureSuccessStatusCode();
        using var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        foreach (var item in json.RootElement.EnumerateArray())
        {
            Assert.False(item.TryGetProperty("description", out _));
            Assert.False(item.TryGetProperty("createdById", out _));
            Assert.False(item.TryGetProperty("assignedToId", out _));
            Assert.False(item.TryGetProperty("categoryId", out _));
            Assert.False(item.TryGetProperty("priorityId", out _));
            Assert.False(item.TryGetProperty("rowVersion", out _));
            Assert.Equal(JsonValueKind.String, item.GetProperty("status").ValueKind);
        }
        var list = await ReadListAsync(client);
        Assert.Equal(list.OrderByDescending(t => t.CreatedAt).ThenByDescending(t => t.Id).Select(t => t.Id),
            list.Select(t => t.Id));
        Assert.Equal(new[] { second.Id, first.Id }, list.Where(t => t.Id == first.Id || t.Id == second.Id).Select(t => t.Id));
    }

    [Fact]
    public async Task Customer_can_edit_new_ticket_but_cannot_change_restricted_fields_or_open_ticket()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var agent = await _fixture.LoginAsync(Agent);
        var ticket = await CreateTicketAsync(customer);
        var updated = await UpdateTicketAsync(customer, ticket, new { title = "Updated title", priorityId = 4 });
        Assert.Equal("Updated title", updated.Title);
        Assert.Equal(4, updated.PriorityId);
        Assert.Equal(ticket.Description, updated.Description);
        Assert.Equal(ticket.CreatedAt, updated.CreatedAt);
        Assert.True(updated.UpdatedAt >= ticket.UpdatedAt);
        Assert.Equal(TicketStatus.New, updated.Status);

        await AssertRejectedUnchangedAsync(
            customer,
            updated,
            new { priorityId = 1, status = "InProgress" },
            HttpStatusCode.Forbidden,
            "Customers cannot change ticket status.");

        await AssertRejectedUnchangedAsync(
                customer,
                updated,
                new { assignedToId = _fixture.UserId(Agent) },
                HttpStatusCode.BadRequest);

        await AssertRejectedUnchangedAsync(customer, updated, new { title = "   " }, HttpStatusCode.BadRequest);

        updated = await AssignTicketForWorkAsync(updated, Agent);
        var opened = await UpdateTicketAsync(agent, updated, new { status = "InProgress" });
        Assert.Equal(TicketStatus.InProgress, opened.Status);
        await AssertRejectedUnchangedAsync(customer, opened, new { title = "Too late" }, HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task Start_work_requires_current_assignment_after_handover()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var agent = await _fixture.LoginAsync(Agent);
        using var manager = await _fixture.LoginAsync(Manager);
        using var admin = await _fixture.LoginAsync(Admin);

        var original = await CreateTicketAsync(customer);
        var startWork = new { status = "InProgress" };

        const string expectedOwnershipDenial =
            "Only the assigned staff member can start work on this ticket.";

        var historyBefore = await ReadHistoryIdsAsync(original.Id);

        foreach (var staff in new[] { agent, manager, admin })
        {
            await AssertRejectedUnchangedAsync(
                staff, original, startWork, HttpStatusCode.Forbidden,
                expectedOwnershipDenial);
        }

        var historyAfterDenials = await ReadHistoryIdsAsync(original.Id);
        Assert.Equal(historyBefore.AuditIds, historyAfterDenials.AuditIds);
        Assert.Equal(historyBefore.HandoverIds, historyAfterDenials.HandoverIds);

        var initial = await HandoverTicketAsync(
            manager, original, _fixture.UserId(Agent));

        Assert.Equal(TicketStatus.New, initial.Ticket.Status);
        Assert.Equal(0, initial.Ticket.HandoverCount);

        await AssertRejectedUnchangedAsync(
            manager, initial.Ticket, startWork, HttpStatusCode.Forbidden,
            expectedOwnershipDenial);

        var transfer = await HandoverTicketAsync(
            agent, initial.Ticket, _fixture.UserId(Manager));

        using var staleStart = await agent.PatchAsJsonAsync(
            $"{Tickets}/{original.Id}",
            WithRowVersion(startWork, initial.Ticket.RowVersion));

        Assert.Equal(HttpStatusCode.Conflict, staleStart.StatusCode);

        await AssertRejectedUnchangedAsync(
            agent, transfer.Ticket, startWork, HttpStatusCode.Forbidden,
            expectedOwnershipDenial);

        var started = await UpdateTicketAsync(
            manager, transfer.Ticket, startWork);

        Assert.Equal(TicketStatus.InProgress, started.Status);
        Assert.Equal(_fixture.UserId(Manager), started.AssignedToId);
        Assert.Equal(1, started.HandoverCount);

        var audit = await ReadAuditSnapshotAsync(original.Id);

        Assert.Equal(4, audit.Length);

        var statusEvent = Assert.Single(audit,
            e => e.EventType == TicketAuditEventType.StatusChanged);

        Assert.Equal(AppRoles.Manager, statusEvent.ActorRole);
        Assert.Equal("New", statusEvent.OldValue);
        Assert.Equal("InProgress", statusEvent.NewValue);
    }

    [Theory]
    [InlineData(Agent)]
    [InlineData(Manager)]
    public async Task Staff_can_update_status_and_metadata_but_not_customer_content(
    string key)
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var staff = await _fixture.LoginAsync(key);

        var ticket = await CreateTicketAsync(customer);

        // Assert: restricted content cannot be modified.
        await AssertRejectedUnchangedAsync(
            staff,
            ticket,
            new { title = "Forbidden", priorityId = 4 },
            HttpStatusCode.Forbidden,
            "Agents and managers cannot change the ticket title or description.");

        await AssertRejectedUnchangedAsync(
            staff,
            ticket,
            new { description = "Forbidden" },
            HttpStatusCode.Forbidden,
            "Agents and managers cannot change the ticket title or description.");

        // Assert: invalid field values are rejected.
        await AssertRejectedUnchangedAsync(
            staff,
            ticket,
            new { status = "Unknown" },
            HttpStatusCode.BadRequest);

        await AssertRejectedUnchangedAsync(
            staff,
            ticket,
            new { categoryId = int.MaxValue },
            HttpStatusCode.BadRequest);

        await AssertRejectedUnchangedAsync(
            staff,
            ticket,
            new { priorityId = int.MaxValue },
            HttpStatusCode.BadRequest);

        ticket = await AssignTicketForWorkAsync(ticket, key);

        // Act: permitted update.
        var updated = await UpdateTicketAsync(
            staff,
            ticket,
            new
            {
                status = "InProgress",
                categoryId = 1,
                priorityId = 4
            });

        // Assert: permitted changes.
        Assert.Equal(TicketStatus.InProgress, updated.Status);
        Assert.Equal(1, updated.CategoryId);
        Assert.Equal(4, updated.PriorityId);

        // Assert: protected fields remain unchanged.
        Assert.Equal(ticket.Title, updated.Title);
        Assert.Equal(ticket.Description, updated.Description);
        Assert.Equal(ticket.AssignedToId, updated.AssignedToId);
        Assert.Equal(ticket.HandoverCount, updated.HandoverCount);
        Assert.Equal(ticket.ClosureType, updated.ClosureType);

        Assert.Equal(updated, await ReadTicketAsync(staff, ticket.Id));
    }

    [Fact]
    public async Task Admin_can_override_editable_fields_but_not_creator_or_ticket_number()
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var admin = await _fixture.LoginAsync(Admin);

        var ticket = await CreateTicketAsync(customer);

        Assert.Null(ticket.AssignedToId);
        ticket = await AssignTicketForWorkAsync(ticket, Admin);

        // Act
        var updated = await UpdateTicketAsync(
            admin,
            ticket,
            new
            {
                title = "Admin title",
                description = "Admin description",
                categoryId = 1,
                priorityId = 4,
                status = "InProgress"
            });

        // Assert: permitted changes.
        Assert.Equal("Admin title", updated.Title);
        Assert.Equal("Admin description", updated.Description);
        Assert.Equal(1, updated.CategoryId);
        Assert.Equal(4, updated.PriorityId);
        Assert.Equal(TicketStatus.InProgress, updated.Status);

        // Assert: protected fields remain unchanged.
        Assert.Equal(ticket.Id, updated.Id);
        Assert.Equal(ticket.CreatedById, updated.CreatedById);
        Assert.Equal(ticket.TicketNumber, updated.TicketNumber);
        Assert.Equal(ticket.CreatedAt, updated.CreatedAt);
        Assert.Equal(ticket.AssignedToId, updated.AssignedToId);
        Assert.Equal(ticket.HandoverCount, updated.HandoverCount);
        Assert.Equal(ticket.ClosureType, updated.ClosureType);

        // Verify the persisted state matches the returned response.
        Assert.Equal(updated, await ReadTicketAsync(admin, ticket.Id));

        // Assert: overposting remains prohibited.
        await AssertRejectedUnchangedAsync(
            admin,
            updated,
            new { createdById = _fixture.UserId(Admin) },
            HttpStatusCode.BadRequest);

        await AssertRejectedUnchangedAsync(
            admin,
            updated,
            new { ticketNumber = "HD-FAKE" },
            HttpStatusCode.BadRequest);

        await using var db = _fixture.CreateDbContext();

        var auditEvents = await db.TicketAuditEvents
            .AsNoTracking()
            .Where(e => e.TicketId == ticket.Id)
            .ToListAsync();

        Assert.Equal(7, auditEvents.Count);

        Assert.Single(auditEvents, e =>
            e.EventType == TicketAuditEventType.TicketCreated);

        var changes = auditEvents
            .Where(e => e.EventType is TicketAuditEventType.MetadataChanged
                or TicketAuditEventType.StatusChanged)
            .ToArray();

        Assert.Equal(5, changes.Length);

        Assert.Equal(
            new[] { "Category", "Description", "Priority", "Status", "Title" },
            changes.Select(e => e.FieldName).OrderBy(name => name).ToArray());

        var categoryEvent = Assert.Single(changes, e => e.FieldName == "Category");

        Assert.Equal(ticket.CategoryName, categoryEvent.OldValue);
        Assert.Equal(updated.CategoryName, categoryEvent.NewValue);

        var priorityEvent = Assert.Single(changes, e => e.FieldName == "Priority");

        Assert.Equal(ticket.PriorityName, priorityEvent.OldValue);
        Assert.Equal(updated.PriorityName, priorityEvent.NewValue);

        var statusEvent = Assert.Single(changes, e => e.FieldName == "Status");

        Assert.Equal(
            TicketAuditEventType.StatusChanged,
            statusEvent.EventType);

        Assert.Equal("New", statusEvent.OldValue);
        Assert.Equal("InProgress", statusEvent.NewValue);

        Assert.All(changes, auditEvent =>
        {
            Assert.Equal(
                _fixture.UserId(Admin),
                auditEvent.ActorUserId);

            Assert.Equal(AppRoles.Admin, auditEvent.ActorRole);
            Assert.Equal(updated.UpdatedAt, auditEvent.OccurredAt);
            Assert.True(auditEvent.IsPublic);
        });

    }


    [Theory]
    [InlineData(Agent, "Resolved")]
    [InlineData(Manager, "Closed")]
    [InlineData(Admin, "Reopened")]
    [InlineData(Admin, "Resolved")]
    public async Task Patch_rejects_illegal_workflow_transition(
    string key,
    string targetStatus)
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var staff = await _fixture.LoginAsync(key);

        var ticket = await CreateTicketAsync(customer);

        ticket = await AssignTicketForWorkAsync(ticket, key);

        var workingTicket = await UpdateTicketAsync(
            staff,
            ticket,
            new { status = "InProgress" });

        Assert.Equal(
            TicketStatus.InProgress,
            workingTicket.Status);

        // Act and assert
        await AssertRejectedUnchangedAsync(
            staff,
            workingTicket,
            new
            {
                status = targetStatus,
                priorityId = 4
            },
            HttpStatusCode.Conflict);
    }


    [Fact]
    public async Task Parallel_creations_allocate_distinct_numbers_and_persist_all_tickets()
    {
        using var client = await _fixture.LoginAsync(Customer);
        const int count = 12;
        var tickets = await Task.WhenAll(Enumerable.Range(0, count).Select(_ => CreateTicketAsync(client)));
        Assert.Equal(count, tickets.Select(t => t.Id).Distinct().Count());
        Assert.Equal(count, tickets.Select(t => t.TicketNumber).Distinct().Count());
        var ids = tickets.Select(t => t.Id).ToArray();
        await using var db = _fixture.CreateDbContext();
        Assert.Equal(count, await db.Tickets.CountAsync(t => ids.Contains(t.Id)));
    }

    [Fact]
    public async Task Customer_save_conflicts_when_agent_opens_ticket_after_authorization()
    {
        using var client = await _fixture.LoginAsync(Customer);
        var ticket = await AssignTicketForWorkAsync(
            await CreateTicketAsync(client), Agent);
        await using var agentDb = _fixture.CreateDbContext();
        var beforeVersion = await agentDb.Tickets.AsNoTracking()
            .Where(t => t.Id == ticket.Id).Select(t => t.RowVersion).SingleAsync();
        var interceptor = new BeforeFirstSaveInterceptor(async cancellationToken =>
        {
            var agentService = new TicketService(
                                 agentDb,
                                 new SqlServerTicketNumberGenerator(agentDb),
                                 TimeProvider.System,
                                 new TicketAuditRecorder(agentDb));
            var result = await agentService.UpdateAsync(ticket.Id,
                new UpdateTicketRequestDto(Status: TicketStatus.InProgress, RowVersion: ticket.RowVersion),
                new TicketCaller(_fixture.UserId(Agent), AppRoles.Agent), cancellationToken);
            Assert.Equal(TicketResultStatus.Success, result.Status);
        });
        await using var customerDb = _fixture.CreateDbContext(interceptor);
        var customerService = new TicketService(
                                     customerDb,
                                     new SqlServerTicketNumberGenerator(customerDb),
                                     TimeProvider.System,
                                     new TicketAuditRecorder(customerDb));

        var conflict = await customerService.UpdateAsync(ticket.Id,
            new UpdateTicketRequestDto(Title: "Stale customer change", RowVersion: ticket.RowVersion),
            new TicketCaller(_fixture.UserId(Customer), AppRoles.Customer), CancellationToken.None);

        Assert.True(interceptor.Executed);
        Assert.Equal(TicketResultStatus.Conflict, conflict.Status);
        Assert.Null(conflict.Value);
        Assert.Empty(customerDb.ChangeTracker.Entries<Ticket>());

        Assert.Empty(
            customerDb.ChangeTracker.Entries<TicketAuditEvent>());

        Assert.False(customerDb.ChangeTracker.HasChanges());

        // Verify that the failed command cannot be persisted later.
        Assert.Equal(0, await customerDb.SaveChangesAsync());

        await using var verificationDb = _fixture.CreateDbContext();
        var stored = await verificationDb.Tickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        Assert.Equal(TicketStatus.InProgress, stored.Status);
        Assert.Equal(ticket.Title, stored.Title);
        Assert.Equal(8, stored.RowVersion.Length);
        Assert.False(beforeVersion.SequenceEqual(stored.RowVersion));

        var auditEvents = await verificationDb.TicketAuditEvents
    .AsNoTracking()
    .Where(e => e.TicketId == ticket.Id)
    .ToListAsync();

        Assert.Equal(3, auditEvents.Count);

        var creationEvent = Assert.Single(auditEvents, e =>
                e.EventType == TicketAuditEventType.TicketCreated);

        Assert.Equal(
            _fixture.UserId(Customer),
            creationEvent.ActorUserId);

        var statusEvent = Assert.Single(auditEvents, e =>
                e.EventType == TicketAuditEventType.StatusChanged);

        Assert.Equal(
            _fixture.UserId(Agent),
            statusEvent.ActorUserId);

        Assert.Equal("Status", statusEvent.FieldName);
        Assert.Equal("New", statusEvent.OldValue);
        Assert.Equal("InProgress", statusEvent.NewValue);

        Assert.True(statusEvent.IsPublic);

        Assert.Equal(stored.UpdatedAt, statusEvent.OccurredAt);

        Assert.DoesNotContain(
            auditEvents,
            e => e.EventType == TicketAuditEventType.MetadataChanged);
    }

    [Fact]
    public async Task Patch_no_op_preserves_version_and_rejects_stale_replay()
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var agent = await _fixture.LoginAsync(Agent);

        var original = await CreateTicketAsync(customer);

        var updated = await UpdateTicketAsync(
            agent,
            original,
            new { priorityId = 4 });

        // Act: submit the same values with the current version.
        using var noOpResponse = await agent.PatchAsJsonAsync(
            $"{Tickets}/{updated.Id}",
            new
            {
                priorityId = updated.PriorityId,
                status = updated.Status.ToString(),
                rowVersion = updated.RowVersion
            });

        // Assert: successful no-op with unchanged representation.
        Assert.Equal(HttpStatusCode.OK, noOpResponse.StatusCode);

        var noOpDetail = await ReadDetailAsync(noOpResponse);

        Assert.Equal(updated, noOpDetail);

        // Act: submit the same values with an outdated version.
        using var staleResponse = await agent.PatchAsJsonAsync(
            $"{Tickets}/{updated.Id}",
            new
            {
                priorityId = updated.PriorityId,
                rowVersion = original.RowVersion
            });

        // Assert: stale no-op requests are still rejected.
        Assert.Equal(
            HttpStatusCode.Conflict,
            staleResponse.StatusCode);

        Assert.Equal(
            updated,
            await ReadTicketAsync(agent, updated.Id));

        // Assert: no extra audit events.
        await using var db = _fixture.CreateDbContext();

        var auditEvents = await db.TicketAuditEvents
            .AsNoTracking()
            .Where(e => e.TicketId == updated.Id)
            .ToListAsync();

        Assert.Equal(2, auditEvents.Count);

        Assert.Single(auditEvents, e =>
            e.EventType == TicketAuditEventType.TicketCreated);

        var metadataEvent = Assert.Single(auditEvents, e =>
                e.EventType == TicketAuditEventType.MetadataChanged);

        Assert.Equal("Priority", metadataEvent.FieldName);
        Assert.Equal(original.PriorityName, metadataEvent.OldValue);
        Assert.Equal(updated.PriorityName, metadataEvent.NewValue);
    }

    [Fact]
    public async Task Stale_browser_version_conflicts_even_when_ticket_remains_new()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var agent = await _fixture.LoginAsync(Agent);
        var original = await CreateTicketAsync(customer);
        var updated = await UpdateTicketAsync(agent, original, new { priorityId = 4 });
        Assert.Equal(TicketStatus.New, updated.Status);

        using var response = await customer.PatchAsJsonAsync($"{Tickets}/{original.Id}",
            new { title = "Stale browser edit", rowVersion = original.RowVersion });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal(updated, await ReadTicketAsync(customer, original.Id));

        var retried = await UpdateTicketAsync(customer, updated, new { title = "Reviewed edit" });
        Assert.Equal("Reviewed edit", retried.Title);
        Assert.Equal(updated.PriorityId, retried.PriorityId);
    }

    [Fact]
    public async Task Missing_or_invalid_row_version_is_rejected_without_modifying_ticket()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        var ticket = await CreateTicketAsync(customer);
        object[] invalidPayloads =
        {
            new { title = "Invalid version" },
            new { title = "Invalid version", rowVersion = (string?)null },
            new { title = "Invalid version", rowVersion = "" },
            new { title = "Invalid version", rowVersion = "!!!!!!!!!!!!" },
            new { title = "Invalid version", rowVersion = "AQIDBAUGBwgJ" }
        };
        foreach (var payload in invalidPayloads)
        {
            using var response = await customer.PatchAsJsonAsync($"{Tickets}/{ticket.Id}", payload);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Equal(ticket, await ReadTicketAsync(customer, ticket.Id));
        }
    }

    [Fact]
    public async Task Status_is_serialized_as_string_and_numeric_updates_are_rejected()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var agent = await _fixture.LoginAsync(Agent);
        var ticket = await CreateTicketAsync(customer);
        using var response = await agent.GetAsync($"{Tickets}/{ticket.Id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("New", json.RootElement.GetProperty("status").GetString());
        await AssertRejectedUnchangedAsync(agent, ticket, new { status = 2 }, HttpStatusCode.BadRequest);
        await AssertRejectedUnchangedAsync(agent, ticket, new { status = "Unknown" }, HttpStatusCode.BadRequest);
        await AssertRejectedUnchangedAsync(
             agent,
             ticket,
            new { status = "Open" },
            HttpStatusCode.BadRequest);

        await AssertRejectedUnchangedAsync(
            agent,
            ticket,
            new { status = "Pending" },
            HttpStatusCode.BadRequest);
        ticket = await AssignTicketForWorkAsync(ticket, Agent);
        var updated = await UpdateTicketAsync(agent, ticket, new { status = "InProgress" });
        Assert.Equal(TicketStatus.InProgress, updated.Status);
    }

    [Theory]
    [InlineData(Manager, AppRoles.Manager)]
    [InlineData(Admin, AppRoles.Admin)]
    public async Task Handover_persists_initial_assignment_and_transfer(
    string callerKey,
    string callerRole)
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var staff = await _fixture.LoginAsync(callerKey);
        using var agent = await _fixture.LoginAsync(Agent);

        var original = await CreateTicketAsync(customer);

        Assert.Null(original.AssignedToId);
        Assert.Equal(0, original.HandoverCount);

        // Act: initial assignment.
        var initial = await HandoverTicketAsync(
            staff,
            original,
            _fixture.UserId(Agent));

        await AssertPersistedHandoverAsync(
            original,
            initial,
            callerKey,
            callerRole,
            Agent,
            expectedCount: 0);

        Assert.Null(initial.FromUserId);
        Assert.Null(initial.FromUserName);

        Assert.Equal(
            initial.Ticket,
            await ReadTicketAsync(customer, original.Id));

        // Act: the owning Agent transfers the ticket.
        var transfer = await HandoverTicketAsync(
            agent,
            initial.Ticket,
            _fixture.UserId(Manager));

        await AssertPersistedHandoverAsync(
            initial.Ticket,
            transfer,
            Agent,
            AppRoles.Agent,
            Manager,
            expectedCount: 1);

        Assert.Equal(
            _fixture.UserId(Agent),
            transfer.FromUserId);

        Assert.Equal("Test agent", transfer.FromUserName);

        Assert.NotEqual(initial.Id, transfer.Id);

        Assert.Equal(
            transfer.Ticket,
            await ReadTicketAsync(customer, original.Id));

        // Assert: initial assignment and transfer both remain stored.
        var history = await ReadHistoryIdsAsync(original.Id);

        Assert.Equal(
            new[] { initial.Id, transfer.Id },
            history.HandoverIds);

        // Creation + initial assignment + ownership transfer.
        Assert.Equal(3, history.AuditIds.Length);
    }

    [Theory]
    [InlineData(Customer)]
    [InlineData(OtherCustomer)]
    [InlineData(Agent)]
    public async Task Handover_rejects_unauthorized_caller(
    string callerKey)
    {
        using var owner = await _fixture.LoginAsync(Customer);
        using var caller = await _fixture.LoginAsync(callerKey);

        var ticket = await CreateTicketAsync(owner);

        var request = new HandoverTicketRequestDto(
            ToUserId: _fixture.UserId(Manager),
            Reason: "Ownership change",
            RowVersion: ticket.RowVersion);

        var expectedDetail = callerKey == Agent
            ? "Only a manager, admin, or the currently assigned agent can hand over this ticket."
            : null;

        await AssertHandoverRejectedAsync(
            caller,
            owner,
            ticket,
            request,
            HttpStatusCode.Forbidden,
            expectedDetail);
    }

    [Theory]
    [InlineData(Customer)]
    [InlineData("missing-user")]
    public async Task Handover_rejects_ineligible_or_missing_recipient(
    string recipientKey)
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var manager = await _fixture.LoginAsync(Manager);

        var ticket = await CreateTicketAsync(customer);

        var recipientId = recipientKey == Customer
            ? _fixture.UserId(Customer)
            : recipientKey;

        var request = new HandoverTicketRequestDto(
            ToUserId: recipientId,
            Reason: "Ownership change",
            RowVersion: ticket.RowVersion);

        await AssertHandoverRejectedAsync(
            manager,
            customer,
            ticket,
            request,
            HttpStatusCode.BadRequest,
            expectedDetail:
                "The selected recipient is invalid or ineligible.");
    }

    [Theory]
    [InlineData("toUserId", null, "toUserId")]
    [InlineData("toUserId", " agent ", "toUserId")]
    [InlineData("reason", null, "reason")]
    [InlineData("reason", "   ", "reason")]
    [InlineData("rowVersion", null, "rowVersion")]
    [InlineData("rowVersion", "AAAAAAAAAAB=", "rowVersion")]
    [InlineData("performedByUserId", "forged-actor", null)]
    public async Task Handover_rejects_invalid_http_payload(
    string property,
    string? value,
    string? expectedValidationField)
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var manager = await _fixture.LoginAsync(Manager);

        var ticket = await CreateTicketAsync(customer);

        var payload = new Dictionary<string, object?>
        {
            ["toUserId"] = _fixture.UserId(Agent),
            ["reason"] = "Initial assignment",
            ["rowVersion"] = ticket.RowVersion
        };

        payload[property] = value;

        await AssertHandoverRejectedAsync(
            manager,
            customer,
            ticket,
            payload,
            HttpStatusCode.BadRequest,
            validationField: expectedValidationField);
    }

    [Fact]
    public async Task Timeline_exposes_public_history_without_leaking_internal_data()
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var otherCustomer = await _fixture.LoginAsync(OtherCustomer);
        using var agent = await _fixture.LoginAsync(Agent);
        using var manager = await _fixture.LoginAsync(Manager);
        using var admin = await _fixture.LoginAsync(Admin);

        const string assignmentReason =
            "Internal network allocation";

        const string transferReason =
            "Internal specialist escalation";

        const string privateNote =
            "Restricted investigation note";

        const string privateOldValue =
            "Private previous classification";

        const string privateNewValue =
            "Private updated classification";

        var original = await CreateTicketAsync(customer);

        var initial = await HandoverTicketAsync(
            manager,
            original,
            _fixture.UserId(Agent),
            assignmentReason);

        var working = await UpdateTicketAsync(
            agent,
            initial.Ticket,
            new
            {
                priorityId = 4,
                status = "InProgress"
            });

        var transfer = await HandoverTicketAsync(
            agent,
            working,
            _fixture.UserId(Manager),
            transferReason);

        var current = transfer.Ticket;

        // Establish a private audit event.
        var privateId = await InsertTimelineAuditAsync(
            new TicketAuditEvent
            {
                TicketId = current.Id,
                EventType = TicketAuditEventType.MetadataChanged,
                ActorUserId = _fixture.UserId(Manager),
                ActorRole = AppRoles.Manager,
                FieldName = "InternalClassification",
                OldValue = privateOldValue,
                NewValue = privateNewValue,
                Note = privateNote,
                IsPublic = false,
                OccurredAt = transfer.OccurredAt
            });

        // Establish an unrelated ticket with its own audit history.
        var unrelated = await CreateTicketAsync(otherCustomer);

        var historyBefore = await ReadHistoryIdsAsync(current.Id);

        var auditBefore = await ReadAuditSnapshotAsync(current.Id);

        // Verify the arranged history before testing visibility.
        Assert.Equal(6, auditBefore.Length);
        Assert.Equal(2, historyBefore.HandoverIds.Length);

        var creation = Assert.Single(
            auditBefore,
            e => e.EventType == TicketAuditEventType.TicketCreated);

        Assert.Equal("Test customer", creation.ActorName);
        Assert.Equal(AppRoles.Customer, creation.ActorRole);
        Assert.Equal("New", creation.NewValue);
        Assert.True(creation.IsPublic);

        var priority = Assert.Single(
            auditBefore,
            e => e.FieldName == "Priority");

        Assert.Equal(
            TicketAuditEventType.MetadataChanged,
            priority.EventType);

        Assert.Equal(original.PriorityName, priority.OldValue);
        Assert.Equal(working.PriorityName, priority.NewValue);

        var status = Assert.Single(
            auditBefore,
            e => e.EventType == TicketAuditEventType.StatusChanged);

        Assert.Equal("New", status.OldValue);
        Assert.Equal("InProgress", status.NewValue);
        Assert.Equal("Test agent", status.ActorName);
        Assert.Equal(AppRoles.Agent, status.ActorRole);

        AssertAssignmentTimelineEvent(
            auditBefore, initial, AppRoles.Manager);

        AssertAssignmentTimelineEvent(
            auditBefore, transfer, AppRoles.Agent);

        // Act: retrieve the customer's timeline.
        var (customerEvents, customerBody) =
            await ReadTimelineAsync(customer, current.Id);

        // Assert: customer receives exactly the public history.
        var expectedCustomerEvents = auditBefore
            .Where(e => e.IsPublic)
            .Select(e =>
                e.EventType == TicketAuditEventType.AssignmentChanged
                    ? e with { Note = null }
                    : e)
            .ToArray();

        Assert.Equal(5, customerEvents.Length);
        Assert.Equal(expectedCustomerEvents, customerEvents);

        Assert.All(customerEvents, e =>
        {
            Assert.True(e.IsPublic);
            Assert.Equal(current.Id, e.TicketId);
        });

        Assert.DoesNotContain(
            customerEvents, e => e.Id == privateId);

        Assert.DoesNotContain(
            customerEvents, e => e.TicketId == unrelated.Id);

        // Verify privacy in the actual transmitted JSON.
        Assert.DoesNotContain(assignmentReason, customerBody);
        Assert.DoesNotContain(transferReason, customerBody);
        Assert.DoesNotContain(privateNote, customerBody);
        Assert.DoesNotContain(privateOldValue, customerBody);
        Assert.DoesNotContain(privateNewValue, customerBody);
        Assert.DoesNotContain("InternalClassification", customerBody);

        // Act and assert: every staff role sees full history.
        foreach (var staff in new[] { agent, manager, admin })
        {
            var (staffEvents, _) = await ReadTimelineAsync(
                staff, current.Id);

            Assert.Equal(auditBefore, staffEvents);

            var privateEvent = Assert.Single(
                staffEvents, e => e.Id == privateId);

            Assert.False(privateEvent.IsPublic);
            Assert.Equal(privateNote, privateEvent.Note);
            Assert.Equal(privateOldValue, privateEvent.OldValue);
            Assert.Equal(privateNewValue, privateEvent.NewValue);
        }

        // Assert: timeline reads did not mutate the ticket.
        Assert.Equal(
            current,
            await ReadTicketAsync(customer, current.Id));

        var historyAfter = await ReadHistoryIdsAsync(current.Id);

        Assert.Equal(
            historyBefore.HandoverIds,
            historyAfter.HandoverIds);

        Assert.Equal(
            historyBefore.AuditIds,
            historyAfter.AuditIds);

        var auditAfter = await ReadAuditSnapshotAsync(current.Id);

        Assert.Equal(auditBefore, auditAfter);
    }

    [Fact]
    public async Task Timeline_orders_by_utc_instant_then_event_id()
    {
        using var agent = await _fixture.LoginAsync(Agent);

        var ticketId = await SeedLegacyTicketAsync();

        var referenceTime = new DateTimeOffset(
            2026, 12, 10, 10, 0, 0, TimeSpan.Zero);

        Task<long> AddEventAsync(
            DateTimeOffset occurredAt,
            string marker)
        {
            return InsertTimelineAuditAsync(
                new TicketAuditEvent
                {
                    TicketId = ticketId,
                    EventType = TicketAuditEventType.MetadataChanged,
                    FieldName = "Title",
                    NewValue = marker,
                    IsPublic = true,
                    OccurredAt = occurredAt
                });
        }

        // Deliberately insert events out of chronological order.
        var latest = await AddEventAsync(
            referenceTime.AddMinutes(10),
            "Latest event");

        var firstAtSameTime = await AddEventAsync(
            referenceTime,
            "First tied event");

        var secondAtSameTime = await AddEventAsync(
            referenceTime.ToOffset(TimeSpan.FromMinutes(330)),
            "Second tied event");

        var earliest = await AddEventAsync(
            referenceTime.AddMinutes(-10),
            "Earliest event");

        // Verify the intended identity ordering.
        Assert.True(firstAtSameTime < secondAtSameTime);

        // Act
        var (events, _) = await ReadTimelineAsync(
            agent, ticketId);

        // Assert
        Assert.Equal(
            new[]
            {
            earliest,
            firstAtSameTime,
            secondAtSameTime,
            latest
            },
            events.Select(e => e.Id).ToArray());

        Assert.Equal(
            referenceTime.AddMinutes(-10),
            events[0].OccurredAt);

        Assert.Equal(
            referenceTime,
            events[1].OccurredAt);

        Assert.Equal(
            events[1].OccurredAt,
            events[2].OccurredAt);

        Assert.Equal(
            TimeSpan.FromMinutes(330),
            events[2].OccurredAt.Offset);

        Assert.Equal(
            referenceTime.AddMinutes(10),
            events[3].OccurredAt);

        // System-generated events have no authenticated actor.
        Assert.All(events, e =>
        {
            Assert.Null(e.ActorName);
            Assert.Null(e.ActorRole);
        });

        // Repeated retrieval must preserve the same ordering.
        var (repeated, _) = await ReadTimelineAsync(
            agent, ticketId);

        Assert.Equal(events, repeated);
    }

    [Fact]
    public async Task Timeline_hides_another_customers_ticket()
    {
        using var owner = await _fixture.LoginAsync(Customer);
        using var other = await _fixture.LoginAsync(OtherCustomer);

        var ticket = await CreateTicketAsync(owner);

        // Establish that the requested timeline genuinely exists.
        var (ownerEvents, _) = await ReadTimelineAsync(
            owner, ticket.Id);

        var creation = Assert.Single(ownerEvents);

        Assert.Equal(
            TicketAuditEventType.TicketCreated,
            creation.EventType);

        // Another customer must not receive that timeline.
        await AssertTimelineNotFoundAsync(
            other, ticket.Id);

        // Both inaccessible and nonexistent tickets use
        // the same external error contract.
        await AssertTimelineNotFoundAsync(
            other, int.MaxValue);

        Assert.Equal(
            ticket,
            await ReadTicketAsync(owner, ticket.Id));

        var (after, _) = await ReadTimelineAsync(
            owner, ticket.Id);

        Assert.Equal(ownerEvents, after);
    }

    [Theory]
    [InlineData(Agent)]
    [InlineData(Manager)]
    [InlineData(Admin)]
    public async Task Timeline_missing_ticket_returns_not_found(
    string callerKey)
    {
        using var caller = await _fixture.LoginAsync(callerKey);

        await AssertTimelineNotFoundAsync(
            caller, int.MaxValue);
    }

    [Theory]
    [InlineData(Customer, false, 0)]
    [InlineData(Agent, false, 0)]
    [InlineData(Customer, true, 0)]
    [InlineData(Agent, true, 1)]
    public async Task Timeline_handles_empty_and_private_only_history(
    string callerKey,
    bool hasPrivateHistory,
    int expectedCount)
    {
        using var owner = await _fixture.LoginAsync(Customer);
        using var caller = await _fixture.LoginAsync(callerKey);

        var ticketId = await SeedLegacyTicketAsync();

        const string privateMarker =
            "Restricted legacy investigation";

        if (hasPrivateHistory)
        {
            await InsertTimelineAuditAsync(
                new TicketAuditEvent
                {
                    TicketId = ticketId,
                    EventType = TicketAuditEventType.MetadataChanged,
                    ActorUserId = _fixture.UserId(Agent),
                    ActorRole = AppRoles.Agent,
                    FieldName = "InternalClassification",
                    NewValue = privateMarker,
                    Note = privateMarker,
                    IsPublic = false,
                    OccurredAt = DateTimeOffset.UtcNow
                });
        }

        var before = await ReadTicketAsync(owner, ticketId);

        var auditBefore = await ReadAuditSnapshotAsync(ticketId);

        // Act
        var (events, body) = await ReadTimelineAsync(
            caller, ticketId);

        // Assert
        Assert.Equal(expectedCount, events.Length);

        if (expectedCount == 0)
        {
            Assert.Empty(events);
            Assert.Equal("[]", body.Trim());
            Assert.DoesNotContain(privateMarker, body);
        }
        else
        {
            var auditEvent = Assert.Single(events);

            Assert.False(auditEvent.IsPublic);
            Assert.Equal(privateMarker, auditEvent.Note);
            Assert.Equal(privateMarker, auditEvent.NewValue);

            Assert.Equal(auditBefore, events);
        }

        Assert.Equal(
            before,
            await ReadTicketAsync(owner, ticketId));

        Assert.Equal(
            auditBefore,
            await ReadAuditSnapshotAsync(ticketId));
    }

    private static async Task AssertTimelineNotFoundAsync(
    HttpClient client,
    int ticketId)
    {
        using var response = await client.GetAsync(
            $"{Tickets}/{ticketId}/timeline");

        using var problem = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.NotFound);

        var root = problem.RootElement;

        Assert.Equal(
            "Ticket not found.",
            root.GetProperty("detail").GetString());
    }

    [Theory]
    // Winning command, losing command
    [InlineData(true, true)]   // Handover vs handover
    [InlineData(false, true)]  // PATCH vs handover
    [InlineData(true, false)]  // Handover vs PATCH
    public async Task Competing_ticket_commands_preserve_only_winning_changes(
    bool winningCommandIsHandover,
    bool losingCommandIsHandover)
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var manager = await _fixture.LoginAsync(Manager);
        using var agent = await _fixture.LoginAsync(Agent);

        var original = await CreateTicketAsync(customer);

        // Start with a genuinely assigned ticket and existing history.
        var initial = await HandoverTicketAsync(
            manager,
            original,
            _fixture.UserId(Agent));

        var before = initial.Ticket;

        Assert.Equal(TicketStatus.New, before.Status);
        Assert.Equal(_fixture.UserId(Agent), before.AssignedToId);
        Assert.Equal(0, before.HandoverCount);

        var auditBefore = await ReadAuditSnapshotAsync(before.Id);

        var historyBefore = await ReadHistoryIdsAsync(before.Id);

        Assert.Equal(2, auditBefore.Length);
        Assert.Single(historyBefore.HandoverIds);

        TicketDetailDto? winningTicket = null;
        TicketHandoverDto? winningHandover = null;

        // Execute the winning command after the losing command
        // has already passed authorization and validation.
        var interceptor = new BeforeFirstSaveInterceptor(async _ =>
        {
            if (winningCommandIsHandover)
            {
                winningHandover = await HandoverTicketAsync(
                    manager,
                    before,
                    _fixture.UserId(Admin));

                winningTicket = winningHandover.Ticket;
            }
            else
            {
                winningTicket = await UpdateTicketAsync(
                    agent,
                    before,
                    new { status = "InProgress" });
            }
        });

        await using var loserDb =
            _fixture.CreateDbContext(interceptor);

        var losingCaller = new TicketCaller(
            _fixture.UserId(Agent),
            AppRoles.Agent);

        // Act: start the losing command.
        if (losingCommandIsHandover)
        {
            var service = new TicketHandoverService(
                loserDb,
                TimeProvider.System,
                new TicketAuditRecorder(loserDb));

            var request = new HandoverTicketRequestDto(
                ToUserId: _fixture.UserId(Manager),
                Reason: "Rejected competing transfer",
                RowVersion: before.RowVersion);

            var result = await service.HandoverAsync(
                before.Id,
                request,
                losingCaller,
                CancellationToken.None);

            AssertPersistenceConflict(result);
        }
        else
        {
            var service = new TicketService(
                loserDb,
                new SqlServerTicketNumberGenerator(loserDb),
                TimeProvider.System,
                new TicketAuditRecorder(loserDb));

            var request = new UpdateTicketRequestDto(
                PriorityId: 4,
                Status: TicketStatus.InProgress,
                RowVersion: before.RowVersion);

            var result = await service.UpdateAsync(
                before.Id,
                request,
                losingCaller,
                CancellationToken.None);

            AssertPersistenceConflict(result);
        }

        // Assert: the competing write actually occurred.
        Assert.True(interceptor.Executed);

        var winner = Assert.IsType<TicketDetailDto>(
            winningTicket);

        Assert.NotEqual(
            before.RowVersion,
            winner.RowVersion);

        // Assert: failed command leaves no pending mutations.
        await AssertFailedCommandCleanedUpAsync(loserDb);

        // Assert: database state matches the winning response.
        var persisted = await ReadTicketAsync(
            customer, before.Id);

        Assert.Equal(winner, persisted);

        var historyAfter = await ReadHistoryIdsAsync(before.Id);

        var auditAfter = await ReadAuditSnapshotAsync(before.Id);

        // Preserve both existing audit records.
        Assert.Equal(
            auditBefore.OrderBy(e => e.Id).ToArray(),
            auditAfter
                .Where(e => historyBefore.AuditIds.Contains(e.Id))
                .OrderBy(e => e.Id)
                .ToArray());

        // Exactly one new audit event must exist.
        Assert.Equal(3, auditAfter.Length);

        var winningAudit = Assert.Single(
            auditAfter,
            e => !historyBefore.AuditIds.Contains(e.Id));

        Assert.Equal(
            winningCommandIsHandover ? "Test manager" : "Test agent",
            winningAudit.ActorName);
        Assert.Equal(
            winningCommandIsHandover ? AppRoles.Manager : AppRoles.Agent,
            winningAudit.ActorRole);

        Assert.DoesNotContain(
            auditAfter,
            e => e.Note == "Rejected competing transfer");

        if (winningCommandIsHandover)
        {
            var transfer = Assert.IsType<TicketHandoverDto>(
                winningHandover);

            // Reuse our existing persisted-handover assertions.
            await AssertPersistedHandoverAsync(
                before,
                transfer,
                Manager,
                AppRoles.Manager,
                Admin,
                expectedCount: 1);

            Assert.Equal(
                new[] { initial.Id, transfer.Id },
                historyAfter.HandoverIds);

            Assert.Equal(
                TicketAuditEventType.AssignmentChanged,
                winningAudit.EventType);

            Assert.Equal("Test agent", winningAudit.OldValue);
            Assert.Equal("Test admin", winningAudit.NewValue);
        }
        else
        {
            // Only the winning status transition may persist.
            var expected = before with
            {
                Status = TicketStatus.InProgress,
                UpdatedAt = winner.UpdatedAt,
                RowVersion = winner.RowVersion
            };

            Assert.Equal(expected, persisted);

            Assert.Equal(
                historyBefore.HandoverIds,
                historyAfter.HandoverIds);

            Assert.Equal(
                TicketAuditEventType.StatusChanged,
                winningAudit.EventType);

            Assert.Equal("Status", winningAudit.FieldName);
            Assert.Equal("New", winningAudit.OldValue);
            Assert.Equal("InProgress", winningAudit.NewValue);
        }

        Assert.Equal(
            persisted.UpdatedAt,
            winningAudit.OccurredAt);

        Assert.True(winningAudit.IsPublic);

        Assert.DoesNotContain(
            auditAfter,
            e => e.EventType == TicketAuditEventType.MetadataChanged);
    }

    [Theory]
    [InlineData(true)]   // Handover
    [InlineData(false)]  // PATCH
    public async Task Failed_audit_insert_rolls_back_entire_ticket_command(
    bool isHandover)
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);
        using var manager = await _fixture.LoginAsync(Manager);

        var original = await CreateTicketAsync(customer);

        var initial = await HandoverTicketAsync(
            manager,
            original,
            _fixture.UserId(Agent));

        var before = initial.Ticket;

        var historyBefore = await ReadHistoryIdsAsync(before.Id);

        var auditBefore = await ReadAuditSnapshotAsync(before.Id);

        Assert.Equal(0, before.HandoverCount);
        Assert.Single(historyBefore.HandoverIds);
        Assert.Equal(2, auditBefore.Length);

        await using var context = _fixture.CreateDbContext();

        var failingRecorder =
            new InvalidActorAuditRecorder(context);

        var caller = new TicketCaller(
            _fixture.UserId(Agent),
            AppRoles.Agent);

        var saveAttempts = 0;

        context.SavingChanges += (_, _) => saveAttempts++;

        Func<Task> command;

        if (isHandover)
        {
            var service = new TicketHandoverService(
                context,
                TimeProvider.System,
                failingRecorder);

            var request = new HandoverTicketRequestDto(
                ToUserId: _fixture.UserId(Manager),
                Reason: "Transfer requiring atomic persistence",
                RowVersion: before.RowVersion);

            command = () => service.HandoverAsync(
                before.Id,
                request,
                caller,
                CancellationToken.None);
        }
        else
        {
            var service = new TicketService(
                context,
                new SqlServerTicketNumberGenerator(context),
                TimeProvider.System,
                failingRecorder);

            var request = new UpdateTicketRequestDto(
                PriorityId: 4,
                Status: TicketStatus.InProgress,
                RowVersion: before.RowVersion);

            command = () => service.UpdateAsync(
                before.Id,
                request,
                caller,
                CancellationToken.None);
        }

        // Act: SQL Server rejects the audit insertion.
        var exception =
            await Assert.ThrowsAsync<DbUpdateException>(command);

        // Assert: this is a real SQL Server constraint failure.
        var sqlException = Assert.IsType<SqlException>(
            exception.InnerException);

        Assert.Contains(
            sqlException.Errors.Cast<SqlError>(),
            error => error.Number == 547);

        Assert.Equal(1, saveAttempts);

        // Verify that rejected entities cannot be saved later.
        await AssertFailedCommandCleanedUpAsync(context);

        // Verify the complete persisted ticket representation.
        var after = await ReadTicketAsync(
            customer, before.Id);

        Assert.Equal(before, after);

        // Verify no history records were added or removed.
        var historyAfter = await ReadHistoryIdsAsync(before.Id);

        Assert.Equal(
            historyBefore.HandoverIds,
            historyAfter.HandoverIds);

        Assert.Equal(
            historyBefore.AuditIds,
            historyAfter.AuditIds);

        // Verify existing audit contents remain intact.
        var auditAfter = await ReadAuditSnapshotAsync(before.Id);

        Assert.Equal(auditBefore, auditAfter);

        // Independently verify the original handover still exists.
        await using var verification =
            _fixture.CreateDbContext();

        var storedHandover = await verification.TicketHandovers
            .AsNoTracking()
            .SingleAsync(h => h.Id == initial.Id);

        Assert.Equal(before.Id, storedHandover.TicketId);
        Assert.Null(storedHandover.FromUserId);

        Assert.Equal(
            initial.ToUserId,
            storedHandover.ToUserId);

        Assert.Equal(
            initial.PerformedByUserId,
            storedHandover.PerformedByUserId);

        Assert.Equal(initial.Reason, storedHandover.Reason);

        Assert.Equal(
            initial.OccurredAt,
            storedHandover.OccurredAt);
    }


    [Theory]
    [InlineData(Customer, null)]
    [InlineData(Agent, ClosureType.CustomerVerified)]
    [InlineData(Manager, ClosureType.ClosedWithoutVerification)]
    [InlineData(Admin, ClosureType.CustomerVerified)]
    public async Task Patch_closed_ticket_rejects_edits_and_preserves_history(
    string callerKey,
    ClosureType? closureType)
    {
        // Arrange
        using var owner = await _fixture.LoginAsync(Customer);
        using var caller = await _fixture.LoginAsync(callerKey);

        var before = await CreateClosedTicketFixtureAsync(
            owner, closureType);

        var historyBefore = await ReadHistoryIdsAsync(before.Id);

        var auditBefore = await ReadAuditSnapshotAsync(before.Id);

        Assert.Single(historyBefore.HandoverIds);
        Assert.Equal(2, auditBefore.Length);

        object[] payloads =
        {
        new { priorityId = 4 },

        new
        {
            title = "Rejected closed-ticket title",
            description = "Rejected closed-ticket description"
        },

        new
        {
            priorityId = 4,
            status = "InProgress"
        },

        new { priorityId = before.PriorityId },

        new { status = "Closed" }
    };

        // Act and assert
        foreach (var payload in payloads)
        {
            using var response = await caller.PatchAsJsonAsync(
                $"{Tickets}/{before.Id}",
                WithRowVersion(payload, before.RowVersion));

            using var problem = await ReadProblemResponseAsync(
                response,
                HttpStatusCode.Conflict);

            Assert.Equal(
                "Closed tickets cannot be modified.",
                problem.RootElement
                    .GetProperty("detail")
                    .GetString());

            Assert.Equal(
                before,
                await ReadTicketAsync(owner, before.Id));
        }

        // Verify that historical records remain unchanged.
        var historyAfter = await ReadHistoryIdsAsync(before.Id);

        Assert.Equal(
            historyBefore.HandoverIds,
            historyAfter.HandoverIds);

        Assert.Equal(
            historyBefore.AuditIds,
            historyAfter.AuditIds);

        Assert.Equal(
            auditBefore,
            await ReadAuditSnapshotAsync(before.Id));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Update_advances_native_row_version_when_clock_is_frozen(
    bool startWork)
    {
        // Arrange
        using var customer = await _fixture.LoginAsync(Customer);

        var before = await AssignTicketForWorkAsync(
            await CreateTicketAsync(customer), Agent);

        await using var context = _fixture.CreateDbContext();

        var service = new TicketService(
            context,
            new SqlServerTicketNumberGenerator(context),
            new FrozenTicketTimeProvider(before.UpdatedAt),
            new TicketAuditRecorder(context));

        var caller = new TicketCaller(
            _fixture.UserId(Agent),
            AppRoles.Agent);

        var request = startWork
            ? new UpdateTicketRequestDto(
                Status: TicketStatus.InProgress,
                RowVersion: before.RowVersion)
            : new UpdateTicketRequestDto(
                PriorityId: 4,
                RowVersion: before.RowVersion);

        var saveCalls = 0;

        context.SavingChanges += (_, _) => saveCalls++;

        // Act
        var result = await service.UpdateAsync(
            before.Id,
            request,
            caller,
            CancellationToken.None);

        // Assert: a real mutation occurred.
        Assert.Equal(
            TicketResultStatus.Success,
            result.Status);

        var updated = Assert.IsType<TicketDetailDto>(
            result.Value);

        Assert.Equal(1, saveCalls);

        // The business timestamp must remain unchanged.
        Assert.Equal(
            before.UpdatedAt,
            updated.UpdatedAt);

        // Native SQL Server RowVersion must still advance.
        Assert.NotEqual(
            before.RowVersion,
            updated.RowVersion);

        Assert.Equal(
            8,
            Convert.FromBase64String(updated.RowVersion).Length);

        await using var verification =
            _fixture.CreateDbContext();

        TicketDetailDto expected;

        if (startWork)
        {
            expected = before with
            {
                Status = TicketStatus.InProgress,
                RowVersion = updated.RowVersion
            };
        }
        else
        {
            var priorityName = await verification.Priorities
                .Where(p => p.Id == 4)
                .Select(p => p.Name)
                .SingleAsync();

            expected = before with
            {
                PriorityId = 4,
                PriorityName = priorityName,
                RowVersion = updated.RowVersion
            };
        }

        Assert.Equal(expected, updated);

        Assert.Equal(
            expected,
            await ReadTicketAsync(customer, before.Id));

        var stored = await verification.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == before.Id);

        Assert.Equal(
            updated.RowVersion,
            Convert.ToBase64String(stored.RowVersion));

        Assert.Equal(before.UpdatedAt, stored.UpdatedAt);

        // Verify the corresponding audit history.
        var auditEvents = await ReadAuditSnapshotAsync(before.Id);

        Assert.Equal(3, auditEvents.Length);

        var auditEvent = Assert.Single(
            auditEvents,
            e => e.EventType is TicketAuditEventType.StatusChanged
                or TicketAuditEventType.MetadataChanged);

        var expectedEventType = startWork
            ? TicketAuditEventType.StatusChanged
            : TicketAuditEventType.MetadataChanged;

        Assert.Equal(expectedEventType, auditEvent.EventType);

        Assert.Equal(
            startWork ? "Status" : "Priority",
            auditEvent.FieldName);

        Assert.Equal(
            startWork ? "New" : before.PriorityName,
            auditEvent.OldValue);

        Assert.Equal(
            startWork ? "InProgress" : expected.PriorityName,
            auditEvent.NewValue);

        Assert.Equal(before.UpdatedAt, auditEvent.OccurredAt);
        Assert.Equal("Test agent", auditEvent.ActorName);
        Assert.Equal(AppRoles.Agent, auditEvent.ActorRole);
        Assert.True(auditEvent.IsPublic);

        Assert.False(context.ChangeTracker.HasChanges());
    }

    private static object ValidCreate() => new
    {
        title = $"Integration ticket {Guid.NewGuid():N}",
        description = "Isolated integration test",
        categoryId = 2,
        priorityId = 3
    };

    private static async Task<TicketDetailDto> CreateTicketAsync(HttpClient client)
    {
        using var response = await client.PostAsJsonAsync(Tickets, ValidCreate());
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var ticket = await ReadDetailAsync(response);
        Assert.Equal(8, Convert.FromBase64String(ticket.RowVersion).Length);
        Assert.NotNull(response.Headers.Location);
        Assert.EndsWith($"{Tickets}/{ticket.Id}", response.Headers.Location!.ToString());
        return ticket;
    }

    private static async Task<TicketListItemDto[]> ReadListAsync(HttpClient client)
        => await client.GetFromJsonAsync<TicketListItemDto[]>(Tickets, TicketJsonOptions)
            ?? throw new InvalidOperationException("Missing ticket list.");

    private static async Task<TicketDetailDto> ReadTicketAsync(HttpClient client, int id)
    {
        using var response = await client.GetAsync($"{Tickets}/{id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await ReadDetailAsync(response);
    }

    private static async Task<(TicketAuditEventDto[] Events, string Body)>
    ReadTimelineAsync(HttpClient client, int ticketId)
    {
        using var response = await client.GetAsync(
            $"{Tickets}/{ticketId}/timeline");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        Assert.Equal(
            "application/json",
            response.Content.Headers.ContentType?.MediaType);

        Assert.True(
            response.Headers.CacheControl?.NoStore is true);

        var body = await response.Content.ReadAsStringAsync();

        var events = JsonSerializer.Deserialize<TicketAuditEventDto[]>(
            body, TicketJsonOptions)
            ?? throw new InvalidOperationException(
                "Missing timeline response.");

        using var document = JsonDocument.Parse(body);

        Assert.Equal(
            JsonValueKind.Array,
            document.RootElement.ValueKind);

        var index = 0;

        foreach (var item in document.RootElement.EnumerateArray())
        {
            var eventType = item.GetProperty("eventType");

            Assert.Equal(JsonValueKind.String, eventType.ValueKind);

            Assert.Equal(
                events[index].EventType.ToString(),
                eventType.GetString());

            Assert.False(
                item.TryGetProperty("actorUserId", out _));

            index++;
        }

        return (events, body);
    }

    private async Task<TicketAuditEventDto[]> ReadAuditSnapshotAsync(
    int ticketId)
    {
        await using var db = _fixture.CreateDbContext();

        var records = await db.TicketAuditEvents
            .AsNoTracking()
            .Include(e => e.Actor)
            .Where(e => e.TicketId == ticketId)
            .ToListAsync();

        return records
            .OrderBy(e => e.OccurredAt)
            .ThenBy(e => e.Id)
            .Select(e => new TicketAuditEventDto(
                e.Id,
                e.TicketId,
                e.EventType,
                e.Actor?.FullName,
                e.ActorRole,
                e.FieldName,
                e.OldValue,
                e.NewValue,
                e.Note,
                e.IsPublic,
                e.OccurredAt))
            .ToArray();
    }

    private async Task<int> SeedLegacyTicketAsync()
    {
        await using var db = _fixture.CreateDbContext();

        var generator = new SqlServerTicketNumberGenerator(db);

        var ticketNumber = await generator.GenerateAsync(
            CancellationToken.None);

        var now = DateTimeOffset.UtcNow;

        var ticket = new Ticket
        {
            TicketNumber = ticketNumber,
            Title = "Legacy timeline test ticket",
            Description = "Controlled integration test fixture.",
            CategoryId = 2,
            PriorityId = 3,
            Status = TicketStatus.New,
            CreatedById = _fixture.UserId(Customer),
            CreatedAt = now,
            UpdatedAt = now
        };

        db.Tickets.Add(ticket);

        await db.SaveChangesAsync();

        return ticket.Id;
    }

    private async Task<TicketDetailDto> CreateClosedTicketFixtureAsync(
    HttpClient owner,
    ClosureType? closureType)
    {
        using var manager = await _fixture.LoginAsync(Manager);

        var original = await CreateTicketAsync(owner);

        // Create legitimate ownership and audit history first.
        var initial = await HandoverTicketAsync(
            manager,
            original,
            _fixture.UserId(Agent));

        // Establish a controlled closed-ticket state.
        await using (var setup = _fixture.CreateDbContext())
        {
            var ticket = await setup.Tickets
                .SingleAsync(t => t.Id == original.Id);

            ticket.Status = TicketStatus.Closed;
            ticket.ClosureType = closureType;

            await setup.SaveChangesAsync();
        }

        var closed = await ReadTicketAsync(
            owner, original.Id);

        Assert.Equal(TicketStatus.Closed, closed.Status);
        Assert.Equal(closureType, closed.ClosureType);

        Assert.Equal(
            initial.Ticket.AssignedToId,
            closed.AssignedToId);

        Assert.Equal(0, closed.HandoverCount);

        Assert.NotEqual(
            initial.Ticket.RowVersion,
            closed.RowVersion);

        return closed;
    }

    private async Task<long> InsertTimelineAuditAsync(
    TicketAuditEvent auditEvent)
    {
        await using var db = _fixture.CreateDbContext();

        db.TicketAuditEvents.Add(auditEvent);

        await db.SaveChangesAsync();

        return auditEvent.Id;
    }

    private static async Task<TicketDetailDto> UpdateTicketAsync(
        HttpClient client, TicketDetailDto before, object payload)
    {
        using var response = await client.PatchAsJsonAsync(
            $"{Tickets}/{before.Id}", WithRowVersion(payload, before.RowVersion));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var updated = await ReadDetailAsync(response);
        Assert.Equal(8, Convert.FromBase64String(updated.RowVersion).Length);
        Assert.NotEqual(before.RowVersion, updated.RowVersion);
        return updated;
    }

    private async Task<TicketDetailDto> AssignTicketForWorkAsync(
        TicketDetailDto ticket, string assigneeKey)
    {
        using var manager = await _fixture.LoginAsync(Manager);
        var assignment = await HandoverTicketAsync(
            manager, ticket, _fixture.UserId(assigneeKey),
            "Initial assignment for workflow test");
        return assignment.Ticket;
    }

    private async Task<TicketHandoverDto> HandoverTicketAsync(
    HttpClient client,
    TicketDetailDto before,
    string recipientId,
    string reason = "  End of shift  ")
    {
        var request = new HandoverTicketRequestDto(
            ToUserId: recipientId,
            Reason: reason,
            RowVersion: before.RowVersion);

        using var response = await client.PostAsJsonAsync(
            $"{Tickets}/{before.Id}/handover",
            request,
            TicketJsonOptions);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var handover = await response.Content
            .ReadFromJsonAsync<TicketHandoverDto>(TicketJsonOptions)
            ?? throw new InvalidOperationException(
                "Missing handover response.");

        Assert.True(handover.Id > 0);

        Assert.Equal(
            8,
            Convert.FromBase64String(
                handover.Ticket.RowVersion).Length);

        Assert.NotEqual(
            before.RowVersion,
            handover.Ticket.RowVersion);

        return handover;
    }

    private async Task<(long[] HandoverIds, long[] AuditIds)>
    ReadHistoryIdsAsync(int ticketId)
    {
        await using var db = _fixture.CreateDbContext();

        var handoverIds = await db.TicketHandovers
            .AsNoTracking()
            .Where(h => h.TicketId == ticketId)
            .OrderBy(h => h.Id)
            .Select(h => h.Id)
            .ToArrayAsync();

        var auditIds = await db.TicketAuditEvents
            .AsNoTracking()
            .Where(e => e.TicketId == ticketId)
            .OrderBy(e => e.Id)
            .Select(e => e.Id)
            .ToArrayAsync();

        return (handoverIds, auditIds);
    }

    private static void AssertAssignmentTimelineEvent(
    IReadOnlyList<TicketAuditEventDto> events,
    TicketHandoverDto handover,
    string actorRole)
    {
        var auditEvent = Assert.Single(
            events,
            e => e.EventType == TicketAuditEventType.AssignmentChanged
                && e.NewValue == handover.ToUserName);

        Assert.Equal(
            handover.Ticket.Id,
            auditEvent.TicketId);

        Assert.Equal(
            handover.PerformedByUserName,
            auditEvent.ActorName);

        Assert.Equal(actorRole, auditEvent.ActorRole);

        Assert.Equal("AssignedTo", auditEvent.FieldName);

        Assert.Equal(
            handover.FromUserName ?? "Unassigned",
            auditEvent.OldValue);

        Assert.Equal(
            handover.ToUserName,
            auditEvent.NewValue);

        Assert.Equal(handover.Reason, auditEvent.Note);

        Assert.Equal(
            handover.OccurredAt,
            auditEvent.OccurredAt);

        Assert.True(auditEvent.IsPublic);
    }

    private async Task AssertHandoverRejectedAsync(
    HttpClient caller,
    HttpClient observer,
    TicketDetailDto before,
    object payload,
    HttpStatusCode expectedStatus,
    string? expectedDetail = null,
    string? validationField = null)
    {
        var historyBefore = await ReadHistoryIdsAsync(before.Id);

        using var response = await caller.PostAsJsonAsync(
            $"{Tickets}/{before.Id}/handover",
            payload,
            TicketJsonOptions);

        Assert.Equal(expectedStatus, response.StatusCode);

        if (expectedStatus != HttpStatusCode.Forbidden
            || expectedDetail is not null)
        {
            using var problem = await ReadProblemResponseAsync(
                response, expectedStatus);

            var root = problem.RootElement;

            if (expectedDetail is not null)
            {
                Assert.Equal(
                    expectedDetail,
                    root.GetProperty("detail").GetString());
            }

            if (validationField is not null)
            {
                var errors = root.GetProperty("errors");

                Assert.True(
                    errors.TryGetProperty(
                        validationField, out var fieldErrors));

                Assert.True(fieldErrors.GetArrayLength() > 0);
            }
        }

        var persisted = await ReadTicketAsync(
            observer, before.Id);

        Assert.Equal(before, persisted);

        var historyAfter = await ReadHistoryIdsAsync(before.Id);

        Assert.Equal(
            historyBefore.HandoverIds,
            historyAfter.HandoverIds);

        Assert.Equal(
            historyBefore.AuditIds,
            historyAfter.AuditIds);
    }

    private async Task AssertPersistedHandoverAsync(
    TicketDetailDto before,
    TicketHandoverDto response,
    string callerKey,
    string callerRole,
    string recipientKey,
    int expectedCount)
    {
        var recipientId = _fixture.UserId(recipientKey);
        var recipientName = $"Test {recipientKey}";
        var callerId = _fixture.UserId(callerKey);

        // Verify the returned handover contract.
        Assert.Equal(before.AssignedToId, response.FromUserId);
        Assert.Equal(before.AssignedToName, response.FromUserName);

        Assert.Equal(recipientId, response.ToUserId);
        Assert.Equal(recipientName, response.ToUserName);

        Assert.Equal(callerId, response.PerformedByUserId);
        Assert.Equal(
            $"Test {callerKey}",
            response.PerformedByUserName);

        Assert.Equal("End of shift", response.Reason);

        // Verify that only permitted ticket fields changed.
        var expectedTicket = before with
        {
            AssignedToId = recipientId,
            AssignedToName = recipientName,
            HandoverCount = expectedCount,
            UpdatedAt = response.OccurredAt,
            RowVersion = response.Ticket.RowVersion
        };

        Assert.Equal(expectedTicket, response.Ticket);

        await using var db = _fixture.CreateDbContext();

        // Verify native SQL Server ticket state.
        var ticket = await db.Tickets
            .AsNoTracking()
            .SingleAsync(t => t.Id == before.Id);

        Assert.Equal(recipientId, ticket.AssignedToId);
        Assert.Equal(expectedCount, ticket.HandoverCount);
        Assert.Equal(response.OccurredAt, ticket.UpdatedAt);
        Assert.Equal(before.Status, ticket.Status);
        Assert.Equal(before.ClosureType, ticket.ClosureType);

        Assert.Equal(
            response.Ticket.RowVersion,
            Convert.ToBase64String(ticket.RowVersion));

        // Verify the persisted handover record.
        var history = await db.TicketHandovers
            .AsNoTracking()
            .SingleAsync(h => h.Id == response.Id);

        Assert.Equal(before.Id, history.TicketId);
        Assert.Equal(before.AssignedToId, history.FromUserId);
        Assert.Equal(recipientId, history.ToUserId);
        Assert.Equal(callerId, history.PerformedByUserId);
        Assert.Equal(response.Reason, history.Reason);
        Assert.Equal(response.OccurredAt, history.OccurredAt);

        // Verify the corresponding audit record.
        var auditEvents = await db.TicketAuditEvents
            .AsNoTracking()
            .Where(e =>
                e.TicketId == before.Id
                && e.EventType == TicketAuditEventType.AssignmentChanged)
            .ToListAsync();

        Assert.Equal(expectedCount + 1, auditEvents.Count);

        var audit = Assert.Single(
            auditEvents,
            e => e.NewValue == recipientName);

        Assert.Equal(callerId, audit.ActorUserId);
        Assert.Equal(callerRole, audit.ActorRole);
        Assert.Equal("AssignedTo", audit.FieldName);

        Assert.Equal(
            before.AssignedToName ?? "Unassigned",
            audit.OldValue);

        Assert.Equal(recipientName, audit.NewValue);
        Assert.Equal(response.Reason, audit.Note);
        Assert.Equal(response.OccurredAt, audit.OccurredAt);
        Assert.True(audit.IsPublic);

        Assert.Equal(
            expectedCount + 1,
            await db.TicketHandovers.CountAsync(
                h => h.TicketId == before.Id));

        Assert.Equal(
            expectedCount + 2,
            await db.TicketAuditEvents.CountAsync(
                e => e.TicketId == before.Id));
    }

    private static JsonObject WithRowVersion(object payload, string rowVersion)
    {
        var body = JsonSerializer.SerializeToNode(payload, TicketJsonOptions) as JsonObject
            ?? throw new InvalidOperationException("Update payload must be a JSON object.");
        body["rowVersion"] = rowVersion;
        return body;
    }

    private static async Task<TicketDetailDto> ReadDetailAsync(HttpResponseMessage response)
        => await response.Content.ReadFromJsonAsync<TicketDetailDto>(TicketJsonOptions)
            ?? throw new InvalidOperationException("Missing ticket detail.");

    private static async Task AssertRejectedUnchangedAsync(
     HttpClient client,
     TicketDetailDto before,
     object payload,
     HttpStatusCode expected,
     string? expectedProblemDetail = null)
    {
        using var response = await client.PatchAsJsonAsync(
            $"{Tickets}/{before.Id}",
            WithRowVersion(payload, before.RowVersion));

        Assert.Equal(expected, response.StatusCode);

        if (expected == HttpStatusCode.Forbidden)
        {

            Assert.NotNull(expectedProblemDetail);

            Assert.Equal(
                "application/problem+json",
                response.Content.Headers.ContentType?.MediaType);

            using var problem = JsonDocument.Parse(
                await response.Content.ReadAsStringAsync());

            var root = problem.RootElement;

            Assert.Equal(
                403,
                root.GetProperty("status").GetInt32());

            Assert.Equal(
                "Forbidden",
                root.GetProperty("title").GetString());

            Assert.Equal(
                expectedProblemDetail,
                root.GetProperty("detail").GetString());
        }

        Assert.Equal(
            before,
            await ReadTicketAsync(client, before.Id));
    }

    private static void AssertPersistenceConflict<T>(
    TicketResult<T> result)
    where T : class
    {
        Assert.Equal(
            TicketResultStatus.Conflict,
            result.Status);

        Assert.Null(result.Value);

        Assert.Equal(
            "The ticket was modified by another user. "
            + "Reload it and try again.",
            result.Error);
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

        Assert.False(
            context.ChangeTracker.HasChanges());

        // A subsequent save must not persist any
        // portion of the rejected command.
        Assert.Equal(
            0,
            await context.SaveChangesAsync());
    }

    private sealed class InvalidActorAuditRecorder
    : ITicketAuditRecorder
    {
        private readonly ITicketAuditRecorder _inner;

        private readonly string _invalidActorId =
            $"missing-actor-{Guid.NewGuid():N}";

        public InvalidActorAuditRecorder(
            HelpDeskDbContext context)
        {
            _inner = new TicketAuditRecorder(context);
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
                _invalidActorId,
                actor?.Role ?? AppRoles.Agent);

            _inner.Record(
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

    private sealed class FrozenTicketTimeProvider(
    DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow()
            => utcNow;
    }

    private sealed class BeforeFirstSaveInterceptor(Func<CancellationToken, Task> beforeSave) : SaveChangesInterceptor
    {
        public bool Executed { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (!Executed)
            {
                Executed = true;
                await beforeSave(cancellationToken);
            }
            return result;
        }
    }

    [Fact]
    public async Task Assignee_lookup_requires_authentication()
    {
        using var client = await _fixture.AnonymousClientAsync();

        using var response = await client.GetAsync(
            "/api/lookups/assignees");

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            response.StatusCode);
    }


    [Theory]
    [InlineData(Customer, false)]
    [InlineData(OtherCustomer, false)]
    [InlineData(Agent, true)]
    [InlineData(Manager, true)]
    [InlineData(Admin, true)]
    public async Task Assignee_lookup_enforces_roles_and_eligibility(
    string userKey,
    bool allowed)
    {
        using var client = await _fixture.LoginAsync(userKey);

        using var response = await client.GetAsync(
            "/api/lookups/assignees");

        if (!allowed)
        {
            Assert.Equal(
                HttpStatusCode.Forbidden,
                response.StatusCode);

            return;
        }

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var assignees = await response.Content
            .ReadFromJsonAsync<AssigneeLookupItemDto[]>();

        Assert.NotNull(assignees);

        var ids = assignees.Select(user => user.Id).ToArray();

        Assert.Contains(_fixture.UserId(Agent), ids);
        Assert.Contains(_fixture.UserId(Manager), ids);
        Assert.Contains(_fixture.UserId(Admin), ids);

        Assert.DoesNotContain(_fixture.UserId(Customer), ids);
        Assert.DoesNotContain(_fixture.UserId(OtherCustomer), ids);

        Assert.Equal(ids.Length, ids.Distinct().Count());

        Assert.All(assignees, user =>
        {
            Assert.False(string.IsNullOrWhiteSpace(user.Name));
        });
    }

    [Fact]
    public async Task Noncanonical_row_version_returns_validation_problem_details()
    {
        using var customer = await _fixture.LoginAsync(Customer);

        var ticket = await CreateTicketAsync(customer);

        using var response = await customer.PatchAsJsonAsync(
            $"{Tickets}/{ticket.Id}",
            new
            {
                title = "Updated title",
                rowVersion = "AAAAAAAAAAB="
            });

        Assert.Equal(
            HttpStatusCode.BadRequest,
            response.StatusCode);

        Assert.Equal(
            "application/problem+json",
            response.Content.Headers.ContentType?.MediaType);

        using var document = JsonDocument.Parse(
            await response.Content.ReadAsStringAsync());

        var problem = document.RootElement;

        Assert.Equal(
            400,
            problem.GetProperty("status").GetInt32());

        Assert.False(string.IsNullOrWhiteSpace(
            problem.GetProperty("traceId").GetString()));

        var errors = problem.GetProperty("errors");

        Assert.True(errors.TryGetProperty(
            "rowVersion", out var versionErrors));

        Assert.True(versionErrors.GetArrayLength() > 0);

        Assert.Equal(
            ticket,
            await ReadTicketAsync(customer, ticket.Id));
    }

    [Fact]
    public async Task Anonymous_request_returns_unauthorized_problem_details()
    {
        using var client = await _fixture.AnonymousClientAsync();

        client.DefaultRequestHeaders.Accept.ParseAdd(
            "application/problem+json");

        using var response = await client.GetAsync(Tickets);

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            response.StatusCode);

        Assert.Equal(
            "application/problem+json",
            response.Content.Headers.ContentType?.MediaType);

        using var document = JsonDocument.Parse(
            await response.Content.ReadAsStringAsync());

        var problem = document.RootElement;

        Assert.Equal(
            401,
            problem.GetProperty("status").GetInt32());

        Assert.False(string.IsNullOrWhiteSpace(
            problem.GetProperty("traceId").GetString()));

        Assert.True(
            response.Headers.Contains("WWW-Authenticate"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(null)]
    public async Task Invalid_creation_returns_fluent_validation_errors(
       string? title)
    {
        using var client = await _fixture.LoginAsync(Customer);

        using var response = await client.PostAsJsonAsync(
            Tickets,
            new
            {
                title,
                description = "Unable to connect.",
                categoryId = 0,
                priorityId = 3
            });

        using var document = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.BadRequest);

        var errors = document.RootElement.GetProperty("errors");

        Assert.Contains(
            errors.GetProperty("title").EnumerateArray(),
            error => error.GetString() == "Title is required.");

        Assert.Contains(
            errors.GetProperty("categoryId").EnumerateArray(),
            error => error.GetString() == "Select a valid category.");

        Assert.False(errors.TryGetProperty("Title", out _));
        Assert.False(errors.TryGetProperty("CategoryId", out _));
    }

    [Fact]
    public async Task Patch_closed_ticket_does_not_disclose_state_to_other_customer()
    {
        using var owner = await _fixture.LoginAsync(Customer);
        using var other = await _fixture.LoginAsync(OtherCustomer);

        var before = await CreateClosedTicketFixtureAsync(
            owner,
            ClosureType.CustomerVerified);

        var payload = new
        {
            title = "Unauthorized closed-ticket edit",
            rowVersion = before.RowVersion
        };

        using var hiddenResponse = await other.PatchAsJsonAsync(
            $"{Tickets}/{before.Id}",
            payload);

        using var missingResponse = await other.PatchAsJsonAsync(
            $"{Tickets}/{int.MaxValue}",
            payload);

        using var hiddenProblem = await ReadProblemResponseAsync(
            hiddenResponse,
            HttpStatusCode.NotFound);

        using var missingProblem = await ReadProblemResponseAsync(
            missingResponse,
            HttpStatusCode.NotFound);

        var hiddenDetail = hiddenProblem.RootElement
            .GetProperty("detail")
            .GetString();

        var missingDetail = missingProblem.RootElement
            .GetProperty("detail")
            .GetString();

        Assert.Equal("Ticket not found.", hiddenDetail);
        Assert.Equal(missingDetail, hiddenDetail);

        Assert.Equal(
            before,
            await ReadTicketAsync(owner, before.Id));
    }

    [Fact]
    public async Task Invalid_credentials_return_unauthorized_problem_details()
    {
        using var client = await _fixture.AnonymousClientAsync();

        using var response = await client.PostAsJsonAsync(
            "/api/auth/login",
            new
            {
                email = "nonexistent@example.test",
                password = "InvalidPassword1!"
            });

        using var document = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.Unauthorized);

        var problem = document.RootElement;

        Assert.Equal(
            "Unauthorized",
            problem.GetProperty("title").GetString());

        Assert.Equal(
            "Invalid email or password.",
            problem.GetProperty("detail").GetString());

        Assert.False(problem.TryGetProperty("message", out _));
    }

    [Fact]
    public async Task Registration_failure_returns_validation_problem_details()
    {
        using var client = await _fixture.AnonymousClientAsync();

        using var response = await client.PostAsJsonAsync(
            "/api/auth/register",
            new
            {
                fullName = "Test Customer",
                email = "reserved@helpdesk.local",
                password = "ValidPassword1!"
            });

        using var document = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.BadRequest);

        var problem = document.RootElement;

        Assert.Equal(
            "Registration failed",
            problem.GetProperty("title").GetString());

        var errors = problem.GetProperty("errors");

        Assert.True(errors.TryGetProperty(
            "registration", out var registrationErrors));

        Assert.Contains(
            registrationErrors.EnumerateArray(),
            error => error.GetString() ==
                "Registration could not be completed.");

        Assert.False(problem.TryGetProperty("message", out _));
    }

    [Fact]
    public async Task Handover_conflicts_preserve_existing_ownership_and_history()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var manager = await _fixture.LoginAsync(Manager);
        using var agent = await _fixture.LoginAsync(Agent);

        var original = await CreateTicketAsync(customer);

        var initial = await HandoverTicketAsync(
            manager,
            original,
            _fixture.UserId(Manager));

        var current = initial.Ticket;

        // An Agent cannot transfer a ticket owned by someone else.
        await AssertHandoverRejectedAsync(
            agent,
            customer,
            current,
            new HandoverTicketRequestDto(
                ToUserId: _fixture.UserId(Admin),
                Reason: "Unauthorized transfer",
                RowVersion: current.RowVersion),
            HttpStatusCode.Forbidden,
            expectedDetail:
                "Only a manager, admin, or the currently assigned agent can hand over this ticket.");

        // A previously valid version is now stale.
        await AssertHandoverRejectedAsync(
            manager,
            customer,
            current,
            new HandoverTicketRequestDto(
                ToUserId: _fixture.UserId(Agent),
                Reason: "Stale transfer",
                RowVersion: original.RowVersion),
            HttpStatusCode.Conflict,
            expectedDetail:
                "The ticket has changed since you opened it. "
                + "Reload it and try again.");

        // Assigning to the current owner is not a valid transfer.
        await AssertHandoverRejectedAsync(
            manager,
            customer,
            current,
            new HandoverTicketRequestDto(
                ToUserId: _fixture.UserId(Manager),
                Reason: "Redundant assignment",
                RowVersion: current.RowVersion),
            HttpStatusCode.Conflict,
            expectedDetail:
                "The ticket is already assigned to this user.");

        var history = await ReadHistoryIdsAsync(original.Id);

        Assert.Equal(
            new[] { initial.Id },
            history.HandoverIds);

        Assert.Equal(2, history.AuditIds.Length);
    }

    [Fact]
    public async Task Handover_rejects_closed_ticket()
    {
        using var customer = await _fixture.LoginAsync(Customer);
        using var manager = await _fixture.LoginAsync(Manager);

        var ticket = await CreateTicketAsync(customer);

        // Establish a controlled legacy closed-ticket fixture.
        await using (var setup = _fixture.CreateDbContext())
        {
            var stored = await setup.Tickets
                .SingleAsync(t => t.Id == ticket.Id);

            stored.Status = TicketStatus.Closed;

            await setup.SaveChangesAsync();
        }

        // Reload the version generated by SQL Server.
        var closed = await ReadTicketAsync(
            customer, ticket.Id);

        Assert.Equal(TicketStatus.Closed, closed.Status);
        Assert.NotEqual(ticket.RowVersion, closed.RowVersion);

        var request = new HandoverTicketRequestDto(
            ToUserId: _fixture.UserId(Agent),
            Reason: "Attempted transfer",
            RowVersion: closed.RowVersion);

        await AssertHandoverRejectedAsync(
            manager,
            customer,
            closed,
            request,
            HttpStatusCode.Conflict,
            expectedDetail:
                "Closed tickets cannot be handed over.");
    }

    [Fact]
    public async Task Handover_missing_ticket_returns_not_found()
    {
        using var manager = await _fixture.LoginAsync(Manager);

        const int missingTicketId = int.MaxValue;

        var request = new HandoverTicketRequestDto(
            ToUserId: _fixture.UserId(Agent),
            Reason: "Initial assignment",
            RowVersion: "AAAAAAAAAAA=");

        using var response = await manager.PostAsJsonAsync(
            $"{Tickets}/{missingTicketId}/handover",
            request,
            TicketJsonOptions);

        using var problem = await ReadProblemResponseAsync(
            response,
            HttpStatusCode.NotFound);

        Assert.Equal(
            "Ticket not found.",
            problem.RootElement.GetProperty("detail").GetString());

        var history = await ReadHistoryIdsAsync(missingTicketId);

        Assert.Empty(history.HandoverIds);
        Assert.Empty(history.AuditIds);
    }
}
