# Prompt de contexto para Gemini — Proyecto NexusAI

> **Cambio de estrategia vigente:** el chat utiliza ahora la estructura de v0 como base: lateral izquierdo permanente de 265px, topbar de 70px, historial agrupado/buscable y editor con base de conocimiento/envío integrados. La antigua navegación horizontal ya no existe. No recuperar el lateral exclusivamente bajo demanda descrito en el contexto anterior. Consultar `Docs/CHAT_LAYOUT_V0.md` y `wwwroot/css/chat-v0.css`. Las acciones de valorar/regenerar no tienen soporte real y se muestran deshabilitadas.

> Estado vigente del frontend: integración visual del ZIP estático de v0 sobre la SPA original, sin frameworks ni cambios de backend. Pantalla completa sin marco exterior, Inter, superficies claras, acento violeta, bienvenida lavanda con ilustración local optimizada y FAQs activas reales. Tema oscuro mediante tokens; solo la preferencia visual `nexus_ui_theme` se persiste. Login renovado en su diálogo original; no existe formulario de registro ni se importó el registro simulado del ZIP. Conversaciones bajo demanda, separadas por modo e identidad. Solo Admin dispone de CRUD, registros locales, CSV y ajustes. Se conserva JWT en memoria, Marked + DOMPurify, Fuse.js, API real y demo explícita original. No hay gestión de usuarios ni métricas globales. Ver `design-system/nexusai/MASTER.md`, `Docs/INTERFAZ_Y_PRUEBAS.md` y `Docs/INTEGRACION_VISUAL_V0.md`. Las descripciones históricas posteriores no deben revertir estas decisiones. Los prototipos Figma y videos fueron eliminados por solicitud del usuario.

> **Actualización 01/12/2026:** el backend ya envía al LLM los últimos seis intercambios de la misma sesión; `POST /api/chat/send` tiene rate limiting (20 solicitudes/minuto por IP, respuesta `429` con `Retry-After`); las credenciales reales ya no se guardan en `appsettings.json` y se exigen por variables de entorno o User Secrets. La IA real sigue pendiente de que el usuario configure una clave. Ver `Docs/API_ENDPOINTS.md` y `Docs/EJECUCION_REAL_LOCAL.md`.

Copia y pega todo el contenido de este archivo en Gemini antes de hacerle cualquier pregunta sobre el proyecto.

---

## 1. Tu rol

Actúa como **arquitecto de software senior, desarrollador .NET y asesor de proyecto formativo SENA (programa ADSO)**. Vas a trabajar conmigo sobre un proyecto ya construido. No inventes archivos, endpoints ni clases que no existan: si algo no está en este contexto, pregúntame antes de asumirlo.

## 2. Qué es el proyecto

**NexusAI — Chatbot Inteligente de Atención al Usuario.** Es un sistema web que atiende consultas de usuarios finales combinando dos cosas:

1. Una **base de conocimiento de preguntas frecuentes (FAQs)** administrable por un usuario con rol `Admin`.
2. Un **modelo de lenguaje (LLM)** que redacta respuestas naturales, de modo que el asistente no solo responde FAQs: también saluda, conversa y contesta preguntas generales.

Cada interacción (pregunta del usuario + respuesta del bot) queda auditada en base de datos con un `SessionId`, para poder reconstruir la conversación y exportarla.

El proyecto es entregable académico del **SENA, ficha 3413988, instructor Carlos Fabián Martínez Mora**, y debe estar soportado con un documento SRS en formato institucional, diagramas y repositorio en GitHub.

## 3. Stack tecnológico real (no supongas otro)

### Backend
- **.NET 8 / ASP.NET Core Web API** (`net8.0`), C# con `Nullable` e `ImplicitUsings` habilitados.
- **Entity Framework Core 8.0.10** — enfoque **Code First**, proveedor **PostgreSQL** (`Npgsql.EntityFrameworkCore.PostgreSQL`).
- **Migración EF** `20261120160314_InitialCreate` + `ApplicationDbContextModelSnapshot`, generada con `dotnet ef` para Npgsql.
- **JWT Bearer** — `Microsoft.AspNetCore.Authentication.JwtBearer` 8.0.10, tokens simétricos HMAC-SHA256, expiración configurable (120 min), `ClockSkew = TimeSpan.Zero`.
- **BCrypt.Net-Next 4.0.3** — hash de contraseñas (`BCrypt.HashPassword` / `Verify`).
- **Swashbuckle.AspNetCore 6.6.2** — Swagger UI con esquema de seguridad Bearer.
- **HttpClient tipado** vía `AddHttpClient<IAiIntegrationService, AiIntegrationService>` con **timeout de 30 s**.
- **CORS** política `AllowAll` (solo para desarrollo/demo).
- Inyección de dependencias con interfaces (`IAuthService`, `IFaqService`, `IAiIntegrationService`) y ciclo de vida `Scoped`.

