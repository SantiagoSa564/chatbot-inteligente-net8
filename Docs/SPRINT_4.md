# Sprint 4 — Pruebas y despliegue de Viora AI

## Validación

| Frente | Evidencia |
| --- | --- |
| Pruebas funcionales | 36 pruebas con `npm test`, 46 comprobaciones contra PostgreSQL con `npm run test:real -- --ai --support` y flujo de navegador real con `npm run test:real:browser`. Cubren chat, autenticación, permisos, FAQ, documentos, valoraciones, administración y atención humana. |
| Usabilidad | Revisión técnica del flujo de chat, uso por teclado, foco de diálogos, contraste y movimiento reducido en Chromium. La matriz automatizada cubre anchos de 320 a 1440 px; también hay una comprobación de navegación en horizontal a 667 × 320 px. Estas pruebas no sustituyen sesiones con usuarios. |
| Correcciones | El panel lateral ahora permite llegar a la cuenta con poca altura. El arranque ya no oculta errores de migración. Las credenciales de demostración dejan de ser válidas fuera de `Development`, incluidas las importadas de una base de desarrollo. |
| Despliegue | Imagen Docker validada en modo `Production` con PostgreSQL aislado: migraciones, `/health/ready`, interfaz y administrador inicial. El servidor local está disponible en `http://127.0.0.1:5080`. La publicación en Railway requiere un servicio activo con acceso autorizado. |

## Configuración del servidor

Railway lee `railway.toml`, construye `deploy/Dockerfile` y espera `200` en `/health/ready`. Configura el servicio para recibir tráfico en el puerto interno `8080`.

Variables del servicio:

- `ASPNETCORE_ENVIRONMENT=Production`.
- `ConnectionStrings__DefaultConnection`: cadena Npgsql hacia PostgreSQL. En Supabase, usa conexión directa o *session pooler* y TLS.
- `JwtSettings__SecretKey`: secreto exclusivo de producción, de al menos 32 caracteres.
- `AiSettings__Provider`, `AiSettings__ApiUrl` y `AiSettings__ApiKey` según el proveedor configurado.
- `BootstrapAdmin__Email` y `BootstrapAdmin__Password` para crear el administrador inicial si hace falta. La contraseña debe tener al menos 12 caracteres y como máximo 72 bytes UTF-8. Una cuenta existente no se modifica. Retira estas dos variables tras verificar el inicio de sesión.

La aplicación aplica las migraciones de EF Core antes de recibir tráfico. Para una base existente, respáldala antes de publicar. Usa una base de producción propia; el volcado con las cuentas demo es para desarrollo. Una vez publicado, verifica el dominio HTTPS, `/health/ready`, carga de la interfaz, inicio de sesión y una consulta real.
