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
        bool includeUserId, bool includeRole)
    {
        var controller = CreateController(includeUserId, includeRole);
        var create = new CreateTicketRequestDto(
            "VPN issue", "Unable to connect.", 1, 1);
        var update = new UpdateTicketRequestDto(
            Title: "Changed title", RowVersion: Version);

        var createResult = await controller.Create(create, Ct);
        var listResult = await controller.List(Ct);
        var detailResult = await controller.GetById(TicketId, Ct);
        var updateResult = await controller.Update(TicketId, update, Ct);

        Assert.IsType<ForbidResult>(createResult.Result);
        Assert.IsType<ForbidResult>(listResult.Result);
        Assert.IsType<ForbidResult>(detailResult.Result);
        Assert.IsType<ForbidResult>(updateResult.Result);
        _service.VerifyNoOtherCalls();
    }

    private TicketsController CreateController(
        bool includeUserId = true, bool includeRole = true)
    {
        var claims = new List<Claim>();

        if (includeUserId)
        {
            claims.Add(new Claim(ClaimTypes.NameIdentifier, UserId));
        }

        if (includeRole)
        {
            claims.Add(new Claim(ClaimTypes.Role, AppRoles.Customer));
        }

        var context = new DefaultHttpContext
        {
            RequestServices = _provider,
            User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"))
        };

        return new TicketsController(_service.Object)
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
}
