namespace HelpDesk.Api.Services;

public interface ITicketNumberGenerator
{
    Task<string> GenerateAsync(
        CancellationToken cancellationToken);
}