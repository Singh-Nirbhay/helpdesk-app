using System.Buffers.Binary;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace HelpDesk.Tests.Helpers;

internal sealed class TestRowVersionInterceptor
    : SaveChangesInterceptor
{
    private long _version;

    public override InterceptionResult<int> SavingChanges(
        DbContextEventData eventData,
        InterceptionResult<int> result)
    {
        GenerateRowVersions(eventData.Context);

        return result;
    }

    public override ValueTask<InterceptionResult<int>>
        SavingChangesAsync(
            DbContextEventData eventData,
            InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
    {
        GenerateRowVersions(eventData.Context);

        return ValueTask.FromResult(result);
    }

    private void GenerateRowVersions(DbContext? context)
    {
        if (context is null)
        {
            return;
        }

        var changedTickets = context.ChangeTracker
            .Entries<Ticket>()
            .Where(entry => entry.State is
                EntityState.Added or EntityState.Modified)
            .ToArray();

        foreach (var entry in changedTickets)
        {
            var version = entry.Property(t => t.RowVersion);

            version.CurrentValue = GenerateNextVersion();

            if (entry.State == EntityState.Modified)
            {
                version.IsModified = true;
            }
        }
    }

    private byte[] GenerateNextVersion()
    {
        var version = Interlocked.Increment(ref _version);

        var bytes = new byte[8];

        BinaryPrimitives.WriteInt64BigEndian(
            bytes, version);

        return bytes;
    }
}