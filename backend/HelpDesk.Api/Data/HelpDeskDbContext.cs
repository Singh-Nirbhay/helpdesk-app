using HelpDesk.Api.Data.Entities;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace HelpDesk.Api.Data
{
    public class HelpDeskDbContext
        : IdentityDbContext<ApplicationUser>
    {
        public HelpDeskDbContext(
            DbContextOptions<HelpDeskDbContext> options
            ) : base(options)
        {

        }

        public DbSet<Ticket> Tickets => Set<Ticket>();

        public DbSet<Category> Categories => Set<Category>();

        public DbSet<Priority> Priorities => Set<Priority>();

        public DbSet<TicketAuditEvent> TicketAuditEvents => Set<TicketAuditEvent>();

        public DbSet<TicketHandover> TicketHandovers => Set<TicketHandover>();


        public override int SaveChanges(
            bool acceptAllChangesOnSuccess)
        {
            EnsureHistoryIsAppendOnly();

            return base.SaveChanges(acceptAllChangesOnSuccess);
        }

        public override Task<int> SaveChangesAsync(
            bool acceptAllChangesOnSuccess,
            CancellationToken cancellationToken = default)
        {
            EnsureHistoryIsAppendOnly();

            return base.SaveChangesAsync(
                acceptAllChangesOnSuccess,
                cancellationToken);
        }

        private void EnsureHistoryIsAppendOnly()
        {
            ChangeTracker.DetectChanges();

            var hasInvalidHistoryChanges = ChangeTracker
                .Entries()
                .Any(entry =>
                    (entry.Entity is TicketAuditEvent or TicketHandover)
                    && (entry.State is EntityState.Modified
                        or EntityState.Deleted));

            if (hasInvalidHistoryChanges)
            {
                throw new InvalidOperationException(
                    "Ticket audit events and handover records are append-only.");
            }
        }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.HasSequence<int>(
                    "TicketNumberSequence",
                    "dbo")
                .StartsAt(1)
                .IncrementsBy(1);

            modelBuilder.ApplyConfigurationsFromAssembly(
                typeof(HelpDeskDbContext).Assembly);
        }
    }
}
