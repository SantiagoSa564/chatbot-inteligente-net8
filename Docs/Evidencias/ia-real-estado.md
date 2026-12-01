# Validación final de IA — 01/12/2026

- La clave se configuró en el archivo externo `~/.config/nexusai/real.env`, sin incorporarla a la entrega.
- Antes del ajuste final se obtuvieron respuestas reales de Gemini (`OK` y horarios de atención) y de Pollinations (`OK` y respuesta sobre contraseña).
- También se observaron errores de Google `429/503` y timeouts. No se afirma disponibilidad estable de Gemini.
- La última prueba externa previa al ajuste respondió `OK` en 17 s mediante Pollinations; los logs confirmaron que Google había fallado.
- Después se ajustó el presupuesto de Gemini a 45 s totales y se eliminaron los reintentos inmediatos ante 429. El respaldo tiene un límite de 20 s y el chat web espera 70 s.
- El ajuste final y la autenticación por encabezado se verificaron mediante 9 pruebas C# con proveedor simulado y Docker sin red, además de las suites HTTP y de navegador. No se enviaron más peticiones externas para esas verificaciones.
- Se retiraron 12 conversaciones sintéticas, filtrando exclusivamente por los UUID propios de estas comprobaciones y sus preguntas exactas. No se borraron conversaciones ajenas.
- La suite HTTP deja un usuario sintético de integración en la base de desarrollo; no existe endpoint de eliminación de usuarios.
- La revisión posterior del log identificó la causa específica del último 429: cuota diaria gratuita agotada (20 solicitudes por proyecto/modelo), no el rate limit local. Ver `gemini-diagnostico-2026-12-01.md`.
