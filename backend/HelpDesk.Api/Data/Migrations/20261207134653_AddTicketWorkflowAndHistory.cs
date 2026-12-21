using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HelpDesk.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddTicketWorkflowAndHistory : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {



            migrationBuilder.Sql(
                """
    -- Reject unexpected legacy status values.
    IF EXISTS
    (
        SELECT 1
        FROM [dbo].[Tickets]
        WHERE [Status] NOT IN (1, 2, 3, 4, 5)
    )
    BEGIN
        ;THROW 51000,
            'Unexpected legacy ticket status. Migration aborted.',
            1;
    END;

    -- Prevent collisions with the new Network category seed.
    IF EXISTS
    (
        SELECT 1
        FROM [dbo].[Categories]
        WHERE [Id] = 5 OR [Name] = N'Network'
    )
    BEGIN
        ;THROW 51001,
            'Network category seed conflicts with existing data.',
            1;
    END;

    -- Pending and legacy Resolved tickets return to active work.
    UPDATE [dbo].[Tickets]
    SET [Status] = 2
    WHERE [Status] IN (3, 4);
    """);



            migrationBuilder.AddColumn<int>(
                name: "ClosureType",
                table: "Tickets",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "HandoverCount",
                table: "Tickets",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "TicketAuditEvents",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    TicketId = table.Column<int>(type: "int", nullable: false),
                    EventType = table.Column<int>(type: "int", nullable: false),
                    ActorUserId = table.Column<string>(type: "nvarchar(450)", maxLength: 450, nullable: true),
                    ActorRole = table.Column<string>(type: "nvarchar(50)", maxLength: 50, nullable: true),
                    FieldName = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: true),
                    OldValue = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: true),
                    NewValue = table.Column<string>(type: "nvarchar(4000)", maxLength: 4000, nullable: true),
                    Note = table.Column<string>(type: "nvarchar(1000)", maxLength: 1000, nullable: true),
                    IsPublic = table.Column<bool>(type: "bit", nullable: false),
                    OccurredAt = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TicketAuditEvents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TicketAuditEvents_AspNetUsers_ActorUserId",
                        column: x => x.ActorUserId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_TicketAuditEvents_Tickets_TicketId",
                        column: x => x.TicketId,
                        principalTable: "Tickets",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "TicketHandovers",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    TicketId = table.Column<int>(type: "int", nullable: false),
                    FromUserId = table.Column<string>(type: "nvarchar(450)", maxLength: 450, nullable: true),
                    ToUserId = table.Column<string>(type: "nvarchar(450)", maxLength: 450, nullable: false),
                    PerformedByUserId = table.Column<string>(type: "nvarchar(450)", maxLength: 450, nullable: false),
                    Reason = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                    OccurredAt = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TicketHandovers", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TicketHandovers_AspNetUsers_FromUserId",
                        column: x => x.FromUserId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_TicketHandovers_AspNetUsers_PerformedByUserId",
                        column: x => x.PerformedByUserId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_TicketHandovers_AspNetUsers_ToUserId",
                        column: x => x.ToUserId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_TicketHandovers_Tickets_TicketId",
                        column: x => x.TicketId,
                        principalTable: "Tickets",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                table: "Categories",
                columns: new[] { "Id", "IsActive", "Name" },
                values: new object[] { 5, true, "Network" });


            migrationBuilder.AddCheckConstraint(
                name: "CK_Tickets_Status",
                table: "Tickets",
                sql: "[Status] IN (1, 2, 4, 5, 6)");

            migrationBuilder.CreateIndex(
                name: "IX_TicketAuditEvents_ActorUserId",
                table: "TicketAuditEvents",
                column: "ActorUserId");

            migrationBuilder.CreateIndex(
                name: "IX_TicketAuditEvents_TicketId_OccurredAt_Id",
                table: "TicketAuditEvents",
                columns: new[] { "TicketId", "OccurredAt", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_TicketHandovers_FromUserId",
                table: "TicketHandovers",
                column: "FromUserId");

            migrationBuilder.CreateIndex(
                name: "IX_TicketHandovers_PerformedByUserId",
                table: "TicketHandovers",
                column: "PerformedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_TicketHandovers_TicketId_OccurredAt_Id",
                table: "TicketHandovers",
                columns: new[] { "TicketId", "OccurredAt", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_TicketHandovers_ToUserId",
                table: "TicketHandovers",
                column: "ToUserId");


            migrationBuilder.Sql(
    """
    EXEC(N'
        ALTER TABLE [dbo].[Tickets]
        WITH CHECK ADD CONSTRAINT [CK_Tickets_ClosureType]
        CHECK (
            [ClosureType] IS NULL OR
            ([Status] = 5 AND [ClosureType] IN (1, 2))
        );
    ');

    EXEC(N'
        ALTER TABLE [dbo].[Tickets]
        WITH CHECK ADD CONSTRAINT [CK_Tickets_HandoverCount]
        CHECK ([HandoverCount] >= 0);
    ');
    """);

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            throw new System.NotSupportedException(
                "This migration is irreversible because legacy ticket statuses " +
                "were consolidated. Restore a pre-migration database backup " +
                "to return to the previous schema.");
        }
    }
}
