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

public sealed class TicketTimelineServiceTests
{
    private static readonly CancellationToken Ct =
        CancellationToken.None;

    private static readonly DateTimeOffset FixedTime =
        new(2026, 12, 10, 10, 0, 0, TimeSpan.Zero);

    private static readonly TicketCaller Customer =
        new(Customer1Id, AppRoles.Customer);

    private static readonly TicketCaller Agent =
        new(AgentId, AppRoles.Agent);

    private static async Task<TicketAuditEvent> AddAuditEventAsync(
        HelpDeskDbContext context,
        int ticketId,
        TicketAuditEventType eventType,
        DateTimeOffset occurredAt,
        TicketCaller? actor = null,
        string? fieldName = null,
        string? oldValue = null,
        string? newValue = null,
        string? note = null,
        bool isPublic = true)
    {
        var auditEvent = new TicketAuditEvent
        {
            TicketId = ticketId,
            EventType = eventType,
            ActorUserId = actor?.UserId,
            ActorRole = actor?.Role,
            FieldName = fieldName,
            OldValue = oldValue,
            NewValue = newValue,
            Note = note,
            IsPublic = isPublic,
            OccurredAt = occurredAt
        };

        context.TicketAuditEvents.Add(auditEvent);

        await context.SaveChangesAsync(Ct);

        return auditEvent;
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

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer, false)]
    [InlineData(AgentId, AppRoles.Agent, true)]
    [InlineData(ManagerId, AppRoles.Manager, true)]
    [InlineData(AdminId, AppRoles.Admin, true)]
    public async Task GetTimeline_enforces_event_visibility_and_note_privacy(
    string userId,
    string role,
    bool canViewInternalHistory)
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        var otherTicket = await factory.SeedTicketAsync(
            createdById: Customer2Id);

        TicketAuditEvent creation;
        TicketAuditEvent assignment;
        TicketAuditEvent privateEvent;

        await using (var setup = factory.CreateContext())
        {
            creation = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.TicketCreated,
                FixedTime,
                actor: Customer,
                newValue: "New");

            assignment = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.AssignmentChanged,
                FixedTime.AddMinutes(1),
                actor: new TicketCaller(
                    ManagerId, AppRoles.Manager),
                fieldName: "AssignedTo",
                oldValue: "Unassigned",
                newValue: "Test Agent",
                note: "Requires specialist investigation");

            privateEvent = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.MetadataChanged,
                FixedTime.AddMinutes(2),
                actor: Agent,
                fieldName: "Priority",
                oldValue: "Low",
                newValue: "High",
                note: "Internal review only",
                isPublic: false);

            await AddAuditEventAsync(
                setup,
                otherTicket.Id,
                TicketAuditEventType.TicketCreated,
                FixedTime);
        }

        await using var context = factory.CreateContext();

        ITicketTimelineService service =
            new TicketTimelineService(context);

        // Act
        var result = await service.GetTimelineAsync(
            ticket.Id,
            new TicketCaller(userId, role),
            Ct);

        // Assert
        Assert.Equal(TicketResultStatus.Success, result.Status);
        Assert.Null(result.Error);

        var events = Assert.IsAssignableFrom<
            IReadOnlyList<TicketAuditEventDto>>(result.Value);

        var expectedIds = canViewInternalHistory
            ? new[] { creation.Id, assignment.Id, privateEvent.Id }
            : new[] { creation.Id, assignment.Id };

        Assert.Equal(
            expectedIds,
            events.Select(e => e.Id).ToArray());

        Assert.All(events, e =>
            Assert.Equal(ticket.Id, e.TicketId));

        var assignmentDto = Assert.Single(events, e =>
            e.EventType == TicketAuditEventType.AssignmentChanged);

        Assert.Equal("Test Manager", assignmentDto.ActorName);
        Assert.Equal(AppRoles.Manager, assignmentDto.ActorRole);
        Assert.Equal("AssignedTo", assignmentDto.FieldName);
        Assert.Equal("Unassigned", assignmentDto.OldValue);
        Assert.Equal("Test Agent", assignmentDto.NewValue);
        Assert.Equal(assignment.OccurredAt, assignmentDto.OccurredAt);
        Assert.True(assignmentDto.IsPublic);

        if (canViewInternalHistory)
        {
            Assert.Equal(
                "Requires specialist investigation",
                assignmentDto.Note);

            var internalDto = Assert.Single(events, e =>
                e.Id == privateEvent.Id);

            Assert.False(internalDto.IsPublic);
            Assert.Equal("Internal review only", internalDto.Note);
        }
        else
        {
            Assert.Null(assignmentDto.Note);

            Assert.All(events, e => Assert.True(e.IsPublic));
        }

        Assert.Empty(context.ChangeTracker.Entries());
    }

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer)]
    [InlineData(AgentId, AppRoles.Agent)]
    [InlineData(ManagerId, AppRoles.Manager)]
    [InlineData(AdminId, AppRoles.Admin)]
    public async Task GetTimeline_missing_ticket_returns_not_found(
    string userId,
    string role)
    {
        using var factory = new TestDbContextFactory();

        await using var context = factory.CreateContext();

        var service = new TicketTimelineService(context);

        var result = await service.GetTimelineAsync(
            int.MaxValue,
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(TicketResultStatus.NotFound, result.Status);
        Assert.Equal("Ticket not found.", result.Error);
        Assert.Null(result.Value);

        Assert.Empty(context.ChangeTracker.Entries());
    }

    [Fact]
    public async Task GetTimeline_other_customers_ticket_is_hidden()
    {
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync(
            createdById: Customer2Id);

        await using (var setup = factory.CreateContext())
        {
            await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.TicketCreated,
                FixedTime);
        }

        await using var context = factory.CreateContext();

        var service = new TicketTimelineService(context);

        var hidden = await service.GetTimelineAsync(
            ticket.Id, Customer, Ct);

        var missing = await service.GetTimelineAsync(
            int.MaxValue, Customer, Ct);

        Assert.Equal(TicketResultStatus.NotFound, hidden.Status);
        Assert.Equal(missing.Status, hidden.Status);
        Assert.Equal(missing.Error, hidden.Error);
        Assert.Null(hidden.Value);

        Assert.Empty(context.ChangeTracker.Entries());
    }

    [Theory]
    [InlineData(Customer1Id, "UnsupportedRole")]
    [InlineData("", AppRoles.Agent)]
    [InlineData("   ", AppRoles.Admin)]
    public async Task GetTimeline_unsupported_caller_is_forbidden(
    string userId,
    string role)
    {
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var service = new TicketTimelineService(context);

        var result = await service.GetTimelineAsync(
            ticket.Id,
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(TicketResultStatus.Forbidden, result.Status);

        Assert.Equal(
            "You are not permitted to view ticket timelines.",
            result.Error);

        Assert.Null(result.Value);

        Assert.Empty(context.ChangeTracker.Entries());
    }

    [Theory]
    [InlineData(Customer1Id, AppRoles.Customer)]
    [InlineData(AgentId, AppRoles.Agent)]
    public async Task GetTimeline_existing_ticket_without_history_returns_empty(
    string userId,
    string role)
    {
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        await using var context = factory.CreateContext();

        var service = new TicketTimelineService(context);

        var result = await service.GetTimelineAsync(
            ticket.Id,
            new TicketCaller(userId, role),
            Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);
        Assert.Null(result.Error);

        var events = Assert.IsAssignableFrom<
            IReadOnlyList<TicketAuditEventDto>>(result.Value);

        Assert.Empty(events);

        Assert.Empty(context.ChangeTracker.Entries());
    }

    [Fact]
    public async Task GetTimeline_orders_by_utc_timestamp_then_id()
    {
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        TicketAuditEvent latest;
        TicketAuditEvent firstAtSameTime;
        TicketAuditEvent secondAtSameTime;
        TicketAuditEvent earliest;

        await using (var setup = factory.CreateContext())
        {
            latest = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.MetadataChanged,
                FixedTime.AddMinutes(10));

            firstAtSameTime = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.MetadataChanged,
                FixedTime);

            secondAtSameTime = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.StatusChanged,
                FixedTime.ToOffset(
                    TimeSpan.FromMinutes(330)));

            earliest = await AddAuditEventAsync(
                setup,
                ticket.Id,
                TicketAuditEventType.TicketCreated,
                FixedTime.AddMinutes(-10));
        }

        Assert.True(
            firstAtSameTime.Id < secondAtSameTime.Id);

        await using var context = factory.CreateContext();

        var service = new TicketTimelineService(context);

        var result = await service.GetTimelineAsync(
            ticket.Id, Agent, Ct);

        Assert.Equal(TicketResultStatus.Success, result.Status);

        var events = Assert.IsAssignableFrom<
            IReadOnlyList<TicketAuditEventDto>>(result.Value);

        Assert.Equal(
            new[]
            {
            earliest.Id,
            firstAtSameTime.Id,
            secondAtSameTime.Id,
            latest.Id
            },
            events.Select(e => e.Id).ToArray());

        Assert.Equal(
            events[1].OccurredAt,
            events[2].OccurredAt);

        // System-generated events can have no actor.
        Assert.Null(events[0].ActorName);
        Assert.Null(events[0].ActorRole);
    }

    [Fact]
    public async Task GetTimeline_redacts_real_handover_reason_without_mutation()
    {
        // Arrange
        using var factory = new TestDbContextFactory();

        var ticket = await factory.SeedTicketAsync();

        const string internalReason =
            "Requires specialist network investigation.";

        var manager = new TicketCaller(
            ManagerId, AppRoles.Manager);

        await using (var commandContext = factory.CreateContext())
        {
            ITicketHandoverService handoverService =
                new TicketHandoverService(
                    commandContext,
                    TimeProvider.System,
                    new TicketAuditRecorder(commandContext));

            var request = new HandoverTicketRequestDto(
                ToUserId: AgentId,
                Reason: internalReason,
                RowVersion: Convert.ToBase64String(
                    ticket.RowVersion));

            var handover = await handoverService.HandoverAsync(
                ticket.Id,
                request,
                manager,
                Ct);

            Assert.Equal(
                TicketResultStatus.Success,
                handover.Status);
        }

        var before = await ReadTicketAsync(
            factory, ticket.Id);

        await using var context = factory.CreateContext();

        var service = new TicketTimelineService(context);

        var saveCalls = 0;

        context.SavingChanges += (_, _) => saveCalls++;

        // Act
        var customerResult = await service.GetTimelineAsync(
            ticket.Id, Customer, Ct);

        var staffResult = await service.GetTimelineAsync(
            ticket.Id, Agent, Ct);

        // Assert: both callers can view the assignment.
        Assert.Equal(
            TicketResultStatus.Success,
            customerResult.Status);

        Assert.Equal(
            TicketResultStatus.Success,
            staffResult.Status);

        var customerEvent = Assert.Single(
            Assert.IsAssignableFrom<
                IReadOnlyList<TicketAuditEventDto>>(
                    customerResult.Value));

        var staffEvent = Assert.Single(
            Assert.IsAssignableFrom<
                IReadOnlyList<TicketAuditEventDto>>(
                    staffResult.Value));

        Assert.Equal(
            TicketAuditEventType.AssignmentChanged,
            customerEvent.EventType);

        Assert.Equal("Unassigned", customerEvent.OldValue);
        Assert.Equal("Test Agent", customerEvent.NewValue);

        Assert.Null(customerEvent.Note);
        Assert.Equal(internalReason, staffEvent.Note);

        // The note is the only difference in these responses.
        Assert.Equal(
            staffEvent with { Note = null },
            customerEvent);

        // Reading history must not perform a save.
        Assert.Equal(0, saveCalls);

        Assert.Empty(context.ChangeTracker.Entries());

        var after = await ReadTicketAsync(
            factory, ticket.Id);

        Assert.Equal(before, after);

        // Verify that redaction did not modify stored history.
        await using var verification = factory.CreateContext();

        var persistedAudit = await verification.TicketAuditEvents
            .AsNoTracking()
            .SingleAsync(e => e.TicketId == ticket.Id, Ct);

        Assert.Equal(internalReason, persistedAudit.Note);
        Assert.Equal(staffEvent.Id, persistedAudit.Id);

        var persistedHandover = await verification.TicketHandovers
            .AsNoTracking()
            .SingleAsync(h => h.TicketId == ticket.Id, Ct);

        Assert.Equal(internalReason, persistedHandover.Reason);
    }
}