using System.Text.Json.Serialization;
using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.DTOs;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public record CreateTicketRequestDto(
    string Title,
    string Description,
    int CategoryId,
    int PriorityId
);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public record UpdateTicketRequestDto(
    string? Title = null,
    string? Description = null,
    int? CategoryId = null,
    int? PriorityId = null,
    TicketStatus? Status = null,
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
    DateTimeOffset UpdatedAt,
    ClosureType? ClosureType,
    int HandoverCount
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
    string RowVersion,
    ClosureType? ClosureType,
    int HandoverCount
);