### Frontend
- **HTML5 + CSS3 + JavaScript ES6 vanilla**, sin framework, sin bundler ni paso de compilación.
- **Sin Tailwind ni CDN**: el layout usa CSS semántico local en `wwwroot/css/chat-v0.css` y `wwwroot/css/styles.css`.
- **Design tokens vigentes**: canvas `#f8f9fc`, paper `#ffffff`, ink `#20212c`, acento violeta `#7051df`, tipografía **Inter** con fallback de sistema y monospace del sistema. Tema oscuro mediante tokens (`html[data-theme="dark"]`).
- **Layout v0**: sidebar permanente de 265px, topbar de 70px, composer con «Base de conocimiento» y Enviar integrados. En móvil el sidebar pasa a drawer con foco confinado.
- Servido como archivo estático desde `wwwroot` (`UseDefaultFiles()` + `UseStaticFiles()`), con `index.html` como raíz.
- **SPA híbrida**: si se sirve por HTTP contra la API usa `fetch('/api/...')`; el modo demo se elige explícitamente y no sustituye una autenticación real fallida.
- Librerías locales autorizadas: **Marked 18.2.1**, **DOMPurify 3.4.18** y **Fuse.js 7.1.0** en `wwwroot/vendor`, sin CDN.

### IA
- **Google Gemini 2.5 Flash** (`generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`) — proveedor por defecto.
- **OpenAI `gpt-4o-mini`** (`/v1/chat/completions`) como alternativa.
- **Pollinations** como *fallback* si no hay API key; el envío externo solo debe usarse con autorización y datos sintéticos.
- El backend envía las FAQs activas y los últimos **6 intercambios** de la misma sesión (máximo 12 mensajes) para mantener contexto conversacional.
- Parámetros de generación del backend: `temperature = 0.2`, `maxOutputTokens = 800`.
- `POST /api/chat/send` está limitado a **20 solicitudes por minuto por IP** (configurable en `RateLimiting:Chat`); al superarlo responde `429` con `Retry-After`.

### Infraestructura y herramientas
- **PostgreSQL 17** (contenedor `postgres:17` en Docker, o base gestionada en Supabase/Railway).
- **Git + GitHub** — repo `https://github.com/SantiagoSa564/chatbot-inteligente-net8`, ramas `main`, `dev`, `qa`.
- Script DDL/DML para PostgreSQL y carga en Supabase: `database/supabase/` (esquema, datos y verificación). `Data/database.sql` conserva el DDL histórico de SQL Server.
- Documentación: SRS en `.docx`, historias de usuario, casos de uso y diagramas. Los prototipos Figma y videos antiguos se eliminaron por decisión del usuario.

## 4. Estructura del repositorio

```
chatbot/
├── ChatbotApi.csproj
├── Program.cs                  → DI, JWT, rate limiting, seed
├── appsettings.json            → sin credenciales reales
├── compose.real.yml            → PostgreSQL 17 + API
├── deploy/Dockerfile
├── Controllers/
│   ├── AuthController.cs        → api/auth
│   ├── ChatController.cs        → api/chat
│   └── FaqsController.cs        → api/faqs
├── Services/
│   ├── Interfaces/  IAuthService.cs, IFaqService.cs, IAiIntegrationService.cs
│   └── Implementations/ AuthService.cs, FaqService.cs, AiIntegrationService.cs
├── DTOs/
│   ├── Auth/AuthDtos.cs    → RegisterDto, LoginDto, AuthResponseDto
│   ├── Chat/ChatDtos.cs    → ChatRequestDto, ChatResponseDto
│   └── Faqs/FaqDtos.cs     → RespuestaDto, FaqResponseDto, CreateFaqDto, UpdateFaqDto
├── Models/Entities/  Usuario.cs, Pregunta.cs, Respuesta.cs, Conversacion.cs
├── Data/
│   ├── ApplicationDbContext.cs
│   ├── DbInitializer.cs        → seed de usuarios y 5 FAQs
│   └── database.sql            → DDL + DML histórico de SQL Server
├── Migrations/  20261120160314_InitialCreate(.Designer).cs, ApplicationDbContextModelSnapshot.cs
├── database/supabase/          → esquema, datos y verificación para Supabase
├── scripts/                    → verificación HTTP real y navegador real
├── tests/                      → suite Playwright/Node con API simulada
├── wwwroot/
│   ├── index.html              → SPA (chat, ayuda, administración)
│   ├── css/chat-v0.css         → layout v0
│   ├── css/styles.css          → tokens + componentes compartidos
│   ├── js/app.js               → lógica SPA, CRUD, CSV, demo
│   └── vendor/                 → Marked, DOMPurify, Fuse.js locales
├── Docs/                       → SRS, API, ejecución, diagramas y capturas
└── design-system/nexusai/MASTER.md
```

