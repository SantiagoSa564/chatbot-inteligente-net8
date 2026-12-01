# Documentación de endpoints · NexusAI API

API REST en **.NET 8 / ASP.NET Core** con **Entity Framework Core 8 + PostgreSQL (Npgsql)**.

| Dato | Valor |
|---|---|
| URL local | `http://localhost:5080` |
| Swagger UI (solo `Development`) | `http://localhost:5080/swagger` |
| OpenAPI JSON | `http://localhost:5080/swagger/v1/swagger.json` |
| Formato | `application/json; charset=utf-8` |
| Fechas | ISO 8601 en UTC, por ejemplo `2026-11-24T15:04:05.123Z` |
| CORS | `AllowAnyOrigin / AllowAnyMethod / AllowAnyHeader` |

## Autenticación y autorización

- Esquema: **JWT Bearer** (HMAC-SHA256). Vigencia: **120 minutos** (`JwtSettings:ExpirationInMinutes`), sin tolerancia de reloj.
- Cabecera en cada petición protegida:

```http
Authorization: Bearer <token>
```

- Roles:

| Rol | Cómo se obtiene | Permisos |
|---|---|---|
| **Visitante** (anónimo) | Sin token | Consultar FAQs activas e historial propio por `SessionId`; enviar mensajes al chat |
| **User** | `POST /api/auth/register` | Lo anterior, más que sus mensajes quedan asociados a su `UsuarioId` |
| **Admin** | Solo por seeder (`admin@chatbot.com`) | Todo lo de User + CRUD completo de FAQs |

El registro público **siempre** asigna `User`; enviar `"rol": "Admin"` en el cuerpo no escala privilegios.

Respuestas de autorización:

| Código | Significado |
|---|---|
| `401 Unauthorized` | Falta el token, está vencido o la firma no es válida |
| `403 Forbidden` | Token válido, pero el rol no permite la operación |

## Resumen de endpoints

| # | Método | Ruta | Autorización | Éxito | Errores documentados |
|---|---|---|---|---|---|
| 1 | `POST` | `/api/auth/register` | Público | `201` | `400`, `409` |
| 2 | `POST` | `/api/auth/login` | Público | `200` | `400`, `401` |
| 3 | `GET` | `/api/faqs` | Público | `200` | — |
| 4 | `GET` | `/api/faqs/{id}` | Público | `200` | `404` |
| 5 | `POST` | `/api/faqs` | **Admin** | `201` | `400`, `401`, `403` |
| 6 | `PUT` | `/api/faqs/{id}` | **Admin** | `200` | `400`, `401`, `403`, `404` |
| 7 | `DELETE` | `/api/faqs/{id}` | **Admin** | `204` | `401`, `403`, `404` |
| 8 | `POST` | `/api/chat/send` | Público (JWT opcional) | `200` | `400`, `429` |
| 9 | `GET` | `/api/chat/history/{sessionId}` | Público | `200` | — |

> **Rate limiting:** el chat permite 20 solicitudes por minuto por IP en la configuración por defecto. Al superar el límite responde `429` con `Retry-After` (segundos). Se ajusta con `RateLimiting__Chat__PermitLimit` y `RateLimiting__Chat__WindowSeconds`.
>
> **Configuración sensible:** la cadena de conexión, el secreto JWT y la clave de IA se reciben por variables de entorno o User Secrets; `appsettings.json` no contiene credenciales reales.

---

## 1. `POST /api/auth/register`

Registra un usuario y devuelve su token.

**Cuerpo**

| Campo | Tipo | Obligatorio | Reglas |
|---|---|---|---|
| `nombre` | string | Sí | Máx. 100 |
| `email` | string | Sí | Formato de correo, máx. 150, se normaliza a minúsculas |
| `password` | string | Sí | Mín. 6 caracteres |
| `rol` | string | No | Se acepta por compatibilidad, pero **se ignora**: siempre `User` |

```json
{
  "nombre": "Ana Torres",
  "email": "ana@example.com",
  "password": "ClaveSegura123"
}
```

**Respuesta `201 Created`**

```json
{
  "usuarioId": 5,
  "nombre": "Ana Torres",
  "email": "ana@example.com",
  "rol": "User",
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "expiracion": "2026-11-24T18:30:00Z"
}
```

| Código | Caso |
|---|---|
| `400` | Datos inválidos (falta un campo, correo mal formado, contraseña corta) |
| `409` | El correo ya está registrado |

---

## 2. `POST /api/auth/login`

**Cuerpo**

```json
{
  "email": "admin@chatbot.com",
  "password": "Admin123!"
}
```

**Respuesta `200 OK`**: mismo objeto `AuthResponseDto` que el registro.

| Código | Caso |
|---|---|
| `400` | Correo o contraseña ausentes o con formato inválido |
| `401` | Credenciales incorrectas |

Cuentas del seeder (solo desarrollo):

