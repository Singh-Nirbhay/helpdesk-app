using System.Security.Claims;
using HelpDesk.Api.Constants;
using HelpDesk.Api.Controllers;
using HelpDesk.Api.Data.Entities;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Xunit;

namespace HelpDesk.Tests.Controllers;

public sealed class TicketsControllerTests : IDisposable
{
    private const int TicketId = 42;
    private const string UserId = "customer-1";
    private const string Version = "AAAAAAAAAAE=";
    private static readonly CancellationToken Ct = CancellationToken.None;
    private static readonly TicketCaller Caller =
        new(UserId, AppRoles.Customer);

    private readonly Mock<ITicketService> _service = new(MockBehavior.Strict);
    private readonly ServiceProvider _provider;

    private readonly Mock<ITicketHandoverService> _handoverService =
    new(MockBehavior.Strict);

    private readonly Mock<ITicketTimelineService> _timelineService =
        new(MockBehavior.Strict);

    public TicketsControllerTests()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddControllers();
        services.AddProblemDetails();
        _provider = services.BuildServiceProvider();
    }

    [Fact]
    public async Task Create_success_returns_created_at_get_by_id()
    {
        var request = new CreateTicketRequestDto(
            "VPN issue", "Unable to connect.", 1, 1);
        var detail = BuildDetail();
        _service.Setup(s => s.CreateAsync(request, Caller, Ct))
            .ReturnsAsync(TicketResult<TicketDetailDto>.Success(detail));
        var controller = CreateController();

        var result = await controller.Create(request, Ct);

        var response = Assert.IsType<CreatedAtActionResult>(result.Result);
        Assert.Equal(StatusCodes.Status201Created, response.StatusCode);
        Assert.Equal(nameof(TicketsController.GetById), response.ActionName);
        Assert.NotNull(response.RouteValues);
        Assert.Equal(TicketId, Assert.IsType<int>(response.RouteValues["id"]));
        Assert.Same(detail, response.Value);
        _service.Verify(s => s.CreateAsync(request, Caller, Ct), Times.Once);
        _service.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(TicketResultStatus.Forbidden, 403)]
    [InlineData(TicketResultStatus.Conflict, 409)]
    [InlineData(TicketResultStatus.InvalidInput, 400)]
    [InlineData(TicketResultStatus.NotFound, 404)]
    public async Task Update_failure_maps_to_expected_problem_details(
        TicketResultStatus status, int expectedStatus)
    {
        const string error = "Operation rejected.";
        var request = new UpdateTicketRequestDto(
            Title: "Changed title", RowVersion: Version);
        var failure = status switch
        {
            TicketResultStatus.Forbidden =>
                TicketResult<TicketDetailDto>.Forbidden(error),
            TicketResultStatus.Conflict =>
                TicketResult<TicketDetailDto>.Conflict(error),
            TicketResultStatus.InvalidInput =>
                TicketResult<TicketDetailDto>.InvalidInput(error),
            TicketResultStatus.NotFound =>
                TicketResult<TicketDetailDto>.NotFound(error),
            _ => throw new ArgumentOutOfRangeException(nameof(status))
        };

        _service.Setup(s => s.UpdateAsync(TicketId, request, Caller, Ct))
            .ReturnsAsync(failure);
        var controller = CreateController();

        var result = await controller.Update(TicketId, request, Ct);

        var response = Assert.IsType<ObjectResult>(result.Result);
        var problem = Assert.IsType<ProblemDetails>(response.Value);
        Assert.Equal(expectedStatus, response.StatusCode);
        Assert.Equal(expectedStatus, problem.Status);
        Assert.Equal(error, problem.Detail);
        if (status == TicketResultStatus.Forbidden)
        {
            Assert.Equal("Forbidden", problem.Title);
        }
        _service.Verify(s => s.UpdateAsync(TicketId, request, Caller, Ct),
            Times.Once);
        _service.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public async Task Missing_required_claims_reject_all_actions(
    bool includeUserId,
    bool includeRole)
    {
        var controller = CreateController(
            includeUserId, includeRole);

        var create = new CreateTicketRequestDto(
            "VPN issue", "Unable to connect.", 1, 1);

        var update = new UpdateTicketRequestDto(
            Title: "Changed title",
            RowVersion: Version);

        var handover = new HandoverTicketRequestDto(
            ToUserId: "agent-1",
            Reason: "End of shift",
            RowVersion: Version);

        var createResult = await controller.Create(create, Ct);
        var listResult = await controller.List(Ct);

        var detailResult = await controller.GetById(
            TicketId, Ct);

        var updateResult = await controller.Update(
            TicketId, update, Ct);

        var handoverResult = await controller.Handover(
            TicketId, handover, Ct);

        var timelineResult = await controller.GetTimeline(
            TicketId, Ct);

        Assert.IsType<ForbidResult>(createResult.Result);
        Assert.IsType<ForbidResult>(listResult.Result);
        Assert.IsType<ForbidResult>(detailResult.Result);
        Assert.IsType<ForbidResult>(updateResult.Result);
        Assert.IsType<ForbidResult>(handoverResult.Result);
        Assert.IsType<ForbidResult>(timelineResult.Result);

        _service.VerifyNoOtherCalls();
        _handoverService.VerifyNoOtherCalls();
        _timelineService.VerifyNoOtherCalls();
    }

    private TicketsController CreateController(
    bool includeUserId = true,
    bool includeRole = true,
    string role = AppRoles.Customer)
    {
        var claims = new List<Claim>();

        if (includeUserId)
        {
            claims.Add(new Claim(
                ClaimTypes.NameIdentifier, UserId));
        }

        if (includeRole)
        {
            claims.Add(new Claim(
                ClaimTypes.Role, role));
        }

        var context = new DefaultHttpContext
        {
            RequestServices = _provider,
            User = new ClaimsPrincipal(
                new ClaimsIdentity(claims, "Test"))
        };

        return new TicketsController(
            _service.Object,
            _handoverService.Object,
            _timelineService.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = context
            }
        };
    }

    private static TicketDetailDto BuildDetail()
    {
        var now = DateTimeOffset.UtcNow;
        return new TicketDetailDto(
            Id: TicketId,
            TicketNumber: "HD-0042",
            Title: "VPN issue",
            CategoryName: "Technical",
            PriorityName: "Normal",
            Status: TicketStatus.New,
            CreatedByName: "Test Customer",
            AssignedToName: null,
            CreatedAt: now,
            UpdatedAt: now,
            Description: "Unable to connect.",
            CategoryId: 1,
            PriorityId: 1,
            CreatedById: UserId,
            AssignedToId: null,
            RowVersion: Version,
            ClosureType: null,
            HandoverCount: 0);
    }

    public void Dispose() => _provider.Dispose();

    [Fact]
    public async Task Handover_success_returns_updated_ticket()
    {
        using var cancellation = new CancellationTokenSource();
        var ct = cancellation.Token;

        var caller = new TicketCaller(
            UserId, AppRoles.Manager);

        var request = new HandoverTicketRequestDto(
            ToUserId: "agent-1",
            Reason: "Initial assignment",
            RowVersion: Version);

        var detail = BuildDetail() with
        {
            AssignedToId = "agent-1",
            AssignedToName = "Test Agent",
            RowVersion = "AAAAAAAAAAI="
        };

        var handover = new TicketHandoverDto(
            Id: 1,
            FromUserId: null,
            FromUserName: null,
            ToUserId: "agent-1",
            ToUserName: "Test Agent",
            PerformedByUserId: caller.UserId,
            PerformedByUserName: "Test Manager",
            Reason: "Initial assignment",
            OccurredAt: detail.UpdatedAt,
            Ticket: detail);

        _handoverService
            .Setup(s => s.HandoverAsync(
                TicketId, request, caller, ct))
            .ReturnsAsync(
                TicketResult<TicketHandoverDto>
                    .Success(handover));

        var controller = CreateController(
            role: AppRoles.Manager);

        var result = await controller.Handover(
            TicketId, request, ct);

        var response = Assert.IsType<OkObjectResult>(
            result.Result);

        Assert.Equal(
            StatusCodes.Status200OK,
            response.StatusCode);

        Assert.Same(handover, response.Value);

        _handoverService.Verify(
            s => s.HandoverAsync(
                TicketId, request, caller, ct),
            Times.Once);

        _handoverService.VerifyNoOtherCalls();
        _timelineService.VerifyNoOtherCalls();
        _service.VerifyNoOtherCalls();
    }


    [Fact]
    public async Task GetTimeline_success_returns_service_collection()
    {
        using var cancellation = new CancellationTokenSource();
        var ct = cancellation.Token;

        IReadOnlyList<TicketAuditEventDto> timeline =
            new[]
            {
            new TicketAuditEventDto(
                Id: 1,
                TicketId: TicketId,
                EventType: TicketAuditEventType.TicketCreated,
                ActorName: "Test Customer",
                ActorRole: AppRoles.Customer,
                FieldName: null,
                OldValue: null,
                NewValue: "New",
                Note: null,
                IsPublic: true,
                OccurredAt: DateTimeOffset.UtcNow)
            };

        _timelineService
            .Setup(s => s.GetTimelineAsync(
                TicketId, Caller, ct))
            .ReturnsAsync(
                TicketResult<IReadOnlyList<TicketAuditEventDto>>
                    .Success(timeline));

        var controller = CreateController();

        var result = await controller.GetTimeline(
            TicketId, ct);

        var response = Assert.IsType<OkObjectResult>(
            result.Result);

        Assert.Equal(
            StatusCodes.Status200OK,
            response.StatusCode);

        Assert.Same(timeline, response.Value);

        _timelineService.Verify(
            s => s.GetTimelineAsync(
                TicketId, Caller, ct),
            Times.Once);

        _timelineService.VerifyNoOtherCalls();
        _handoverService.VerifyNoOtherCalls();
        _service.VerifyNoOtherCalls();
    }

    private static TicketResult<T> BuildFailure<T>(
    TicketResultStatus status,
    string error)
    where T : class
    {
        return status switch
        {
            TicketResultStatus.InvalidInput =>
                TicketResult<T>.InvalidInput(error),

            TicketResultStatus.Forbidden =>
                TicketResult<T>.Forbidden(error),

            TicketResultStatus.NotFound =>
                TicketResult<T>.NotFound(error),

            TicketResultStatus.Conflict =>
                TicketResult<T>.Conflict(error),

            _ => throw new ArgumentOutOfRangeException(
                nameof(status))
        };
    }

    private static void AssertProblemResponse<T>(
        ActionResult<T> result,
        int expectedStatus,
        string expectedError)
        where T : class
    {
        var response = Assert.IsType<ObjectResult>(
            result.Result);

        var problem = Assert.IsType<ProblemDetails>(
            response.Value);

        Assert.Equal(expectedStatus, response.StatusCode);
        Assert.Equal(expectedStatus, problem.Status);
        Assert.Equal(expectedError, problem.Detail);

        if (expectedStatus == StatusCodes.Status403Forbidden)
        {
            Assert.Equal("Forbidden", problem.Title);
        }
    }

    [Theory]
    [InlineData(TicketResultStatus.InvalidInput, 400)]
    [InlineData(TicketResultStatus.Forbidden, 403)]
    [InlineData(TicketResultStatus.NotFound, 404)]
    [InlineData(TicketResultStatus.Conflict, 409)]
    public async Task Handover_failure_returns_expected_problem_details(
    TicketResultStatus status,
    int expectedStatus)
    {
        const string error = "Handover rejected.";

        var caller = new TicketCaller(
            UserId, AppRoles.Manager);

        var request = new HandoverTicketRequestDto(
            ToUserId: "agent-1",
            Reason: "Initial assignment",
            RowVersion: Version);

        _handoverService
            .Setup(s => s.HandoverAsync(
                TicketId, request, caller, Ct))
            .ReturnsAsync(
                BuildFailure<TicketHandoverDto>(
                    status, error));

        var controller = CreateController(
            role: AppRoles.Manager);

        var result = await controller.Handover(
            TicketId, request, Ct);

        AssertProblemResponse(
            result, expectedStatus, error);

        _handoverService.Verify(
            s => s.HandoverAsync(
                TicketId, request, caller, Ct),
            Times.Once);

        _handoverService.VerifyNoOtherCalls();
        _timelineService.VerifyNoOtherCalls();
        _service.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(TicketResultStatus.Forbidden, 403)]
    [InlineData(TicketResultStatus.NotFound, 404)]
    public async Task GetTimeline_failure_returns_expected_problem_details(
    TicketResultStatus status,
    int expectedStatus)
    {
        const string error = "Timeline unavailable.";

        _timelineService
            .Setup(s => s.GetTimelineAsync(
                TicketId, Caller, Ct))
            .ReturnsAsync(
                BuildFailure<IReadOnlyList<TicketAuditEventDto>>(
                    status, error));

        var controller = CreateController();

        var result = await controller.GetTimeline(
            TicketId, Ct);

        AssertProblemResponse(
            result, expectedStatus, error);

        _timelineService.Verify(
            s => s.GetTimelineAsync(
                TicketId, Caller, Ct),
            Times.Once);

        _timelineService.VerifyNoOtherCalls();
        _handoverService.VerifyNoOtherCalls();
        _service.VerifyNoOtherCalls();
    }
}