## 5. Modelo de datos (4 entidades, Code First)

**`Usuarios`**
- `Id` int PK
- `Nombre` string(100) requerido
- `Email` string(150) requerido, único por regla de negocio (validación `EmailAddress`)
- `PasswordHash` string requerido (BCrypt)
- `Rol` string(20) → `"Admin"` | `"User"`
- `FechaCreacion` datetime (UTC)
- Navegación: 1 → N `Conversaciones`

**`Preguntas`**
- `Id` int PK
- `TextoPregunta` string(500) requerido
- `Categoria` string(100) requerido
- `EstadoActivo` bool (default `true`) — las inactivas no se usan como contexto ni se muestran al usuario
- Navegación: 1 → N `Respuestas`

**`Respuestas`**
- `Id` int PK
- `PreguntaId` int FK → `Preguntas.Id`
- `TextoRespuesta` string requerido
- `UltimaActualizacion` datetime
- Se usa la **primera respuesta** de cada pregunta como respuesta oficial.

**`Conversaciones`**
- `Id` int PK
- `SessionId` Guid requerido (agrupa los mensajes de una conversación)
- `UsuarioId` int **nullable** FK → `Usuarios.Id` (null = visitante anónimo)
- `PreguntaUsuario` string requerido
- `RespuestaBot` string requerido
- `Timestamp` datetime UTC
- Navegación opcional a `Usuario`

Relaciones: `Usuario (1) → (N) Conversacion`, `Pregunta (1) → (N) Respuesta`, `Conversacion.UsuarioId` con `ON DELETE` restrictivo/set null según migración.

