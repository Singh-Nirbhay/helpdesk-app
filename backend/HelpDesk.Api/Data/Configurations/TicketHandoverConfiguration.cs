
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace HelpDesk.Api.Data.Configurations;

public class TicketHandoverConfiguration
    : IEntityTypeConfiguration<TicketHandover>
{
    public void Configure(
        EntityTypeBuilder<TicketHandover> builder)
    {
        builder.ToTable("TicketHandovers");

        builder.HasKey(h => h.Id);

        // Property configurations

        builder.Property(h => h.FromUserId)
            .HasMaxLength(450)
            .IsRequired(false);

        builder.Property(h => h.ToUserId)
            .HasMaxLength(450)
            .IsRequired();

        builder.Property(h => h.PerformedByUserId)
            .HasMaxLength(450)
            .IsRequired();

        builder.Property(h => h.Reason)
            .HasMaxLength(500)
            .IsRequired();

        builder.Property(h => h.OccurredAt)
            .IsRequired();

        // Indexes

        builder.HasIndex(h => new
        {
            h.TicketId,
            h.OccurredAt,
            h.Id
        });

        // Relationships

        builder.HasOne(h => h.Ticket)
            .WithMany()
            .HasForeignKey(h => h.TicketId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(h => h.FromUser)
            .WithMany()
            .HasForeignKey(h => h.FromUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(h => h.ToUser)
            .WithMany()
            .HasForeignKey(h => h.ToUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(h => h.PerformedBy)
            .WithMany()
            .HasForeignKey(h => h.PerformedByUserId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
