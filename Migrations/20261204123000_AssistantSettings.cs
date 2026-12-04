using ChatbotApi.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ChatbotApi.Migrations;

[DbContext(typeof(ApplicationDbContext))]
[Migration("20261204123000_AssistantSettings")]
public sealed class AssistantSettings : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "AssistantSettings",
            columns: table => new
            {
                Id = table.Column<int>(type: "integer", nullable: false),
                Instructions = table.Column<string>(type: "character varying(1500)", maxLength: 1500, nullable: false)
            },
            constraints: table => table.PrimaryKey("PK_AssistantSettings", row => row.Id));
    }

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.DropTable("AssistantSettings");
}
