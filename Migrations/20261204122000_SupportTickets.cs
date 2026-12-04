using ChatbotApi.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ChatbotApi.Migrations;

[DbContext(typeof(ApplicationDbContext))]
[Migration("20261204122000_SupportTickets")]
public sealed class SupportTickets : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE TABLE "SupportTickets" (
                "Id" uuid PRIMARY KEY,
                "OwnerId" integer NOT NULL REFERENCES "Usuarios" ("Id") ON DELETE CASCADE,
                "Message" varchar(1500) NOT NULL,
                "Reply" varchar(3000) NULL,
                "CreatedAt" timestamptz NOT NULL,
                "RepliedAt" timestamptz NULL,
                "ReadAt" timestamptz NULL
            );
            CREATE INDEX "IX_SupportTickets_OwnerId" ON "SupportTickets" ("OwnerId");
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.DropTable("SupportTickets");
}
