# Sprint 2 · Backend funcional y base de datos

Estado: **cumplido en el entorno local**. Fecha de verificación: **24/11/2026**.

> **Actualización 01/12/2026:** después de este cierre se añadieron el envío de los últimos seis intercambios al LLM, rate limiting del chat (`429` + `Retry-After`), configuración de secretos por variables de entorno/User Secrets y una nueva validación Docker. El Sprint 2 sigue cumplido; los detalles actuales están en `Docs/API_ENDPOINTS.md` y `Docs/EJECUCION_REAL_LOCAL.md`.

Cada requisito del Sprint 2 se relaciona abajo con su implementación y con una evidencia que se puede reproducir. No se incluyen funcionalidades simuladas: lo que no existe (por ejemplo, eliminar usuarios) se declara como ausencia.

## Resumen

| Requisito | Estado | Dónde está | Evidencia |
|---|---|---|---|
| Base de datos creada | ✅ | PostgreSQL 17 + EF Core 8.0.10 (Npgsql) | Migración aplicada, 4 tablas, datos del seeder |
| API REST implementada | ✅ | `Controllers/` + `Services/` | 9 endpoints JSON en 3 controladores |
| Autenticación | ✅ | JWT Bearer HMAC-SHA256 + BCrypt | Login 200/401, registro 201/409 |
| Autorización | ✅ | Roles `Admin` / `User` | 401 sin token y 403 con rol User |
| Operaciones CRUD | ✅ | `/api/faqs` (completo) | POST 201, GET 200, PUT 200, DELETE 204 |
| Documentación de endpoints | ✅ | `Docs/API_ENDPOINTS.md` + Swagger | Swagger UI y OpenAPI JSON responden 200 |
| Backend funcional | ✅ | `http://localhost:5080` | 20/20 HTTP reales + 33/33 suite + navegador real |

## 1. Base de datos creada

**Motor:** PostgreSQL 17 (contenedor `postgres:17`). Se migró desde SQL Server para poder desplegar en Supabase/Railway sin cambiar los contratos.

| Elemento | Detalle |
|---|---|
| Cadena de conexión | `ConnectionStrings:DefaultConnection` (formato Npgsql) |
| Migración EF | `Migrations/20261120160314_InitialCreate.cs` |
| Modelo | `Data/ApplicationDbContext.cs` |
| Datos iniciales | `Data/DbInitializer.cs` (2 usuarios, 5 preguntas, 5 respuestas) |
| Script para Supabase | `database/supabase/01_esquema.sql`, `02_datos.sql`, `03_verificacion.sql` |
| Diagrama | `Docs/Diagramas/diagrama_mer.png` |

**Tablas**

| Tabla | Relación |
|---|---|
| `Usuarios` | 1 → N `Conversaciones` |
| `Preguntas` | 1 → N `Respuestas` (`ON DELETE CASCADE`) |
| `Respuestas` | N → 1 `Preguntas` |
| `Conversaciones` | N → 1 `Usuarios` (`ON DELETE SET NULL`) |

**Evidencia (comando real)**

```sh
docker compose --env-file "$HOME/.config/nexusai/real.env" -f compose.real.yml exec -T db \
  psql -U nexusai -d NexusAI_Real_Dev -c '\dt'
```

Resultado: `Usuarios`, `Preguntas`, `Respuestas`, `Conversaciones`, `__EFMigrationsHistory`.

La migración figura aplicada como `20261120160314_InitialCreate`, versión `8.0.10`. Los conteos de estructura y del seeder se comprueban con `database/supabase/03_verificacion.sql`. El paquete de Supabase se validó además sobre un PostgreSQL 17 limpio: cargó, la API sirvió las 5 FAQs y el login de Admin respondió `200` sin duplicar el seeder.

> En la base local pueden aparecer usuarios `@example.test` y conversaciones de prueba: son residuos de las suites automáticas, no parte del seeder.

## 2. API REST implementada

**Framework:** ASP.NET Core 8 Web API, controladores con `[ApiController]`, DTO de entrada/salida y respuestas JSON.

| # | Método | Ruta | Autorización |
|---|---|---|---|
| 1 | `POST` | `/api/auth/register` | Público |
| 2 | `POST` | `/api/auth/login` | Público |
| 3 | `GET` | `/api/faqs` | Público (solo activas para no-Admin) |
| 4 | `GET` | `/api/faqs/{id}` | Público |
| 5 | `POST` | `/api/faqs` | `Admin` |
| 6 | `PUT` | `/api/faqs/{id}` | `Admin` |
| 7 | `DELETE` | `/api/faqs/{id}` | `Admin` |
| 8 | `POST` | `/api/chat/send` | Público, JWT opcional |
| 9 | `GET` | `/api/chat/history/{sessionId}` | Público |

**Capas**

```text
Controllers/   → AuthController, FaqsController, ChatController
DTOs/          → Auth, Faqs, Chat
Services/      → Interfaces + Implementations (Auth, Faq, Chat, Ai)
Data/          → ApplicationDbContext + DbInitializer
Models/        → Usuarios, Preguntas, Respuestas, Conversaciones
```

