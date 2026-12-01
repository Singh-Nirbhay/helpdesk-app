using HelpDesk.Api.Constants;
using HelpDesk.Api.DTOs;
using HelpDesk.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HelpDesk.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class LookupsController : ControllerBase
{
    private readonly ILookupService _lookupService;

    public LookupsController(ILookupService lookupService)
    {
        _lookupService = lookupService;
    }

    [HttpGet]
    public async Task<ActionResult<LookupsResponseDto>> Get(
        CancellationToken cancellationToken)
    {
        var lookups = await _lookupService
            .GetLookupsAsync(cancellationToken);

        return Ok(lookups);
    }


    [HttpGet("assignees")]
    [Authorize(Roles =
    $"{AppRoles.Agent},{AppRoles.Manager},{AppRoles.Admin}")]
    [ResponseCache(
    NoStore = true,
    Location = ResponseCacheLocation.None)]
    [ProducesResponseType(
    typeof(IReadOnlyList<AssigneeLookupItemDto>),
    StatusCodes.Status200OK)]
    [ProducesResponseType(
    typeof(void),
    StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(
    typeof(void),
    StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<IReadOnlyList<AssigneeLookupItemDto>>>
    GetAssignees(CancellationToken cancellationToken)
    {
        var assignees = await _lookupService
            .GetAssigneesAsync(cancellationToken);

        return Ok(assignees);
    }
}