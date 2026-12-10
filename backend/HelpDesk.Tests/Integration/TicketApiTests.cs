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
using static HelpDesk.Tests.Integration.TicketTestFixture;

namespace HelpDesk.Tests.Integration;

[Trait("Category", "TicketIntegration")]
public sealed class TicketApiTests : IClassFixture<TicketTestFixture>
{
    private const string Tickets = "/api/tickets";
    private static readonly JsonSerializerOptions TicketJsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter<TicketStatus>(namingPolicy: null, allowIntegerValues: false) }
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

        var opened = await UpdateTicketAsync(agent, updated, new { status = "InProgress" });
        Assert.Equal(TicketStatus.InProgress, opened.Status);
        await AssertRejectedUnchangedAsync(customer, opened, new { title = "Too late" }, HttpStatusCode.Conflict);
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

        Assert.Equal(6, auditEvents.Count);

        Assert.Single(auditEvents, e =>
            e.EventType == TicketAuditEventType.TicketCreated);

        var changes = auditEvents
            .Where(e => e.EventType != TicketAuditEventType.TicketCreated)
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
        var ticket = await CreateTicketAsync(client);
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

        Assert.Equal(2, auditEvents.Count);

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
        var updated = await UpdateTicketAsync(agent, ticket, new { status = "InProgress" });
        Assert.Equal(TicketStatus.InProgress, updated.Status);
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
}
