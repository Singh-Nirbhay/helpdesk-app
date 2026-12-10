using System.Security.Claims;
using HelpDesk.Api.Constants;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HelpDesk.Api.Controllers;

[ApiController]
[Route("api/tickets")]
[Authorize]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[ProducesResponseType(typeof(void), StatusCodes.Status401Unauthorized)]
[ProducesResponseType(typeof(void), StatusCodes.Status403Forbidden)]
public sealed class TicketsController : ControllerBase
{
    private readonly ITicketService _ticketService;
    private readonly ITicketHandoverService _handoverService;
    private readonly ITicketTimelineService _timelineService;

    public TicketsController(
        ITicketService ticketService,
        ITicketHandoverService handoverService,
        ITicketTimelineService timelineService)
    {
        _ticketService = ticketService;
        _handoverService = handoverService;
        _timelineService = timelineService;
    }

    [HttpPost]
    [Authorize(Roles = $"{AppRoles.Customer},{AppRoles.Admin}")]
    [ProducesResponseType(
        typeof(TicketDetailDto),
        StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<TicketDetailDto>> Create(
        [FromBody] CreateTicketRequestDto request,
        CancellationToken cancellationToken)
    {
        var caller = GetCaller();

        if (caller is null)
        {
            return Forbid();
        }

        var result = await _ticketService.CreateAsync(
            request, caller, cancellationToken);

        return ToCreateResponse(result);
    }

    [HttpGet]
    [ProducesResponseType(
        typeof(IReadOnlyList<TicketListItemDto>),
        StatusCodes.Status200OK)]
    public async Task<ActionResult<IReadOnlyList<TicketListItemDto>>> List(
        CancellationToken cancellationToken)
    {
        var caller = GetCaller();

        if (caller is null)
        {
            return Forbid();
        }

        var result = await _ticketService.ListAsync(
            caller, cancellationToken);

        return ToActionResult(result);
    }

    [HttpGet("{id:int}")]
    [ProducesResponseType(
        typeof(TicketDetailDto),
        StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<TicketDetailDto>> GetById(
        int id,
        CancellationToken cancellationToken)
    {
        var caller = GetCaller();

        if (caller is null)
        {
            return Forbid();
        }

        var result = await _ticketService.GetByIdAsync(
            id, caller, cancellationToken);

        return ToActionResult(result);
    }

    [HttpPatch("{id:int}")]
    [ProducesResponseType(
        typeof(TicketDetailDto),
        StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<TicketDetailDto>> Update(
        int id,
        [FromBody] UpdateTicketRequestDto request,
        CancellationToken cancellationToken)
    {
        var caller = GetCaller();

        if (caller is null)
        {
            return Forbid();
        }

        var result = await _ticketService.UpdateAsync(
            id, request, caller, cancellationToken);

        return ToActionResult(result);
    }

    [HttpPost("{id:int}/handover")]
    [Authorize(Roles =
    $"{AppRoles.Agent},{AppRoles.Manager},{AppRoles.Admin}")]
    [ProducesResponseType(
    typeof(TicketHandoverDto),
    StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<TicketHandoverDto>> Handover(
    int id,
    [FromBody] HandoverTicketRequestDto request,
    CancellationToken cancellationToken)
    {
        var caller = GetCaller();

        if (caller is null)
        {
            return Forbid();
        }

        var result = await _handoverService.HandoverAsync(
            id,
            request,
            caller,
            cancellationToken);

        return ToActionResult(result);
    }

    [HttpGet("{id:int}/timeline")]
    [ProducesResponseType(
    typeof(IReadOnlyList<TicketAuditEventDto>),
    StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<IReadOnlyList<TicketAuditEventDto>>>
    GetTimeline(
        int id,
        CancellationToken cancellationToken)
    {
        var caller = GetCaller();

        if (caller is null)
        {
            return Forbid();
        }

        var result = await _timelineService.GetTimelineAsync(
            id,
            caller,
            cancellationToken);

        return ToActionResult(result);
    }

    // Authenticated caller extraction

    private TicketCaller? GetCaller()
    {
        var userIdClaims = User
            .FindAll(ClaimTypes.NameIdentifier)
            .ToArray();

        var roleClaims = User
            .FindAll(ClaimTypes.Role)
            .ToArray();

        if (!HasSingleValidClaim(userIdClaims)
            || !HasSingleValidClaim(roleClaims))
        {
            return null;
        }

        return new TicketCaller(
            userIdClaims[0].Value,
            roleClaims[0].Value);
    }

    private static bool HasSingleValidClaim(Claim[] claims)
    {
        return claims.Length == 1
            && !string.IsNullOrWhiteSpace(claims[0].Value);
    }

    // HTTP response mapping

    private ActionResult<TicketDetailDto> ToCreateResponse(
        TicketResult<TicketDetailDto> result)
    {
        if (result.Status != TicketResultStatus.Success)
        {
            return ToActionResult(result);
        }

        var ticket = result.Value!;

        return CreatedAtAction(
            nameof(GetById),
            new { id = ticket.Id },
            ticket);
    }

    private ActionResult<T> ToActionResult<T>(
        TicketResult<T> result) where T : class
    {
        return result.Status switch
        {
            TicketResultStatus.Success =>
                Ok(result.Value!),

            TicketResultStatus.InvalidInput =>
                Problem(
                    statusCode: StatusCodes.Status400BadRequest,
                    detail: result.Error),

            TicketResultStatus.Forbidden => Problem(
                    statusCode: StatusCodes.Status403Forbidden,
                    title: "Forbidden",
                    detail: result.Error),

            TicketResultStatus.NotFound =>
                Problem(
                    statusCode: StatusCodes.Status404NotFound,
                    detail: result.Error),

            TicketResultStatus.Conflict =>
                Problem(
                    statusCode: StatusCodes.Status409Conflict,
                    detail: result.Error),

            _ => throw new InvalidOperationException(
                $"Unsupported ticket result: {result.Status}")
        };
    }
}