## 6. API REST (endpoints reales)

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/api/auth/register` | anónimo | Registra usuario, hashea con BCrypt, devuelve `AuthResponseDto` con JWT. |
| POST | `/api/auth/login` | anónimo | Valida credenciales, devuelve `UsuarioId`, `Nombre`, `Email`, `Rol`, `Token`, `Expiracion`. |
| GET | `/api/faqs` | anónimo | Lista FAQs con sus respuestas (`FaqResponseDto`). |
| GET | `/api/faqs/{id:int}` | anónimo | Obtiene una FAQ o 404. |
| POST | `/api/faqs` | `Admin` | Crea pregunta + respuesta inicial. |
| PUT | `/api/faqs/{id:int}` | `Admin` | Actualiza pregunta, categoría, estado y texto de la respuesta. |
| DELETE | `/api/faqs/{id:int}` | `Admin` | Elimina la pregunta y sus respuestas. |
| POST | `/api/chat/send` | anónimo (`[AllowAnonymous]`) | Recibe `{ sessionId?, mensaje }`, recupera los últimos 6 intercambios de esa sesión, genera respuesta con RAG + LLM, guarda en `Conversaciones` y devuelve `ChatResponseDto`. Si no llega `sessionId`, el servidor genera un `Guid`. Si hay JWT válido, asocia `UsuarioId`. Limitado a 20 solicitudes/minuto por IP. |
| GET | `/api/chat/history/{sessionId:guid}` | anónimo | Historial cronológico de la sesión. |

Validaciones: Data Annotations (`[Required]`, `[EmailAddress]`, `[MaxLength]`), `ModelState` → 400. Errores de auth → 401/403. Rate limit del chat → 429 con `Retry-After`. Swagger en `/swagger` solo en Development.

## 7. Cómo funciona el motor de IA (RAG ligero)

1. `ChatController.SendMessage` valida el DTO, resuelve el `SessionId` y extrae `UsuarioId` del claim `NameIdentifier` si hay token.
2. Antes de llamar al proveedor, consulta en `Conversaciones` los últimos **6 intercambios** de la misma sesión (máximo 12 mensajes), ordenados cronológicamente, y los convierte en turnos `user` / `assistant`.
3. `AiIntegrationService.GenerateResponseAsync(mensaje, historial)` consulta `Preguntas` con `EstadoActivo == true` e `Include(Respuestas)` (con `AsNoTracking`).
4. Construye un **system prompt** en español que dice, en esencia: *"Eres NexusAI, asistente de atención al usuario; tono profesional, empático y conversacional. A) Responde con exactitud usando esta base oficial de FAQs: [...]. B) Conversa con naturalidad: saluda si te saludan, usa la base oficial para horarios/pagos/contraseñas/reembolsos/PQR, y para cultura general, tecnología, redacción o matemáticas responde de forma útil y al final recuerda que también ayudas con los servicios de atención. Responde siempre en español."*
5. Normaliza el historial (descarta vacíos, evita roles consecutivos, garantiza que empiece por el usuario y termina con el mensaje actual) y elige proveedor según `AiSettings`: `OpenAI` → `CallOpenAiApiAsync`; cualquier otro valor → `CallGeminiApiAsync`. Si `ApiKey` está vacía o es el placeholder `TU_API_KEY_DE_GEMINI_O_OPENAI` → `CallFreeFallbackLlmAsync` (Pollinations).
6. Manejo de errores: `HttpRequestException` → mensaje de intermitencia; `TaskCanceledException` → mensaje de timeout; `Exception` → mensaje genérico. Todo con `ILogger`.
7. El controlador guarda la fila en `Conversaciones` y responde el DTO.

Nota: **el backend sí envía historial de turnos previos al LLM**; el frontend de demo también mantiene su propio contexto local para el modo sin API.

## 8. Frontend (SPA)

Una sola página con navegación por vistas/hash, sin router ni framework:

1. **Chat** — shell v0 a pantalla completa: sidebar de 265px con historial agrupado (Hoy / Ayer / Anteriores), búsqueda local y cuenta; topbar de 70px; bienvenida lavanda con sugerencias de FAQs activas; mensajes en burbujas; composer con «Base de conocimiento» y Enviar integrados. `Enter` envía y `Shift+Enter` inserta salto; máximo 1500 caracteres; se evitan envíos duplicados y se conserva el texto si falla la API.
2. **Ayuda** — preguntas activas desplegables, búsqueda aproximada con Fuse.js y acción para llevar una pregunta al chat.
3. **Administración** (solo Admin) — `#admin-shell` con menú propio: Preguntas/respuestas (tabla, filtros, CRUD y confirmaciones), Registros locales (KPI, CSV y limpieza local) y Ajustes del servicio (modal de proveedor).
4. **Login** — diálogo original con JWT en memoria; no hay formulario de registro en la interfaz. «Volver al chat» conserva la sesión.

Comportamiento:
- Detecta la API con `GET /api/faqs`. Si responde, opera en modo API con `Authorization: Bearer`; si no, **no activa una demo silenciosa**: el usuario debe elegir «Usar demo local» explícitamente.
- La demo usa `localStorage` con prefijo `nexus_v3_`, separado por modo e identidad; incluye motor local de FAQs y proveedores externos solo con consentimiento.
- La única preferencia visual persistida es `nexus_ui_theme` (`light` o `dark`). Tokens, roles, JWT y claves no se guardan en `localStorage`.
- Login demo offline: `admin@chatbot.com / Admin123!` (Admin) y `usuario@chatbot.com / User123!` (User); solo funcionan en modo demo. En modo API se usa el login real contra el backend.
- Tema inicial según el sistema; el selector alterna claro/oscuro y respeta `prefers-reduced-motion`.
- Respuestas del asistente con Marked + DOMPurify y lista restringida; si falta el sanitizador, se muestra texto plano.

## 9. Seguridad

