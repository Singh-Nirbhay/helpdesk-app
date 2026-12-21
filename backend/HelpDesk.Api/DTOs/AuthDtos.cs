using System.Text.Json.Serialization;

namespace HelpDesk.Api.DTOs;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public record RegisterRequestDto(
    string FullName,
    string Email,
    string Password
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public record LoginRequestDto(
    string Email,
    string Password
);

public record AuthResponseDto(
    string AccessToken,
    DateTimeOffset ExpiresAtUtc,
    string Email,
    string FullName,
    string Role,
    string UserId
);

public record CurrentUserDto(
    string Id,
    string Email,
    string Role
);