**Evidencia**

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5080/api/faqs   # 200
curl -s http://localhost:5080/swagger/v1/swagger.json | python3 -m json.tool
```

## 3. Autenticación

| Aspecto | Implementación |
|---|---|
| Esquema | JWT Bearer, firma simétrica **HMAC-SHA256** |
| Vigencia | 120 minutos (`JwtSettings:ExpirationInMinutes`), `ClockSkew = 0` |
| Emisor / audiencia | `ChatbotAtencionApi` / `ChatbotAtencionClients` |
| Contraseñas | **BCrypt.Net-Next 4.0.3** (`HashPassword` / `Verify`) |
| Claims | `NameIdentifier` (usuario), `Email`, `Role` |
| Registro | Correo único, se normaliza a minúsculas, `Rol` forzado a `User` |
| Almacenamiento en el cliente | Token solo en memoria; no se guarda en `localStorage` |

**Evidencia (pruebas reales)**

```text
PASS POST /api/auth/login → 401          (credenciales incorrectas)
PASS POST /api/auth/login → 200          (Admin)
PASS POST /api/auth/register → 201       (alta con token)
PASS POST /api/auth/register → 409       (correo duplicado)
```

## 4. Autorización

| Rol | Cómo se obtiene | Alcance |
|---|---|---|
| Visitante | Sin token | FAQs activas, chat, historial por `SessionId` |
| `User` | Registro público | Igual que visitante; su chat se asocia a su `UsuarioId` |
| `Admin` | Solo seeder / provisión manual | Todo lo anterior + CRUD de FAQs |

Reglas aplicadas en el servidor con `[Authorize(Roles = "Admin")]`:

- Sin token o token inválido → **401**.
- Token válido con rol `User` → **403**.
- El registro público no permite escalar a `Admin` aunque el cuerpo envíe `"rol": "Admin"`.

**Evidencia (pruebas reales)**

```text
PASS POST /api/faqs → 401     (anónimo)
PASS POST /api/faqs → 403     (rol User)
PASS POST /api/faqs → 201     (Admin)
PASS GET  /api/faqs → 200     (inactivas ocultas para visitante/User)
```

## 5. Operaciones CRUD

| Entidad | Create | Read | Update | Delete |
|---|---|---|---|---|
| **Preguntas / Respuestas** | `POST /api/faqs` | `GET /api/faqs`, `GET /api/faqs/{id}` | `PUT /api/faqs/{id}` | `DELETE /api/faqs/{id}` |
| Usuarios | `POST /api/auth/register` | Perfil devuelto por login | — sin endpoint — | — sin endpoint — |
| Conversaciones | `POST /api/chat/send` | `GET /api/chat/history/{sessionId}` | — sin endpoint — | — sin endpoint — |

El CRUD completo se cumple sobre **Preguntas/Respuestas**, que es la entidad administrable del proyecto. Las operaciones inexistentes para Usuarios y Conversaciones no se simulan ni se anuncian en la interfaz.

**Evidencia (pruebas reales)**

```text
PASS POST   /api/faqs     → 201
PASS GET    /api/faqs/8   → 404   (antes de crear)
PASS PUT    /api/faqs/8   → 200
PASS GET    /api/faqs/8   → 200   (cambio persistido)
PASS DELETE /api/faqs/8   → 204
PASS GET    /api/faqs/8   → 404   (después de borrar)
```

## 6. Documentación de endpoints

| Recurso | Ubicación |
|---|---|
| Guía completa (auth, roles, cuerpos, códigos, ejemplos `curl`, modelo de datos, cobertura CRUD) | `Docs/API_ENDPOINTS.md` |
| Swagger UI | `http://localhost:5080/swagger` |
| OpenAPI JSON | `http://localhost:5080/swagger/v1/swagger.json` |
| Pruebas reproducibles | `scripts/verify-real.cjs`, `scripts/verify-browser-real.cjs` |

Swagger incluye el esquema de seguridad **Bearer** para autorizar desde la interfaz. La guía en Markdown documenta además el comportamiento por rol y los códigos de error.

## 7. Backend funcional

**Reproducir**

```sh
docker compose --env-file "$HOME/.config/nexusai/real.env" -f compose.real.yml up --build -d --wait
npm run test:real
npm run test:real:browser
npm test
```

**Resultados de la verificación del 24/11/2026**

| Comprobación | Resultado |
|---|---|
| Compilación .NET 8 + Npgsql 8.0.10 en Docker | Correcta, 0 advertencias |
| PostgreSQL 17 | Healthy |
| Migración automática al arrancar | Aplicada |
| `GET /api/faqs` | `200` con las 5 FAQs |
| Swagger UI / OpenAPI | `200` |
| `npm run test:real` | **20/20** |
| `npm run test:real:browser` | **Aprobado** (login, JWT en memoria, CRUD) |
| `npm test` | **33/33** |

Detalle ampliado en `Docs/EJECUCION_REAL_LOCAL.md`.

## 8. Alcance y pendientes

Incluido y comprobado:

- Base de datos PostgreSQL creada y migrada.
- API REST con 9 endpoints.
- Autenticación JWT y autorización por roles.
- CRUD de FAQs con validación, persistencia y control de acceso.
- Documentación de endpoints y Swagger.
- Suite automatizada que demuestra el funcionamiento real.

Fuera del alcance de este Sprint:

- **Proveedor de IA real:** no configurado por decisión del usuario; no se envían mensajes a Gemini/OpenAI. El endpoint de chat existe y valida, pero la respuesta del proveedor externo no se declara probada.
- **URL pública:** el código está en `main` y la base en Supabase, pero el servicio de Railway no tiene un despliegue activo (`404 Application not found` es respuesta de Railway, no de la API). El Sprint 2 no exige nube: el backend funcional y la base se demuestran en local.
- **Actualización/eliminación de usuarios y conversaciones:** no existen en el diseño original.

## 9. Cómo demostrarlo

1. Arrancar el stack (comando de la sección 7).
2. Abrir `http://localhost:5080` e iniciar sesión con `admin@chatbot.com` / `Admin123!`.
3. Abrir `http://localhost:5080/swagger` y ejecutar los endpoints.
4. Mostrar la base con `03_verificacion.sql` o `psql`.
5. Ejecutar `npm run test:real` y mostrar `20 checks passed`.
6. Enseñar `Docs/API_ENDPOINTS.md` como documentación de endpoints.