- Contraseñas **nunca** en texto plano: BCrypt con salt.
- JWT firmado con `JwtSettings:SecretKey` (mínimo 32 caracteres), issuer `ChatbotAtencionApi`, audience `ChatbotAtencionClients`, `ClockSkew = 0`.
- Claims: `NameIdentifier` (id), `Name`, `Email`, `Role`.
- `[Authorize(Roles = "Admin")]` solo en las mutaciones de FAQs; lectura y chat son públicos.
- El chat es anónimo por diseño (atención sin registro), pero si hay token se asocia al usuario.
- **Secretos fuera del repositorio:** `appsettings.json` deja vacíos `ConnectionStrings:DefaultConnection`, `JwtSettings:SecretKey` y `AiSettings:ApiKey`. La API falla al arrancar con un mensaje claro si faltan las variables de entorno o User Secrets.
- **Rate limiting:** `POST /api/chat/send` permite 20 solicitudes/minuto por IP; al superar el límite responde `429` con `Retry-After: 60`.
- **Historial al LLM:** se envían como máximo los últimos 6 intercambios de la misma sesión; no se mezclan sesiones.
- Riesgos conocidos: CORS `AllowAll` (solo desarrollo), redirección HTTPS sin puerto TLS configurado en local, ausencia de refresh tokens, paginación del historial y rate limiting específico para login/registro. La demo no sustituye la autenticación real.

## 10. Configuración y secretos

`appsettings.json` conserva solo valores no sensibles y los defaults:

```json
{
  "ConnectionStrings": { "DefaultConnection": "" },
  "JwtSettings": { "SecretKey": "", "Issuer": "ChatbotAtencionApi", "Audience": "ChatbotAtencionClients", "ExpirationInMinutes": 120 },
  "AiSettings": { "Provider": "Gemini", "ApiKey": "", "ApiUrl": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent" },
  "RateLimiting": { "Chat": { "PermitLimit": 20, "WindowSeconds": 60 } }
}
```

Variables de entorno admitidas (Docker/despliegue):

| Variable | Uso |
|---|---|
| `ConnectionStrings__DefaultConnection` | Cadena Npgsql de PostgreSQL. Obligatoria. |
| `JwtSettings__SecretKey` | Firma JWT de al menos 32 caracteres. Obligatoria. |
| `JwtSettings__Issuer` / `JwtSettings__Audience` | Emisor y audiencia. |
| `AiSettings__Provider` | `Gemini` u `OpenAI`. |
| `AiSettings__ApiUrl` | URL del endpoint del proveedor. |
| `AiSettings__ApiKey` | Clave del proveedor; vacía/placeholder activa Pollinations. |
| `RateLimiting__Chat__PermitLimit` | Solicitudes permitidas por ventana. |
| `RateLimiting__Chat__WindowSeconds` | Duración de la ventana en segundos. |

Para desarrollo local sin Docker se puede usar `dotnet user-secrets` (el proyecto ya tiene `UserSecretsId`) o un `appsettings.Development.json` ignorado por Git. No guardar secretos en `appsettings.json`.

Al arrancar, `Program.cs` ejecuta `DbInitializer.SeedAsync`, que hace `Database.MigrateAsync()` y siembra usuarios y 5 FAQs. Los errores de seed se registran en log y **no tumban la app**.

## 11. Puesta en marcha

Entorno de referencia (Docker Compose con PostgreSQL 17 y la API):

```
docker compose --env-file "$HOME/.config/nexusai/real.env" -f compose.real.yml up --build -d --wait
```

Abrir **http://localhost:5080**. El archivo externo `$HOME/.config/nexusai/real.env` debe contener los secretos locales (permisos `0600`, nunca en Git). La IA real solo se activa si se configura una clave válida.

Con SDK .NET 8 instalado, la alternativa local exige las mismas variables:

```
export ConnectionStrings__DefaultConnection="Host=localhost;Port=5432;Database=NexusAI;Username=...;Password=..."
export JwtSettings__SecretKey="una-clave-de-al-menos-32-caracteres"
dotnet restore
dotnet ef database update
dotnet run
# API:     https://localhost:7xxx
# Swagger: https://localhost:7xxx/swagger
# Frontend: https://localhost:7xxx/  (wwwroot/index.html)
```

Pruebas:

```
npm run test:real
npm run test:real:browser
npm test
```

Detalles y verificación real en `Docs/EJECUCION_REAL_LOCAL.md`.

Credenciales sembradas: `admin@chatbot.com / Admin123!` (Admin) y `usuario@chatbot.com / User123!` (User). Son de desarrollo; no usar en producción.

## 12. Requisitos del SRS (trazabilidad)

