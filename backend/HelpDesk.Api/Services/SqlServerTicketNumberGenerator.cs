using HelpDesk.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Services;

public sealed class SqlServerTicketNumberGenerator
    : ITicketNumberGenerator
{
    private readonly HelpDeskDbContext _context;

    public SqlServerTicketNumberGenerator(
        HelpDeskDbContext context)
    {
        _context = context;
    }

    public async Task<string> GenerateAsync(
        CancellationToken cancellationToken)
    {
        var numbers = await _context.Database
            .SqlQueryRaw<int>(
                "SELECT NEXT VALUE FOR [dbo].[TicketNumberSequence] AS [Value]")
            .ToListAsync(cancellationToken);

        var number = numbers.Single();

        return FormattableString.Invariant($"HD-{number:D4}");
    }
}