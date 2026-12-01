using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.DTOs;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public record CreateTicketRequestDto(
    [Required]
    [StringLength(200)]
    string Title,

    [Required]
    [StringLength(4000)]
    string Description,

    [Range(1, int.MaxValue)]
    int CategoryId,

    [Range(1, int.MaxValue)]
    int PriorityId
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public record UpdateTicketRequestDto(
    [StringLength(200, MinimumLength = 1)]
    string? Title = null,

    [StringLength(4000, MinimumLength = 1)]
    string? Description = null,

    [Range(1, int.MaxValue)]
    int? CategoryId = null,

    [Range(1, int.MaxValue)]
    int? PriorityId = null,

    [EnumDataType(typeof(TicketStatus))]
    TicketStatus? Status = null,

    [StringLength(450, MinimumLength = 1)]
    string? AssignedToId = null,

    [Required]
    [StringLength(12, MinimumLength = 12)]
    string? RowVersion = null
);

public record TicketListItemDto(
    int Id,
    string TicketNumber,
    string Title,
    string CategoryName,
    string PriorityName,
    TicketStatus Status,
    string CreatedByName,
    string? AssignedToName,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt
);

public record TicketDetailDto(
    int Id,
    string TicketNumber,
    string Title,
    string CategoryName,
    string PriorityName,
    TicketStatus Status,
    string CreatedByName,
    string? AssignedToName,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    string Description,
    int CategoryId,
    int PriorityId,
    string CreatedById,
    string? AssignedToId,
    string RowVersion
);