- **RF1** — Autenticación y registro de usuarios con roles (JWT + BCrypt).
- **RF2** — Gestión (CRUD) del directorio de preguntas frecuentes, restringida a Admin.
- **RF3** — Atención conversacional: el usuario envía un mensaje y recibe respuesta del asistente.
- **RF4** — Generación de respuestas con IA usando las FAQs activas como contexto (RAG ligero).
- **RF5** — Registro y consulta del historial de conversaciones por `SessionId`, con exportación CSV en el frontend.
- **RNF** — Seguridad de credenciales, separación por capas, disponibilidad del canal 24/7, usabilidad responsive, mantenibilidad (DI + DTOs), tiempo de respuesta del LLM, y persistencia en PostgreSQL.

## 13. Documentación y entregables existentes

- `Docs/SRS_NexusAI_BocetoOficial.docx` — SRS institucional (portada, objetivos, alcance, marco teórico, modelo de datos 3.2, RF/RNF, arquitectura, diagramas).
- `Docs/SRS_Completo_NexusAI.docx`, `Docs/SRS_HU_UC_NexusAI.md` — SRS extendido e historias de usuario/casos de uso.
- `Docs/UC_Casos_de_Uso_NexusAI.docx`, `Docs/HU_Historias_de_Usuario_NexusAI.docx`.
- `Docs/Diagramas/` — `diagrama_arquitectura.png`, `diagrama_mer.png`, `diagrama_casos_uso.png`, `diagrama_secuencia.png`.
- Los antiguos prototipos Figma, su plugin, capturas y videos ya no forman parte del proyecto, por limpieza autorizada.
- `design-system/nexusai/MASTER.md` — sistema de diseño.

## 14. Estado actual y limitaciones conocidas (sé honesto sobre esto)

- El proyecto **se ha compilado y ejecutado** con Docker (SDK .NET 8 dentro del contenedor). Pasaron **33/33** pruebas de interfaz, **20/20** verificaciones HTTP reales y el flujo Playwright real contra PostgreSQL 17.
- El **historial al LLM** y el **rate limiting** se implementaron y verificaron el 01/12/2026. El historial se comprobó con un proveedor simulado local: la segunda petición incluyó la pregunta y la respuesta anteriores. El límite del chat devolvió `429` con `Retry-After: 60` tras 20 solicitudes.
- Los secretos reales ya no están en `appsettings.json`; la API exige variables de entorno o User Secrets. El entorno Docker los toma de `$HOME/.config/nexusai/real.env`.
- El host no tiene SDK de .NET instalado: la compilación y `dotnet ef` se ejecutan en contenedores `mcr.microsoft.com/dotnet/sdk:8.0`.
- **La IA real sigue pendiente:** no se enviaron mensajes a Gemini/OpenAI. Sin clave, el servicio usaría Pollinations como respaldo; no se ha autorizado ese envío en las pruebas.
- **Despliegue público pendiente:** Railway no tiene un servicio activo; la base está preparada para Supabase.
- El frontend funciona en modo demo sin backend, lo cual puede enmascarar errores de integración.
- Pendientes técnicos: refresh tokens, paginación del historial, validación de unicidad de email a nivel de índice, rate limiting para login/registro, CORS restringido, TLS/producción y revisión manual ampliada de accesibilidad (Firefox/Safari, lector de pantalla, zoom real, teclado virtual).
- Pruebas automatizadas de navegador y HTTP ya existen; no hay proyecto de pruebas unitarias C# ni un proveedor LLM real en la suite.

## 15. Reglas para tus respuestas

1. Responde **en español**, técnico pero claro.
2. Si te pido código, entrégalo **completo y listo para pegar**, respetando nombres de clases, namespaces (`ChatbotApi.*`), rutas y estilo del proyecto.
3. Si te pido documentación, usa el formato SENA ADSO y mantén la numeración de RF/RNF existente.
4. Si una propuesta rompe la arquitectura por capas (Controller → Service → DbContext), dilo y ofrece la alternativa correcta.
5. Si falta información, **pregunta** en vez de inventar.
6. Cuando propongas cambios en base de datos, indica si requieren nueva migración EF y qué haría el `dotnet ef migrations add`.
7. No propongas migrar de stack (nada de Node, Python, React, etc.) salvo que yo lo pida explícitamente.

## 16. Lo que te voy a pedir

- Explicar el proyecto en una exposición o sustentación.
- Generar o corregir código del backend y del frontend.
- Redactar o ampliar secciones del SRS, historias de usuario y casos de uso.
- Diagnosticar errores de compilación, de EF Core, de JWT o de consumo del LLM.
- Proponer mejoras de seguridad, rendimiento y experiencia de usuario sin salir del stack actual.

Confirma que entendiste el contexto con un resumen de 5 líneas y espera mi primera pregunta.
