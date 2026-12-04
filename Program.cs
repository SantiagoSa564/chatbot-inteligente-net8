using System.Text;
using System.Threading.RateLimiting;
using ChatbotApi.Data;
using ChatbotApi.Services.Implementations;
using ChatbotApi.Services.Interfaces;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);

// 1. Configurar DbContext con PostgreSQL.
// La cadena de conexión se toma de appsettings.Development.json, User Secrets
// o de la variable de entorno ConnectionStrings__DefaultConnection.
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "Configure ConnectionStrings:DefaultConnection mediante " +
        "ConnectionStrings__DefaultConnection o User Secrets. " +
        "No se incluyen credenciales reales en appsettings.json.");
}

builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseNpgsql(connectionString));
builder.Services.AddHealthChecks().AddCheck<DatabaseReadiness>("postgresql");

// 2. Registrar Servicios de Dominio e Integración (Inyección de Dependencias)
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<IFaqService, FaqService>();
builder.Services.AddSingleton<ApiActivity>();

// Registrar HttpClient tipado para AiIntegrationService con timeout de 45 segundos.
// El respaldo tiene su propio límite de 20 s para no superar el timeout del cliente web.
builder.Services.AddHttpClient<IAiIntegrationService, AiIntegrationService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(45);
}).RedactLoggedHeaders(new[] { "x-goog-api-key", "Authorization" });

// 3. Configurar Autenticación JWT.
// El secreto debe venir de JwtSettings__SecretKey o User Secrets, nunca del repositorio.
var jwtSettings = builder.Configuration.GetSection("JwtSettings");
var secretKey = jwtSettings["SecretKey"];
if (string.IsNullOrWhiteSpace(secretKey) || secretKey.Length < 32)
{
    throw new InvalidOperationException(
        "Configure JwtSettings:SecretKey con al menos 32 caracteres mediante " +
        "JwtSettings__SecretKey o User Secrets.");
}

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ValidIssuer = jwtSettings["Issuer"],
        ValidAudience = jwtSettings["Audience"],
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secretKey)),
        ClockSkew = TimeSpan.Zero
    };
});

builder.Services.AddAuthorization();

// 3.1. Limitar las solicitudes al chat por IP para evitar abuso o bucles.
var chatPermitLimit = builder.Configuration.GetValue("RateLimiting:Chat:PermitLimit", 20);
var chatWindowSeconds = builder.Configuration.GetValue("RateLimiting:Chat:WindowSeconds", 60);

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("chat", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = chatPermitLimit,
                Window = TimeSpan.FromSeconds(chatWindowSeconds),
                QueueLimit = 0,
                AutoReplenishment = true
            }));

    options.OnRejected = async (context, cancellationToken) =>
    {
        context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        context.HttpContext.Response.Headers.RetryAfter = chatWindowSeconds.ToString();
        context.HttpContext.Response.ContentType = "application/json; charset=utf-8";
        await context.HttpContext.Response.WriteAsJsonAsync(new
        {
            mensaje = "Demasiadas solicitudes al chat. Espere unos segundos antes de volver a intentarlo."
        }, cancellationToken);
    };
});

// 4. Configurar Controladores y CORS
builder.Services.AddControllers();
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAll", policy =>
    {
        policy.AllowAnyOrigin()
              .AllowAnyMethod()
              .AllowAnyHeader();
    });
});

// 5. Configurar Swagger/OpenAPI con soporte para Bearer JWT
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Chatbot Inteligente de Atención al Usuario API",
        Version = "v1",
        Description = "API REST en .NET 8 para gestión de FAQs, Usuarios y Asistente Virtual con IA (LLM)."
    });

    var securityScheme = new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Description = "Ingrese el token JWT en el formato: Bearer {token}",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        Reference = new OpenApiReference
        {
            Type = ReferenceType.SecurityScheme,
            Id = "Bearer"
        }
    };

    c.AddSecurityDefinition("Bearer", securityScheme);
    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        { securityScheme, Array.Empty<string>() }
    });
});

var app = builder.Build();

// 6. Ejecutar Data Seeder al iniciar la aplicación
using (var scope = app.Services.CreateScope())
{
    var context = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
    await DbInitializer.SeedAsync(context, app.Environment, app.Configuration);
}

// 7. Pipeline de Middleware HTTP
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseHttpsRedirection();
app.UseCors("AllowAll");

// Servir el Frontend estático desde wwwroot/index.html en la raíz "/"
app.UseDefaultFiles();
app.UseStaticFiles();

var activity = app.Services.GetRequiredService<ApiActivity>();
app.Use(async (context, next) =>
{
    if (!context.Request.Path.StartsWithSegments("/api"))
    {
        await next(context);
        return;
    }
    try
    {
        await next(context);
        activity.Record(context.Response.StatusCode);
    }
    catch (Exception) when (!context.RequestAborted.IsCancellationRequested)
    {
        activity.Record(StatusCodes.Status500InternalServerError);
        throw;
    }
});

app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapControllers();
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    ResponseWriter = (context, report) => context.Response.WriteAsJsonAsync(new { status = report.Status.ToString() })
});

app.Run();

sealed class DatabaseReadiness(ApplicationDbContext context) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext check, CancellationToken cancellationToken = default)
        => await context.Database.CanConnectAsync(cancellationToken)
            ? HealthCheckResult.Healthy()
            : HealthCheckResult.Unhealthy();
}
