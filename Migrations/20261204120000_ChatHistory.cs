using ChatbotApi.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ChatbotApi.Migrations;

[DbContext(typeof(ApplicationDbContext))]
[Migration("20261204120000_ChatHistory")]
public sealed class ChatHistory : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "ValoracionPositiva", table: "Conversaciones", type: "boolean", nullable: true);

        migrationBuilder.CreateTable(
            name: "ChatSessions",
            columns: table => new
            {
                UsuarioId = table.Column<int>(type: "integer", nullable: false),
                SessionId = table.Column<Guid>(type: "uuid", nullable: false),
                Title = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                Favorite = table.Column<bool>(type: "boolean", nullable: false),
                Archived = table.Column<bool>(type: "boolean", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ChatSessions", row => new { row.UsuarioId, row.SessionId });
                table.ForeignKey("FK_ChatSessions_Usuarios_UsuarioId", row => row.UsuarioId,
                    "Usuarios", "Id", onDelete: ReferentialAction.Cascade);
            });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("ChatSessions");
        migrationBuilder.DropColumn("ValoracionPositiva", "Conversaciones");
    }
}
