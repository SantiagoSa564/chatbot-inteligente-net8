# Diagnóstico de Gemini — 01/12/2026

## Causa confirmada

El log de la API del **01/12/2026 a las 13:26:01 UTC** contiene una respuesta de Google:

```text
HTTP 429 / RESOURCE_EXHAUSTED
quotaMetric: generativelanguage.googleapis.com/generate_content_free_tier_requests
quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier
quotaDimensions.model: gemini-3.8-flash
quotaValue: 20
description: Generate content requests per day limit exceeded on Free Tier.
retryDelay: 66838s
```

El intervalo de reintento indicado corresponde aproximadamente al **02/12/2026 a las 08:00 UTC** (03:00 en Colombia).

No es el rate limit local de 20 solicitudes por minuto. Es el cupo **diario de Google por proyecto y modelo**. Reiniciar la API, aumentar el timeout o generar otra clave del mismo proyecto no reinicia ese cupo. Las pruebas y reintentos anteriores también hicieron solicitudes al proveedor; no se puede atribuir todo el consumo del proyecto únicamente a esta aplicación sin consultar las métricas de AI Studio.

## Configuración y código

- Proveedor: Gemini. Modelo configurado: `gemini-3.8-flash`.
- La clave del contenedor coincide con el archivo externo; no se incluye aquí.
- El límite de 20 corresponde a la respuesta de este proyecto, no a una afirmación sobre todas las cuentas de Gemini.
- Los 503 y timeouts observados anteriormente son fallos distintos; el último 429 identifica explícitamente agotamiento diario.
- Pollinations puede responder mientras Gemini no tiene cupo. Un HTTP 200 de nuestra API no acredita que Gemini haya generado el texto.
- No se realizaron nuevas llamadas de generación durante este diagnóstico: el log ya contenía la causa.

## Corrección de seguridad

El código anterior enviaba `?key=...` y la clave apareció en los logs locales de HttpClient. Se cambió a `x-goog-api-key`, se eliminan parámetros `key` de URLs antiguas y se redactan los encabezados de autenticación.

No se publicaron ni se borraron esos logs. Conviene rotar la clave desde AI Studio, actualizar el archivo externo y recrear la API. Crear una clave nueva del mismo proyecto mejora la seguridad, pero **no restablece la cuota diaria**.

## Acciones disponibles

1. Esperar al reinicio del cupo indicado por Google y realizar una única prueba.
2. Consultar uso y límites reales del proyecto en AI Studio.
3. Si se necesita más capacidad, evaluar facturación y límites del proyecto. No se habilitó facturación ni se cambió el modelo automáticamente.

## Referencias oficiales consultadas

- https://ai.google.dev/gemini-api/docs/rate-limits — cuotas por proyecto y reinicio diario a medianoche del Pacífico.
- https://ai.google.dev/gemini-api/docs/troubleshooting — distinción entre 429, 503, problemas de clave y timeouts.
- https://ai.google.dev/gemini-api/docs/api-key — autenticación REST mediante `x-goog-api-key`.
