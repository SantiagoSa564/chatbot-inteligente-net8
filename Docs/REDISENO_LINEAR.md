# NexusAI — adaptación del sistema de Linear

## Respaldo previo al rediseño

- Repositorio: https://github.com/SantiagoSa564/chatbot-inteligente-net8
- Rama de respaldo: `backup/antes-rediseno-2026-12-01`
- Commit: `ef8843f3919553dfa2beb28027919aaf0278c329`
- Rama de trabajo del rediseño: `design/linear-nexusai`
- La rama remota de respaldo se verificó antes de cambiar la interfaz.
- El respaldo no incluye secretos, `.env`, configuración local, dependencias instaladas ni el volumen PostgreSQL. Conserva el código y los archivos versionables de la página anterior; no es un respaldo de la base de datos.

## Referencia y precedencia

`DESIGN.md`, en la raíz, se descargó de:

https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/linear.app/DESIGN.md

El documento se conserva como referencia externa. Las siguientes adaptaciones de NexusAI tienen prioridad sobre los valores de marca y las recomendaciones de marketing de ese documento:

- Mantener el logotipo `wwwroot/images/nexusai/mark.svg`, sin alterarlo.
- Mantener los acentos NexusAI: `#7051df` y `#593bc3` en claro; `#b09aff` y `#c9baff` en oscuro. No sustituirlos por el azul de Linear.
- Mantener los textos, FAQs y contratos de API propios de NexusAI.
- Mantener modo claro y oscuro, preferencia del sistema y selección explícita del usuario. El modo claro es una extensión de esta aplicación, no una copia de la web comercial de Linear.
- Usar Inter con alternativas de sistema, sin descargar tipografías propietarias de Linear.
- Usar la escala de superficies oscuras `#010102`, `#0f1011`, `#191a1b`; bordes finos y radios de 6–12 px.
- Evitar gradientes decorativos, resplandores, imágenes comerciales ajenas y exceso de sombras. No añadir pantallas comerciales a una aplicación de atención.
- Mantener objetivos táctiles de 44 px, etiquetas accesibles, foco visible y movimiento reducido. Los colores de error, advertencia y éxito siguen siendo necesarios para una aplicación funcional.

## Alcance visual

- Tras la primera revisión, el usuario pidió una diferencia estructural más visible. La segunda versión usa un rail de navegación de 80 px y un historial desplegable bajo «Conversaciones», cerrado inicialmente.
- Cabecera de 72 px en escritorio y 60 px en móvil, con contexto, conexión real, apariencia y cuenta.
- Bienvenida en dos columnas: saludo tipográfico en dos líneas con el nombre en violeta y formulario a la izquierda; lista numerada de FAQs reales a la derecha. Ya no se usa el bloque de cuatro tarjetas.
- El mismo formulario se integra en la bienvenida en pantallas amplias (desde 1100 × 740 px con el historial cerrado); en móvil, ventanas pequeñas o conversaciones con mensajes se coloca abajo. No se duplican formularios, controladores ni peticiones; los borradores se conservan al cambiar de posición.
- Administración con pestañas superiores, sin una segunda barra lateral.
- Formularios, diálogos, ayuda, tablas y métricas con el mismo lenguaje visual.
- Navegación inferior en móvil, historial desplegable con foco contenido, áreas seguras y desplazamiento independiente del chat. El editor permanece por encima de la navegación.
- Recursos CSS/JS con versión `linear-workspace-2` para evitar cargar la primera variante desde caché.

El archivo `wwwroot/css/chat-v0.css` conserva su nombre por compatibilidad, pero contiene la nueva implementación. No se cambiaron los controladores, servicios de IA, base de datos ni permisos.

## Validación final

- El blob Git del `DESIGN.md` descargado coincide con el archivo de VoltAgent: `88bcd11faa4f050982c7e84ca70bdf43d660ed6a`.
- `npm test`: **34/34**, incluyendo móvil de 320–1440 px, ambos temas, diálogos, foco, accesibilidad automatizada, consentimiento, roles, Markdown y conservación de datos. La nueva comprobación cubre el cambio de posición del formulario sin perder borradores ni tapar la navegación.
- `npm run test:real:browser`: **aprobado** contra la API .NET/PostgreSQL; login/logout y CRUD de FAQ real con limpieza de la FAQ sintética.
- Revisión visual y axe en nueve vistas reales: chat claro/oscuro, login, ayuda, FAQs administrativas, registros, móvil claro/oscuro y menú móvil. **Sin infracciones detectadas** en esas comprobaciones; no equivale a una certificación WCAG completa.
- Capturas actuales: `Docs/Capturas/linear-v2-2026-12-01/`. Se conservan las de la primera variante para comparación.
- Logs actuales: `Docs/Evidencias/linear-v2/`.
- Docker reconstruido y aplicación servida en `http://localhost:5080`, HTTP 200.
- No se enviaron mensajes a Gemini, Pollinations ni otros proveedores durante este rediseño.

El respaldo de GitHub sigue intacto. El rediseño se mantiene en la rama `design/linear-nexusai`, publicada en GitHub por solicitud del usuario y sin fusionar con `main`. Si se decide volver, debe preservarse primero cualquier trabajo sin confirmar antes de restaurar los archivos del respaldo.

## Licencia de la referencia

MIT License

Copyright (c) 2026 VoltAgent

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
