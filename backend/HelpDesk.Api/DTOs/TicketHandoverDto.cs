namespace HelpDesk.Api.DTOs;

public sealed record TicketHandoverDto(
    long Id,

    string? FromUserId,
    string? FromUserName,

    string ToUserId,
    string ToUserName,

    string PerformedByUserId,
    string PerformedByUserName,

    string Reason,
    DateTimeOffset OccurredAt,

    TicketDetailDto Ticket
);