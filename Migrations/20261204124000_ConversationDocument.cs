using ChatbotApi.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ChatbotApi.Migrations;

[DbContext(typeof(ApplicationDbContext))]
[Migration("20261204124000_ConversationDocument")]
public sealed class ConversationDocument : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>("DocumentoId", "Conversaciones", type: "uuid", nullable: true);
        migrationBuilder.AddColumn<bool>("ConsultaDocumentos", "Conversaciones", type: "boolean", nullable: false, defaultValue: false);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("DocumentoId", "Conversaciones");
        migrationBuilder.DropColumn("ConsultaDocumentos", "Conversaciones");
    }
}