| Correo | Contraseña | Rol |
|---|---|---|
| `admin@chatbot.com` | `Admin123!` | Admin |
| `usuario@chatbot.com` | `User123!` | User |

---

## 3. `GET /api/faqs`

Lista preguntas frecuentes con sus respuestas.

| Parámetro | Tipo | Por defecto | Descripción |
|---|---|---|---|
| `onlyActive` | bool (query) | `false` | Si es `true`, devuelve solo activas |

Comportamiento por rol:

- **Visitante / User**: siempre recibe **solo activas**, aunque envíe `onlyActive=false`.
- **Admin**: `false` devuelve todas (activas e inactivas); `true` solo activas.

**Respuesta `200 OK`**

```json
[
  {
    "id": 1,
    "textoPregunta": "¿Cuáles son los horarios de atención al cliente?",
    "categoria": "Información General",
    "estadoActivo": true,
    "respuestas": [
      {
        "id": 1,
        "preguntaId": 1,
        "textoRespuesta": "Nuestro horario de atención con asesores humanos es...",
        "ultimaActualizacion": "2026-11-20T16:11:01Z"
      }
    ]
  }
]
```

---

## 4. `GET /api/faqs/{id}`

Devuelve una FAQ con sus respuestas.

| Código | Caso |
|---|---|
| `200` | Encontrada y visible para el rol |
| `404` | No existe, **o** está inactiva y quien consulta no es Admin |

```json
{ "mensaje": "No se encontró la FAQ con ID 6." }
```

---

## 5. `POST /api/faqs` · solo Admin

Crea la pregunta y su respuesta inicial en una sola operación.

**Cuerpo**

| Campo | Tipo | Obligatorio | Reglas |
|---|---|---|---|
| `textoPregunta` | string | Sí | Máx. 500 |
| `categoria` | string | Sí | Máx. 100 |
| `estadoActivo` | bool | No | Por defecto `true` |
| `textoRespuesta` | string | Sí | Sin límite práctico |

```json
{
  "textoPregunta": "¿Tienen atención los domingos?",
  "categoria": "Información General",
  "estadoActivo": true,
  "textoRespuesta": "No, los domingos no hay atención presencial."
}
```

**Respuestas**: `201 Created` con la FAQ creada y cabecera `Location: /api/faqs/{id}`; `400`, `401`, `403`.

---

## 6. `PUT /api/faqs/{id}` · solo Admin

Reemplaza pregunta, categoría, estado y el texto de la respuesta principal.

**Cuerpo**: mismo esquema que el punto 5 (todos los campos son obligatorios salvo `estadoActivo`).

| Código | Caso |
|---|---|
| `200` | Actualizada; devuelve la FAQ |
| `400` | Datos inválidos |
| `401` / `403` | Sin token / rol distinto de Admin |
| `404` | El ID no existe |

---

## 7. `DELETE /api/faqs/{id}` · solo Admin

Elimina la pregunta y, por la clave foránea `ON DELETE CASCADE`, sus respuestas.

| Código | Caso |
|---|---|
| `204` | Eliminada (sin cuerpo) |
| `401` / `403` | Sin token / rol distinto de Admin |
| `404` | El ID no existe |

---

## 8. `POST /api/chat/send`

Envía un mensaje al asistente, recupera las FAQs activas y los últimos seis intercambios de la misma sesión como contexto, pide la respuesta al proveedor de IA y registra el intercambio en `Conversaciones`.

Si se envía un JWT válido, la conversación queda asociada a ese `UsuarioId`; si no, se guarda como anónima.

**Cuerpo**

| Campo | Tipo | Obligatorio | Reglas |
|---|---|---|---|
| `mensaje` | string | Sí | No vacío, máx. **1500** caracteres |
| `sessionId` | uuid | No | Si falta o es vacío, el servidor genera uno |

```json
{
  "sessionId": "314ad89c-89b3-4c17-a2c3-d96524eda29f",
  "mensaje": "¿Cuáles son los medios de pago aceptados?"
}
```

**Respuesta `200 OK`**

```json
{
  "conversacionId": 1,
  "sessionId": "314ad89c-89b3-4c17-a2c3-d96524eda29f",
  "usuarioId": null,
  "preguntaUsuario": "¿Cuáles son los medios de pago aceptados?",
  "respuestaBot": "Aceptamos tarjetas de crédito...",
  "timestamp": "2026-11-24T15:04:05.123Z"
}
```

| Código | Caso |
|---|---|
| `200` | Intercambio procesado y guardado |
| `400` | Mensaje vacío o de más de 1500 caracteres (no se llama al proveedor) |
| `429` | Se superó el límite del chat; incluye `Retry-After` |

**Contexto conversacional**

Antes de llamar al LLM, el backend consulta hasta **6 intercambios** de la misma `sessionId` (máximo 12 mensajes), los ordena cronológicamente y los envía como turnos `user` / `assistant`. No mezcla sesiones ni usuarios distintos. El mensaje actual se agrega al final y no se duplica si ya era el último turno del historial.

