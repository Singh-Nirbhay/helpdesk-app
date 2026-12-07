using System.Text.Json.Serialization;
using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.DTOs;

public sealed record TicketAuditEventDto(
    long Id,
    int TicketId,

    [property: JsonConverter(
        typeof(JsonStringEnumConverter<TicketAuditEventType>))]
    TicketAuditEventType EventType,

    string? ActorName,
    string? ActorRole,
    string? FieldName,
    string? OldValue,
    string? NewValue,
    string? Note,
    bool IsPublic,
    DateTimeOffset OccurredAt
);