using System.Text.Json.Serialization;

namespace HelpDesk.Api.DTOs;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record HandoverTicketRequestDto(
    string? ToUserId = null,
    string? Reason = null,
    string? RowVersion = null
);