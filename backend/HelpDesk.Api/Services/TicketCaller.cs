namespace HelpDesk.Api.Services;

public sealed record TicketCaller(
    string UserId,
    string Role
);