**Rate limiting**

`POST /api/chat/send` permite **20 solicitudes por minuto por IP** en la configuración por defecto. Se puede ajustar con `RateLimiting:Chat:PermitLimit` y `RateLimiting:Chat:WindowSeconds`. Al superar el límite responde `429` con `Retry-After` en segundos. Las peticiones inválidas también consumen cupo porque el limitador se evalúa antes del controlador.

> **Nota:** este endpoint depende del proveedor de IA. Un `200` confirma que el mensaje se guardó, no que el proveedor externo respondió correctamente: el backend puede devolver texto de respaldo. Gemini está configurado localmente mediante una variable de entorno (la clave no se versiona). Se permiten hasta cinco intentos ante `500/502/503/504`, dentro de un presupuesto total de 45 s; un `429` del proveedor activa directamente Pollinations, sin reintentos inmediatos. El respaldo dispone de 20 s y el chat web espera hasta 70 s. Si ambos fallan, se devuelve un mensaje controlado. No debe enviarse información sensible.

La autenticación REST con Gemini usa `x-goog-api-key`, no parámetros de URL, y los encabezados de autenticación se redactan en logs. Un `429` de Google puede corresponder a cuota diaria del proyecto: no debe confundirse con el `429` del rate limiter local.

---

## 9. `GET /api/chat/history/{sessionId}`

Devuelve el historial de una sesión, ordenado por `timestamp` ascendente.

- `sessionId`: `uuid` en la ruta.
- Sesión sin mensajes → `200` con `[]`.

**Respuesta `200 OK`**: arreglo de objetos con la misma forma que la respuesta del punto 8.

> El endpoint es anónimo y no pagina: cualquiera que conozca el `SessionId` puede leer esa conversación. Es el comportamiento original del proyecto; no se modificó.

---

## Modelo de datos

| Tabla | Campos principales | Relación |
|---|---|---|
| `Usuarios` | `Id`, `Nombre`, `Email` (único), `PasswordHash` (BCrypt), `Rol`, `FechaCreacion` | 1 → N `Conversaciones` |
| `Preguntas` | `Id`, `TextoPregunta`, `Categoria`, `EstadoActivo` | 1 → N `Respuestas` (cascade) |
| `Respuestas` | `Id`, `PreguntaId`, `TextoRespuesta`, `UltimaActualizacion` | N → 1 `Preguntas` |
| `Conversaciones` | `Id`, `SessionId`, `UsuarioId?`, `PreguntaUsuario`, `RespuestaBot`, `Timestamp` | N → 1 `Usuarios` (`SET NULL`) |

Cobertura CRUD por entidad:

| Entidad | Create | Read | Update | Delete |
|---|---|---|---|---|
| Preguntas / Respuestas | ✅ `POST /api/faqs` | ✅ `GET /api/faqs`, `GET /api/faqs/{id}` | ✅ `PUT /api/faqs/{id}` | ✅ `DELETE /api/faqs/{id}` |
| Usuarios | ✅ `POST /api/auth/register` | ✅ vía login (devuelve el perfil) | ❌ sin endpoint | ❌ sin endpoint |
| Conversaciones | ✅ `POST /api/chat/send` | ✅ `GET /api/chat/history/{sessionId}` | ❌ sin endpoint | ❌ sin endpoint |

Las operaciones que no existen no están simuladas: el frontend no las ofrece y no hay endpoints que las sugieran.

## Probar los endpoints

### Swagger

```text
http://localhost:5080/swagger
```

Autoriza con el botón **Authorize**: `Bearer <token>`.

### curl

```bash
BASE=http://localhost:5080

# Login de Admin
TOKEN=$(curl -s -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@chatbot.com","password":"Admin123!"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')

# Listar FAQs (público)
curl -s "$BASE/api/faqs"

# Crear FAQ (Admin)
curl -s -X POST "$BASE/api/faqs" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"textoPregunta":"¿Prueba?","categoria":"Pruebas","estadoActivo":true,"textoRespuesta":"Respuesta."}'

# Actualizar y eliminar con el id devuelto
curl -s -X PUT "$BASE/api/faqs/6" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"textoPregunta":"¿Prueba editada?","categoria":"Pruebas","estadoActivo":true,"textoRespuesta":"Otra respuesta."}'

curl -s -o /dev/null -w '%{http_code}\n' -X DELETE "$BASE/api/faqs/6" \
  -H "Authorization: Bearer $TOKEN"
```

### Suite automatizada

```bash
npm run test:real          # 20 verificaciones HTTP contra la API y la base reales
npm run test:real:browser  # login/JWT y CRUD desde Chromium, sin mocks
```

## Errores de validación

Los `400` de modelo devuelven `ValidationProblemDetails`:

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "Mensaje": ["El mensaje no puede exceder los 1500 caracteres."]
  },
  "traceId": "00-..."
}
```

Los errores de negocio de autenticación usan `{ "mensaje": "..." }`.
