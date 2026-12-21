using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Tests.Helpers;

internal sealed class SqliteTicketDbContext : HelpDeskDbContext
{
    public SqliteTicketDbContext(
        DbContextOptions<HelpDeskDbContext> options)
        : base(options)
    {
    }

    protected override void OnModelCreating(
        ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Model.RemoveSequence(
            "TicketNumberSequence",
            "dbo");

        ConfigureTicketForSqlite(modelBuilder);

        ConfigureAuditEventForSqlite(modelBuilder);
    }

    private static void ConfigureTicketForSqlite(
        ModelBuilder modelBuilder)
    {
        var ticket = modelBuilder.Entity<Ticket>();

        ticket.Property(t => t.RowVersion)
            .IsRequired()
            .IsConcurrencyToken()
            .ValueGeneratedNever();

        ticket.Property(t => t.CreatedAt)
            .HasConversion(
                value => value.UtcTicks,
                value => new DateTimeOffset(
                    value, TimeSpan.Zero));

        ticket.Property(t => t.UpdatedAt)
            .HasConversion(
                value => value.UtcTicks,
                value => new DateTimeOffset(
                    value, TimeSpan.Zero));
    }

    private static void ConfigureAuditEventForSqlite(
        ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<TicketAuditEvent>()
            .Property(e => e.OccurredAt)
            .HasConversion(
                value => value.UtcTicks,
                value => new DateTimeOffset(
                    value, TimeSpan.Zero));
    }
}