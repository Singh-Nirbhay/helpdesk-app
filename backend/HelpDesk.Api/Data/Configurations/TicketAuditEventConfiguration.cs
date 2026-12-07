
using HelpDesk.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace HelpDesk.Api.Data.Configurations;

public class TicketAuditEventConfiguration
    : IEntityTypeConfiguration<TicketAuditEvent>
{
    public void Configure(
        EntityTypeBuilder<TicketAuditEvent> builder)
    {
        builder.ToTable("TicketAuditEvents");

        builder.HasKey(e => e.Id);

        // Property configurations

        builder.Property(e => e.EventType)
            .HasConversion<int>()
            .IsRequired();

        builder.Property(e => e.ActorUserId)
            .HasMaxLength(450)
            .IsRequired(false);

        builder.Property(e => e.ActorRole)
            .HasMaxLength(50);

        builder.Property(e => e.FieldName)
            .HasMaxLength(100);

        builder.Property(e => e.OldValue)
            .HasMaxLength(4000);

        builder.Property(e => e.NewValue)
            .HasMaxLength(4000);

        builder.Property(e => e.Note)
            .HasMaxLength(1000);

        builder.Property(e => e.IsPublic)
            .IsRequired();

        builder.Property(e => e.OccurredAt)
            .IsRequired();

        // Indexes

        builder.HasIndex(e => new
        {
            e.TicketId,
            e.OccurredAt,
            e.Id
        });

        // Relationships

        builder.HasOne(e => e.Ticket)
            .WithMany()
            .HasForeignKey(e => e.TicketId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(e => e.Actor)
            .WithMany()
            .HasForeignKey(e => e.ActorUserId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
