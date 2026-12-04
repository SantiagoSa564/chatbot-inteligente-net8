'use strict';

// No secrets or authentication tokens are persisted. Demo and API caches are isolated.
const API_BASE = /^https?:$/.test(location.protocol) ? '/api' : null;
const $ = id => document.getElementById(id);
const seedFaqs = [
  ['Información General', '¿Cuáles son los horarios de atención al cliente?', 'La atención con asesores es de lunes a viernes de 8:00 a.m. a 6:00 p.m. y sábados de 9:00 a.m. a 1:00 p.m.'],
  ['Cuenta y Acceso', '¿Cómo puedo restablecer mi contraseña?', 'Consulte con el administrador de la entidad el procedimiento para restablecer su contraseña. Esta demo no implementa recuperación de claves.'],
  ['Pagos y Facturación', '¿Cuáles son los medios de pago aceptados?', 'Aceptamos tarjetas de crédito Visa, MasterCard y American Express, PSE y transferencias bancarias.'],
  ['Pagos y Facturación', '¿En cuánto tiempo se procesa un reembolso?', 'Una vez aprobado, el reintegro toma entre 5 y 10 días hábiles, según su entidad financiera.'],
  ['Soporte y PQR', '¿Cómo puedo radicar una petición, queja o reclamo (PQR)?', 'Consulte los canales oficiales de la entidad para radicar su PQR. Esta demo no radica solicitudes.']
].map(([categoria, textoPregunta, textoRespuesta], index) => ({
  id: index + 1, categoria, textoPregunta, estadoActivo: true,
  respuestas: [{ id: index + 1, preguntaId: index + 1, textoRespuesta, ultimaActualizacion: new Date().toISOString() }]
}));

let mode = 'unselected';
let connection = 'connecting';
let faqsState = [];
let sessionsState = [];
let conversationsDb = [];
let currentUser = null;
let currentSessionId = null;
let selectedFaqCategory = 'Todas';
let faqLoadError = false;
let chatBusy = false;
let operationBusy = false;
let checking = false;
let aiConfig = { provider: 'local', apiKey: '', consent: false };
let toastTimer;
let confirmResolver = null;
let sidebarOpen = false;
let currentView = 'chat';
let activeChatController = null;
let pendingAttachment = null;
const dialogTriggers = new WeakMap();
const retryAfterUntil = new Map();

// Presentation preference only: identity, roles, tokens and provider keys remain in memory.
const themeMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : { matches: false, addEventListener() {} };
function resolvedTheme(preference) {
  return preference === 'auto' ? (themeMedia.matches ? 'dark' : 'light') : preference;
}
function applyTheme(preference) {
  const resolved = resolvedTheme(preference);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = preference;
  $('theme-toggle').setAttribute('aria-pressed', String(resolved === 'dark'));
  $('theme-toggle').setAttribute('aria-label', resolved === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
  $('theme-toggle').title = $('theme-toggle').getAttribute('aria-label');
  $('theme-select').value = preference;
}
function setThemePreference(preference) {
  applyTheme(preference); store('nexus_ui_theme', preference);
}
function initializeTheme() {
  applyTheme(readStored('nexus_ui_theme', value => ['light', 'dark', 'auto'].includes(value), 'auto'));
  $('theme-toggle').addEventListener('click', () => {
    setThemePreference(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  themeMedia.addEventListener('change', () => {
    if (document.documentElement.dataset.themeMode === 'auto') applyTheme('auto');
  });
  $('response-language').value = readStored('viora_response_language', value => ['es', 'en', 'pt'].includes(value), 'es');
  $('response-language').addEventListener('change', () => store('viora_response_language', $('response-language').value));
}
const markdownParser = typeof marked !== 'undefined' ? new marked.Marked({
  gfm: true, breaks: true,
  renderer: {
    // Chat content must not introduce a new page heading or load tracking images.
    heading({ tokens }) { return `<p><strong>${this.parser.parseInline(tokens)}</strong></p>`; },
    html({ text }) { return escapeMarkup(text); },
    image({ text }) { return escapeMarkup(text || ''); }
  }
}) : null;

function escapeMarkup(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function renderReply(content) {
  const body = element('div', 'message-body');
  // Both libraries are required. A missing dependency must fail closed to plain text.
  if (!markdownParser || typeof DOMPurify === 'undefined' || !DOMPurify.isSupported) {
    body.textContent = content;
    return body;
  }
  try {
    const fragment = DOMPurify.sanitize(markdownParser.parse(content), {
      ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'a', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
      ALLOWED_ATTR: ['href', 'title', 'start', 'class'],
      ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM_FRAGMENT: true
    });
    const languages = new Map();
    for (const node of fragment.querySelectorAll('[class]')) {
      const language = node.matches('pre > code') && /^language-([a-z0-9_+-]+)$/i.exec(node.className)?.[1];
      if (language) languages.set(node, language);
      node.removeAttribute('class');
    }
    for (const link of fragment.querySelectorAll('a')) {
      const href = link.getAttribute('href');
      try {
        const url = new URL(href || '', location.href);
        if (!href || !['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) link.removeAttribute('href');
        else if (['http:', 'https:'].includes(url.protocol)) {
          // Only constant safe attributes are added after sanitization.
          link.setAttribute('target', '_blank'); link.setAttribute('rel', 'noopener noreferrer');
        }
      } catch (_) { link.removeAttribute('href'); }
    }
    // Code blocks are sanitized first; the copy control is created with DOM APIs.
    for (const pre of fragment.querySelectorAll('pre')) {
      const copy = element('button', 'code-copy', 'Copiar');
      copy.type = 'button'; copy.setAttribute('aria-label', 'Copiar bloque de código');
      const code = pre.querySelector('code');
      const snippet = code?.textContent ?? pre.textContent;
      const language = languages.get(code);
      if (language && snippet.length <= 12000 && window.hljs?.getLanguage(language)) {
        code.classList.add(`language-${language}`);
        window.hljs.highlightElement(code);
      }
      copy.addEventListener('click', () => copyText(snippet, copy, 'Copiar bloque de código'));
      pre.append(copy);
    }
    body.classList.add('markdown-body'); body.append(fragment);
  } catch (_) { body.textContent = content; }
  return body;
}
async function copyText(content, control, label = 'Copiar respuesta') {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(content);
    control?.setAttribute('aria-label', 'Copiado'); showToast('Copiado al portapapeles.');
    setTimeout(() => { if (control?.isConnected) control.setAttribute('aria-label', label); }, 2000);
  } catch (_) { showToast('No se pudo acceder al portapapeles. Seleccione el texto manualmente.'); }
}
async function copyReply(content, control) { return copyText(content, control, 'Copiar respuesta'); }

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}
function button(text, className, action) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function chatIcon(name) {
  const paths = {
    chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z',
    book: 'M12 5c-3-2-7-2-10-1v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3-1-7-1-10 1Zm0 0v15',
    copy: 'M8 8h13v13H8ZM16 8V3H3v13h5',
    like: 'M7 10h-4v11h4Zm0 0 5-8h2v8h6l-2 11H7Z',
    dislike: 'M7 14H3V3h4Zm0 0 5 8h2v-8h6L18 3H7Z',
    regenerate: 'M3 11a9 9 0 1 0 3-6L3 8m0-6v6h6',
    arrow: 'M7 17 17 7M7 7h10v10',
    account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
    card: 'M3 6h18v12H3zM3 10h18M7 15h3',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
    grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
    speak: 'M4 10v4h3l4 4V6L7 10H4Zm11-2a5 5 0 0 1 0 8m2-11a9 9 0 0 1 0 14',
    share: 'M12 16V4m-5 5 5-5 5 5M5 14v6h14v-6',
    download: 'M12 4v12m-5-5 5 5 5-5M4 20h16',
    source: 'M5 4h10l4 4v12H5zM9 9h6M9 13h6M9 17h4',
    star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z',
    archive: 'M4 7h16v13H4zM3 4h18v3H3zm6 7h6',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
    trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5',
    pin: 'm14 4 6 6-3 1-3 6-3-3-6 3 3-6-3-3 6-3 1-3Z',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    stop: 'M7 7h10v10H7z',
    check: 'm5 12 4 4L19 6'
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name] || paths.chat); svg.append(path); return svg;
}
function errorAt(id, message) {
  const node = $(id);
  node.textContent = message || '';
  node.hidden = !message;
}
function report(message, source = 'general') {
  $('app-error-text').textContent = message;
  $('app-error').dataset.source = source;
  $('app-error').hidden = false;
}
function showToast(message) {
  clearTimeout(toastTimer);
  $('toast-container').textContent = message;
  toastTimer = setTimeout(() => { $('toast-container').textContent = ''; }, 6000);
}
function readStored(key, validate, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    if (!validate(value)) throw new Error('Formato inválido');
    return value;
  } catch (_) {
    report('No se pudo leer el almacenamiento local. Se conservaron los datos originales; esta página usará una copia temporal en memoria.');
    unreadableKeys.add(key);
    return fallback;
  }
}
const unreadableKeys = new Set();
function store(key, value) {
  if (unreadableKeys.has(key)) {
    report('No se sobrescribió el almacenamiento dañado. Los cambios solo están en memoria; exporte la bitácora antes de cerrar.');
    return false;
  }
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (_) { report('El navegador no pudo guardar los datos. Los cambios solo están en memoria; exporte la bitácora antes de cerrar.'); return false; }
}
const validFaqs = value => Array.isArray(value) && value.every(f => f && Number.isInteger(f.id) && typeof f.textoPregunta === 'string' && typeof f.categoria === 'string' && typeof f.estadoActivo === 'boolean' && Array.isArray(f.respuestas) && f.respuestas.every(r => r && typeof r.textoRespuesta === 'string'));
const validSessions = value => Array.isArray(value) && value.every(s => s && typeof s.sessionId === 'string' && typeof s.title === 'string' && Array.isArray(s.messages) && s.messages.every(m => m && typeof m.content === 'string' && ['user', 'bot'].includes(m.role) && typeof m.timestamp === 'string'));
const validHistory = value => Array.isArray(value) && value.every(c => c && typeof c.sessionId === 'string' && typeof c.preguntaUsuario === 'string' && typeof c.respuestaBot === 'string' && typeof c.timestamp === 'string');
function cacheKey(part) { return `nexus_v3_${mode}_${currentUser?.usuarioId || 'visitor'}_${part}`; }
function saveSessions() { if (mode !== 'unselected') store(cacheKey('sessions'), sessionsState); }
function saveHistory() { store(cacheKey('history'), conversationsDb); }
function newGuid() {
  return crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const bytes = crypto.getRandomValues(new Uint8Array(1));
    const r = bytes[0] & 15;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}
function loadScope() {
  resetAttachment();
  nextSessionOffset = null;
  for (const id of ['knowledge-modal', 'document-modal', 'notifications-modal', 'admin-tools-modal']) {
    if ($(id).open) closeDialog(id, true);
  }
  for (const id of ['documents-list', 'support-requests', 'admin-tools-list']) $(id).replaceChildren();
  $('support-form').reset(); $('document-form').reset();
  $('conversation-search').value = '';
  sessionsState = readStored(cacheKey('sessions'), validSessions, []);
  conversationsDb = readStored(cacheKey('history'), validHistory, []);
  currentSessionId = sessionsState[0]?.sessionId || null;
  if (!currentSessionId) createNewSession(false);
  $('chat-input').value = getCurrentSession()?.draft || '';
}
function getCurrentSession() { return sessionsState.find(s => s.sessionId === currentSessionId); }
function isAdmin() { return mode !== 'unselected' && currentUser?.rol === 'Admin'; }
function canView(view) { return ['chat', 'help'].includes(view) || (['faqs', 'sql', 'stats'].includes(view) && isAdmin()); }
function publicFaqs() { return faqsState.filter(f => f.estadoActivo); }

function setSidebarOpen(open, focus = true, persist = true) {
  const mobile = window.matchMedia('(max-width: 720px)').matches;
  const wasOpen = sidebarOpen;
  sidebarOpen = Boolean(open);
  $('app-layout').classList.toggle('drawer', mobile && sidebarOpen);
  $('app-layout').classList.toggle('collapsed', !mobile && !sidebarOpen);
  $('sidebar-toggle').setAttribute('aria-expanded', String(sidebarOpen));
  $('sidebar-toggle').setAttribute('aria-label', sidebarOpen ? 'Cerrar menú lateral' : 'Abrir menú lateral');
  $('app-stage').inert = mobile && sidebarOpen;
  $('workspace-rail').inert = mobile && sidebarOpen;
  if (persist && !mobile && wasOpen !== sidebarOpen) store('viora_sidebar_collapsed', !sidebarOpen);
  if (focus) {
    if (sidebarOpen) $('sidebar-close').focus();
    else if (wasOpen) $('sidebar-toggle').focus();
  }
}
function closeMobileSidebar() {
  if (window.matchMedia('(max-width: 720px)').matches) setSidebarOpen(false, false);
}

function switchView(view, focus = true) {
  if (!canView(view)) view = ['faqs', 'sql', 'stats'].includes(view) ? 'help' : 'chat';
  closeMobileSidebar();
  currentView = view;
  const adminArea = ['faqs', 'sql', 'stats'].includes(view) && isAdmin();
  $('admin-shell').hidden = !adminArea;
  $('admin-navigation').hidden = !adminArea;
  document.body.dataset.workspace = adminArea ? 'admin' : 'user';
  document.body.dataset.view = view;
  const titles = { chat: 'Nueva conversación', help: 'Preguntas frecuentes', faqs: 'Preguntas y respuestas', sql: 'Registros locales', stats: 'Estadísticas' };
  $('chat-title').textContent = view === 'chat' ? (getCurrentSession()?.title || titles.chat) : titles[view];
  $('admin-entry').classList.toggle('active', adminArea);
  for (const name of ['chat', 'help', 'faqs', 'sql', 'stats']) {
    $(`view-${name}`).hidden = name !== view;
    $(`tab-${name}`)?.classList.toggle('active', name === view);
    if (name === view) $(`tab-${name}`)?.setAttribute('aria-current', 'page');
    else $(`tab-${name}`)?.removeAttribute('aria-current');
  }
  $('sidebar-stats')?.classList.toggle('active', view === 'stats');
  if (view === 'stats') renderStats();
  syncControls();
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  if (focus) $({ chat: 'chat-title', help: 'help-title', faqs: 'faqs-title', sql: 'history-title', stats: 'stats-title' }[view]).focus();
}
function syncControls() {
  const locked = chatBusy || operationBusy || checking;
  const hasDraft = Boolean($('chat-input').value.trim());
  $('send-button').disabled = mode === 'unselected' || locked || !hasDraft;
  $('send-label').textContent = chatBusy ? 'Procesando…' : 'Enviar';
  $('chat-input').disabled = mode === 'unselected' || chatBusy;
  $('chat-form').setAttribute('aria-busy', String(chatBusy));
  $('typing-row').hidden = !chatBusy;
  $('stop-button').hidden = !chatBusy;
  $('stop-button').disabled = !chatBusy;
  $('attach-button').disabled = mode === 'unselected' || locked;
  $('attachment-preview').querySelector('button')?.toggleAttribute('disabled', locked);
  $('synthesize-documents').disabled = locked;
  $('mic-button').disabled = mode === 'unselected' || locked || !('webkitSpeechRecognition' in window || 'SpeechRecognition' in window);
  for (const id of ['retry-connection', 'enter-demo', 'profile-action-btn', 'settings-button', 'chat-settings']) $(id).disabled = locked;
  $('retry-connection').disabled = locked || !API_BASE;
  $('retry-connection').textContent = checking ? 'Conectando…' : 'Reintentar';
  $('enter-demo').hidden = mode === 'demo';
  $('demo-active').hidden = mode !== 'demo';
  $('add-faq').hidden = !isAdmin();
  $('add-faq').disabled = locked;
  $('new-session').disabled = mode === 'unselected' || operationBusy || checking;
  $('clear-history').disabled = !isAdmin() || locked || !conversationsDb.length;
  $('export-history').disabled = !isAdmin() || !conversationsDb.length;
  $('admin-entry').hidden = !isAdmin();
  $('admin-entry').disabled = locked;
  $('sidebar-stats').hidden = !isAdmin();
  $('edit-title').hidden = currentView !== 'chat' || !getCurrentSession() || mode === 'unselected';
  $('edit-title').disabled = locked;
  document.querySelectorAll('[data-mutation], .topic-button, [data-delete-session]').forEach(node => { node.disabled = locked || mode === 'unselected'; });
}
function renderConnection() {
  const status = $('connection-status');
  status.hidden = false;
  status.className = `badge ${mode === 'demo' ? 'demo' : connection === 'available' ? 'available' : checking ? '' : 'unavailable'}`;
  status.textContent = mode === 'demo' ? 'Demo local' : checking ? 'Comprobando…' : connection === 'available' ? 'API disponible' : 'Sin conexión';
  status.title = mode === 'demo' ? 'Demostración local, no es una conexión al servidor.' : 'La disponibilidad de FAQs no garantiza la del proveedor de IA.';
  $('connection-banner').hidden = mode !== 'unselected';
  $('connection-public-message').textContent = checking ? 'Preparando el chat…' : 'El servicio no está disponible. Reintente o elija Modo demostración en el menú, sin envíos externos.';
  $('connection-message').textContent = checking ? 'Comprobando disponibilidad de la API…' : mode === 'demo'
    ? 'Demo elegida: datos separados del servidor. No se sincronizan automáticamente. Por defecto solo se usan FAQs locales, sin envíos externos.'
    : connection === 'available'
      ? 'La API de preguntas frecuentes está disponible; esto no garantiza la disponibilidad del servicio de IA. El chat enviado a la API se procesa en el servidor y puede usar un proveedor externo. No comparta datos sensibles.'
      : 'La API no está disponible o no se pudo comprobar. Puede reintentar o elegir la demo local. No se simularán guardados ni inicios de sesión reales.';
  syncControls();
}
function collapseConnectionDetails() {
  const details = $('connection-details');
  const restore = details.contains(document.activeElement);
  details.open = false;
  if (restore) details.querySelector('summary').focus();
}
function updateUserBar() {
  const name = currentUser?.nombre || 'Visitante';
  $('profile-name').textContent = name; $('profile-name').hidden = false;
  $('profile-role').textContent = currentUser ? `${currentUser.rol === 'Admin' ? 'Administrador' : 'Usuario'}${mode === 'demo' ? ' de demostración' : ''}` : 'Sin iniciar sesión';
  $('profile-action-btn').setAttribute('aria-label', currentUser ? 'Cerrar sesión' : 'Iniciar sesión');
  $('profile-action-btn').title = currentUser ? 'Cerrar sesión' : 'Iniciar sesión';
  for (const avatar of document.querySelectorAll('.user-avatar')) avatar.textContent = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  $('welcome-title').replaceChildren(element('span', 'greeting-lead', '¡Hola, '), element('span', 'greeting-name', `${name.split(' ')[0]}!`));
}
function renderAll() {
  if (!isAdmin()) {
    faqsState = publicFaqs();
    aiConfig = { provider: 'local', apiKey: '', consent: false };
    for (const id of ['faq-modal', 'settings-modal', 'admin-tools-modal']) if ($(id).open) closeDialog(id, true);
    $('faq-form').reset(); $('edit-faq-id').value = ''; $('faq-search-input').value = '';
    $('settings-form').reset(); $('ai-apikey-input').value = '';
    errorAt('faq-error', ''); errorAt('settings-error', ''); $('faq-sync-warning').hidden = true;
    selectedFaqCategory = 'Todas';
  }
  $('admin-online-tools').hidden = !isAdmin() || mode !== 'api';
  switchView(currentView, false);
  updateUserBar(); renderConnection(); renderQuickTopics(); renderWelcomeCards(); renderSessionsList();
  renderChatMessages(true); renderHelp(); renderFaqsTable(); renderHistoryTable(); syncControls();
}

class ServiceError extends Error {
  constructor(message, status = 0, fields = {}) { super(message); this.status = status; this.fields = fields; }
}
async function request(url, options = {}, timeout = 35000) {
  const waitUntil = retryAfterUntil.get(url) || 0;
  if (waitUntil > Date.now()) throw new ServiceError(`Limite temporal activo. Espere ${Math.ceil((waitUntil - Date.now()) / 1000)} segundos antes de reintentar.`, 429);
  const controller = new AbortController();
  const externalSignal = options.signal;
  const abortFromCaller = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', abortFromCaller, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const { onDelta, ...fetchOptions } = options;
    const response = await fetch(url, { ...fetchOptions, signal: controller.signal });
    if (response.ok && onDelta && response.headers.get('content-type')?.startsWith('text/event-stream')) {
      return await readChatStream(response.body, onDelta);
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* Handled below without displaying server HTML. */ }
    if (!response.ok) {
      const descriptions = {
        400: 'Revise los datos enviados.', 401: 'Su acceso no es válido o expiró. Inicie sesión nuevamente.',
        403: 'No tiene permisos para realizar esta acción.', 404: 'El recurso ya no existe. Actualice la vista.',
        409: 'Los datos entraron en conflicto. Compruebe el estado antes de continuar.', 422: 'Revise los datos enviados.',
        429: 'Se alcanzó el límite de solicitudes.'
      };
      let message = descriptions[response.status] || 'El servicio no pudo completar la operación. No se guardó una copia demo.';
      if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After');
        const until = retryAfter && /^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : Date.parse(retryAfter || '');
        if (Number.isFinite(until) && until > Date.now()) retryAfterUntil.set(url, until);
        message += ` Reintente más tarde${retryAfter ? ` (Retry-After: ${retryAfter})` : ''}.`;
      }
      const fields = data?.errors && typeof data.errors === 'object' ? data.errors : {};
      if ([400, 422].includes(response.status)) message += ' ' + Object.values(fields).flat().filter(v => typeof v === 'string').join(' ');
      if ([400, 404, 413, 422, 503].includes(response.status) && typeof data?.mensaje === 'string') message = data.mensaje;
      if (response.status === 401 && mode === 'api' && currentUser) {
        currentUser = null; loadScope(); renderAll();
        report('Su sesión finalizó. Inicie sesión nuevamente para continuar.', 'auth');
      }
      throw new ServiceError(message, response.status, fields);
    }
    if (text && data === null) throw new ServiceError('El servidor devolvió una respuesta no válida. Compruebe el estado antes de repetir una operación.');
    return data;
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    if (externalSignal?.aborted) throw new DOMException('Respuesta detenida por el usuario.', 'AbortError');
    if (mode === 'api' && url.startsWith('/api')) { connection = 'error'; renderConnection(); }
    throw new ServiceError('No se obtuvo confirmación del servidor (red o tiempo de espera). Conserve sus datos y compruebe el estado antes de repetir; la operación pudo haberse aplicado.');
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
}
async function readChatStream(body, onDelta) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new ServiceError('La respuesta del servidor se interrumpió. Revisa el historial antes de repetir.');
      buffer += value;
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const [event, data] = frame.split('\n');
        if (!data?.startsWith('data: ')) continue;
        let payload;
        try { payload = JSON.parse(data.slice(6)); }
        catch (_) { throw new ServiceError('El servidor envió un evento de chat inválido.'); }
        if (event === 'event: delta' && typeof payload === 'string') onDelta(payload);
        if (event === 'event: complete') return payload;
        if (event === 'event: error') throw new ServiceError(typeof payload === 'string' ? payload : 'Se interrumpió la generación.');
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
function apiOptions(method, payload) {
  const headers = {};
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  if (mode === 'api' && currentUser?.token) headers.Authorization = `Bearer ${currentUser.token}`;
  return { method, headers, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) };
}
async function checkConnection() {
  if (!API_BASE || checking || chatBusy || operationBusy) return;
  checking = true; renderConnection();
  try {
    const data = await request(`${API_BASE}/faqs`, apiOptions('GET'), 10000);
    if (!validFaqs(data)) throw new ServiceError('El directorio recibido no tiene el formato esperado.');
    if (mode !== 'api') {
      currentUser = null; aiConfig = { provider: 'local', apiKey: '', consent: false };
      mode = 'api'; loadScope();
    }
    faqsState = data; faqLoadError = false; connection = 'available';
    collapseConnectionDetails();
    if ($('app-error').dataset.source === 'connection') $('app-error').hidden = true;
    if (isAdmin()) showToast('Conexión con el servidor comprobada.');
  } catch (error) {
    connection = 'error';
    if (mode === 'unselected' || mode === 'api') faqLoadError = true;
    if (isAdmin()) report(error.message, 'connection');
  } finally { checking = false; renderAll(); }
}
async function enterDemo() {
  if (chatBusy || operationBusy || checking) return;
  if (!await confirmAction('Probar la demo', 'Puede explorar el chat con preguntas de ejemplo. Los datos se guardan solo en este navegador y no se envían a servicios externos. Es una demostración, no una sesión del servicio real.', 'Probar demo')) return;
  mode = 'demo'; currentUser = null; connection = 'demo'; selectedFaqCategory = 'Todas'; faqLoadError = false;
  if ($('app-error').dataset.source === 'connection') $('app-error').hidden = true;
  aiConfig = { provider: 'local', apiKey: '', consent: false };
  faqsState = readStored('nexus_v3_demo_faqs', validFaqs, structuredClone(seedFaqs));
  loadScope(); renderAll(); collapseConnectionDetails(); closeMobileSidebar(); showToast('Demo local activada, sin conexión externa.');
}

function createNewSession(focus = true) {
  resetAttachment();
  $('conversation-search').value = '';
  const sessionId = newGuid();
  sessionsState.unshift({ sessionId, title: 'Nueva conversación', favorite: false, archived: false, messages: [] });
  currentSessionId = sessionId; saveSessions();
  $('chat-input').value = ''; resizeComposer(); syncControls();
  renderSessionsList(); renderChatMessages(true); updateChatTitle();
  if (focus) { switchView('chat', false); closeMobileSidebar(); $('chat-input').focus(); }
}
let editingSession = null;
let openSessionMenuState = null;
function sessionTimestamp(session) {
  const value = Date.parse(session.messages.at(-1)?.timestamp || session.updatedAt || '');
  return Number.isFinite(value) ? value : Date.now();
}
function sessionGroup(session) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const stamp = new Date(sessionTimestamp(session)); stamp.setHours(0, 0, 0, 0);
  const days = Math.round((start - stamp) / 86400000);
  return days <= 0 ? 'Hoy' : days === 1 ? 'Ayer' : days < 7 ? 'Esta semana' : 'Anteriores';
}
function closeSessionMenu() {
  if (!openSessionMenuState) return;
  openSessionMenuState.trigger.setAttribute('aria-expanded', 'false');
  openSessionMenuState.menu.remove();
  openSessionMenuState = null;
}
function handleMenuKeys(event) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll('button:not([hidden]):not(:disabled)')];
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement);
  const direction = event.key === 'ArrowUp' ? -1 : 1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : (index + direction + items.length) % items.length;
  items[next].focus();
}
function openSessionMenu(trigger, session) {
  closeSessionMenu();
  const menu = element('div', 'session-menu'); menu.setAttribute('role', 'menu');
  const actions = [
    [session.favorite ? 'Quitar de favoritos' : 'Fijar en favoritos', session.favorite ? 'star' : 'pin',
      () => updateSession(session, { favorite: !session.favorite })],
    ['Renombrar', 'edit', () => openTitleModal(session)],
    [session.archived ? 'Desarchivar' : 'Archivar', 'archive',
      () => updateSession(session, { archived: !session.archived })],
    ['Eliminar', 'trash', () => deleteSession(session), true]
  ];
  for (const [label, icon, action, danger] of actions) {
    const item = button('', `menu-item${danger ? ' danger' : ''}`, () => {
      closeSessionMenu();
      trigger.focus();
      action();
    });
    item.setAttribute('role', 'menuitem'); item.append(chatIcon(icon), document.createTextNode(label)); menu.append(item);
  }
  menu.addEventListener('keydown', handleMenuKeys);
  document.body.append(menu);
  const rect = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - 206))}px`;
  menu.style.top = `${Math.min(rect.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  trigger.setAttribute('aria-expanded', 'true');
  openSessionMenuState = { menu, trigger };
  menu.querySelector('button')?.focus();
}
async function deleteSession(session) {
  if (chatBusy || operationBusy || checking) return;
  const backed = mode === 'api' && currentUser && session.server;
  const description = backed ? 'Se eliminará del servidor y de este navegador.' : 'Se quitará de esta lista del navegador.';
  if (!await confirmAction('Eliminar conversación', `«${session.title}». ${description}`, 'Eliminar conversación')) return;
  if (!sessionsState.includes(session) || !await mutateSession(backed, 'DELETE', session.sessionId)) return;
  sessionsState = sessionsState.filter(item => item !== session);
  if (backed) {
    conversationsDb = conversationsDb.filter(turn => turn.sessionId !== session.sessionId);
    saveHistory(); renderHistoryTable();
  }
  if (currentSessionId === session.sessionId) {
    currentSessionId = sessionsState.find(item => !item.archived)?.sessionId || null;
    resetAttachment();
    $('chat-input').value = getCurrentSession()?.draft || '';
  }
  if (!currentSessionId) createNewSession(false);
  saveSessions(); renderSessionsList(); renderChatMessages(true);
}
async function mutateSession(backed, method, path, data) {
  if (!backed) return true;
  if (chatBusy || operationBusy || checking) return false;
  const owner = currentUser;
  operationBusy = true; syncControls();
  try {
    await request(`${API_BASE}/chat/sessions/${path}`, apiOptions(method, data));
    return owner === currentUser;
  } catch (error) {
    showToast(error.message);
    return false;
  } finally {
    operationBusy = false; syncControls();
  }
}
async function updateSession(session, changes) {
  const data = { title: session.title, favorite: Boolean(session.favorite), archived: Boolean(session.archived), ...changes };
  if (!await mutateSession(mode === 'api' && currentUser && session.server, 'PUT', session.sessionId, data)) return false;
  if (!sessionsState.includes(session)) return false;
  Object.assign(session, data);
  saveSessions(); renderSessionsList(); updateChatTitle();
  return true;
}
function openTitleModal(session = getCurrentSession()) {
  if (!session || mode === 'unselected') return;
  editingSession = session;
  $('title-input').value = session.title;
  errorAt('title-error', '');
  openDialog('title-modal');
  $('title-input').select();
}
async function saveTitleForm(event) {
  event.preventDefault();
  const value = $('title-input').value.trim();
  if (!value) { errorAt('title-error', 'Escriba un título de hasta 120 caracteres.'); return; }
  if (!editingSession) { closeDialog('title-modal'); return; }
  if (await updateSession(editingSession, { title: value })) {
    closeDialog('title-modal', true); showToast('Título actualizado.');
  }
}
function updateChatTitle() {
  if (currentView !== 'chat') return;
  $('chat-title').textContent = getCurrentSession()?.title || 'Nueva conversación';
}
let nextSessionOffset = null;
async function loadServerSessions(offset = 0) {
  const owner = currentUser;
  if (mode !== 'api' || !owner) return;
  try {
    const remote = await request(`${API_BASE}/chat/sessions?offset=${offset}`, apiOptions('GET'));
    if (currentUser !== owner) return;
    if (!Array.isArray(remote) || !remote.every(item => item && typeof item.sessionId === 'string' && typeof item.title === 'string')) {
      throw new ServiceError('No se pudo leer la lista de conversaciones.');
    }
    for (const item of remote) {
      const session = sessionsState.find(entry => entry.sessionId === item.sessionId);
      if (session) Object.assign(session, item, { server: true });
      else sessionsState.push({ ...item, messages: [], server: true });
    }
    nextSessionOffset = remote.length === 100 ? offset + remote.length : null;
    saveSessions();
  } catch (error) {
    if (currentUser === owner) showToast(error.message);
  }
}
async function loadServerTurns(session) {
  if (mode !== 'api' || !currentUser || !session.server || chatBusy || operationBusy) return;
  const owner = currentUser;
  const loading = ++historyRequest;
  $('chat-form').setAttribute('aria-busy', 'true');
  try {
    const turns = await request(`${API_BASE}/chat/history/${session.sessionId}`, apiOptions('GET'));
    if (currentUser !== owner || !sessionsState.includes(session) || currentSessionId !== session.sessionId || loading !== historyRequest) return;
    if (!validHistory(turns)) throw new ServiceError('No se pudo leer el historial de la conversación.');
    session.messages = turns.flatMap(turn => [
      { role: 'user', content: turn.preguntaUsuario, timestamp: turn.timestamp },
      { role: 'bot', content: turn.respuestaBot, timestamp: turn.timestamp, id: turn.conversacionId,
        feedback: turn.valoracionPositiva == null ? null : turn.valoracionPositiva ? 'up' : 'down', sources: turn.fuentes,
        documentId: turn.documentoId, searchedDocuments: turn.consultaDocumentos }
    ]);
    saveSessions(); renderChatMessages(true);
  } catch (error) {
    if (currentUser === owner && currentSessionId === session.sessionId) showToast(error.message);
  } finally {
    if (loading === historyRequest && !chatBusy) $('chat-form').setAttribute('aria-busy', 'false');
  }
}
let historyRequest = 0;
function renderSessionsList() {
  closeSessionMenu();
  const list = $('sessions-list'); list.replaceChildren();
  const query = normalize($('conversation-search').value.trim());
  const matches = sessionsState.filter(session => {
    const haystack = normalize(`${session.title} ${session.messages.map(message => message.content).join(' ')}`);
    return haystack.includes(query);
  });
  const visible = matches.filter(session => !session.archived);
  const favorites = visible.filter(session => session.favorite).sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a));
  const regular = visible.filter(session => !session.favorite);
  const appendSection = (label, entries, icon = null) => {
    if (!entries.length) return;
    const heading = element('p', 'section-label');
    if (icon) heading.append(chatIcon(icon));
    heading.append(document.createTextNode(label));
    list.append(heading);
    for (const session of entries) {
      const row = element('div', `session-row${session.sessionId === currentSessionId ? ' active' : ''}`);
      const select = button('', 'session-select', () => {
        if (session.sessionId !== currentSessionId) resetAttachment();
        currentSessionId = session.sessionId; closeSessionMenu(); switchView('chat', false);
        renderSessionsList(); renderChatMessages(true);
        $('chat-input').value = session.draft || ''; resizeComposer(); syncControls();
        closeMobileSidebar(); $('chat-input').focus();
        loadServerTurns(session);
      });
      select.dataset.session = session.sessionId;
      select.append(chatIcon('chat'), element('span', 'session-title', session.title));
      if (session.favorite) { const star = chatIcon('star'); star.classList.add('session-flag'); select.append(star); }
      select.setAttribute('aria-label', session.title);
      select.setAttribute('aria-pressed', String(session.sessionId === currentSessionId));
      const more = button('', 'session-more', () => {
        if (openSessionMenuState?.trigger === more) { closeSessionMenu(); return; }
        openSessionMenu(more, session);
      });
      more.setAttribute('aria-label', `Opciones de ${session.title}`);
      more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false');
      more.append(chatIcon('more'));
      row.append(select, more); list.append(row);
    }
  };
  appendSection('Favoritos', favorites, 'star');
  const groups = ['Hoy', 'Ayer', 'Esta semana', 'Anteriores'];
  for (const group of groups) {
    appendSection(group, regular.filter(session => sessionGroup(session) === group).sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a)));
  }
  appendSection('Archivadas', matches.filter(session => session.archived).sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a)), 'archive');
  if (!matches.length) empty(list, query ? 'No hay coincidencias.' : 'Sin conversaciones en este navegador.');
  if (nextSessionOffset !== null) {
    const more = button('Cargar más conversaciones', 'btn btn-quiet', async () => {
      more.disabled = true;
      await loadServerSessions(nextSessionOffset);
      renderSessionsList();
    });
    list.append(more);
  }
}
function empty(container, text) { container.append(element('p', 'empty-state', text)); }
function renderQuickTopics() {
  const container = $('quick-topics-list'); container.replaceChildren();
  const active = faqsState.filter(f => f.estadoActivo);
  const found = active.slice(0, 4);
  $('faq-count-label').textContent = `${active.length} disponibles`;
  if (!found.length) empty(container, faqLoadError ? 'La ayuda no está disponible en este momento.' : mode === 'unselected' ? 'Conecte el servicio o pruebe la demo.' : 'Pronto encontrará preguntas frecuentes aquí.');
  for (const faq of found) {
    const node = button('', 'topic-button', () => {
      if (chatBusy || operationBusy || checking) return;
      closeDialog('knowledge-modal'); switchView('chat', false);
      $('chat-input').value = faq.textoPregunta; syncControls(); $('chat-form').requestSubmit();
    });
    node.append(element('span', '', faq.textoPregunta));
    node.disabled = chatBusy || operationBusy || checking || mode === 'unselected';
    container.append(node);
  }
}
let documentEditor = null;
let replacingDocument = false;
let documentListRequest = 0;
function openKnowledge() {
  const connected = mode === 'api' && Boolean(currentUser);
  $('knowledge-documents').hidden = !connected;
  $('documents-signin').hidden = connected;
  renderQuickTopics();
  openDialog('knowledge-modal');
  if (connected) loadDocuments();
}
async function loadDocuments() {
  const owner = currentUser;
  const sequence = ++documentListRequest;
  const status = $('documents-status');
  const list = $('documents-list');
  status.textContent = 'Cargando documentos…';
  list.replaceChildren(); errorAt('documents-error', '');
  try {
    const query = new URLSearchParams({ q: $('document-search').value.trim() });
    const documents = await request(`${API_BASE}/documents?${query}`, apiOptions('GET'));
    if (sequence !== documentListRequest || owner !== currentUser) return;
    if (!Array.isArray(documents)) throw new ServiceError('No se pudo leer la lista de documentos.');
    status.textContent = documents.length ? `${documents.length} documentos disponibles para consultar` : 'No se encontraron documentos.';
    for (const document of documents) {
      const row = element('div', 'panel');
      row.append(element('p', '', document.name), element('p', 'muted',
        [document.category, document.shared ? 'Compartido' : 'Privado'].filter(Boolean).join(' · ')));
      const actions = element('div', 'action-row');
      actions.append(button('Consultar', 'btn btn-secondary', () => chooseDocument(document)));
      if (document.canEdit) {
        actions.append(button('Editar', 'btn btn-secondary', () => openDocumentEditor(document)));
        actions.append(button('Reemplazar archivo', 'btn btn-secondary', () => openDocumentEditor(document, true)));
        actions.append(button('Eliminar', 'btn btn-danger', () => deleteDocument(document)));
      }
      row.append(actions); list.append(row);
    }
  } catch (error) {
    if (sequence === documentListRequest && owner === currentUser) {
      status.textContent = '';
      errorAt('documents-error', error.message);
    }
  }
}
function chooseDocument(document) {
  resetAttachment();
  selectedDocument = document;
  renderAttachmentPreview();
  closeDialog('knowledge-modal'); switchView('chat', false); $('chat-input').focus();
}
function openDocumentEditor(document = null, replace = false) {
  closeDialog('knowledge-modal');
  documentEditor = document;
  replacingDocument = replace;
  $('document-form').reset();
  $('document-title').textContent = replace ? 'Reemplazar archivo' : document ? 'Editar documento' : 'Subir documento';
  $('document-file-field').hidden = Boolean(document) && !replace;
  $('document-file').required = !document || replace;
  $('document-metadata-fields').hidden = replace;
  $('document-name').required = !replace;
  $('document-name').value = document?.name || '';
  $('document-category').value = document?.category || '';
  $('document-shared').checked = Boolean(document?.shared);
  $('document-shared-field').hidden = !isAdmin();
  $('document-status').textContent = '';
  errorAt('document-error', '');
  openDialog('document-modal');
}
function uploadDocument(data, signal, replacementId) {
  return request(`${API_BASE}/documents${replacementId ? `/${replacementId}/content` : ''}`, {
    method: replacementId ? 'PUT' : 'POST', headers: { Authorization: `Bearer ${currentUser.token}` }, body: data, signal
  });
}
async function saveDocument(event) {
  event.preventDefault();
  if (!currentUser || mode !== 'api') return;
  await busyForm('document-form', async () => {
    const status = $('document-status');
    const file = $('document-file').files[0];
    const info = { name: $('document-name').value.trim(), category: $('document-category').value.trim(),
      shared: isAdmin() && $('document-shared').checked };
    errorAt('document-error', '');
    try {
      if (documentEditor && !replacingDocument) {
        await request(`${API_BASE}/documents/${documentEditor.id}`, apiOptions('PUT', info));
      } else {
        if (!file) throw new ServiceError('Selecciona un archivo.');
        const validation = validateAttachment(file);
        if (!validation.ok) throw new ServiceError(validation.reason);
        status.textContent = 'Subiendo y extrayendo texto…';
        const data = new FormData();
        data.append('file', file);
        if (!replacingDocument) for (const [name, value] of Object.entries(info)) data.append(name, value);
        await uploadDocument(data, undefined, replacingDocument ? documentEditor.id : null);
      }
      closeDialog('document-modal', true); openKnowledge();
      $('documents-status').focus();
      showToast('Documento guardado y disponible para consultas.');
    } catch (error) {
      errorAt('document-error', error.message);
    } finally {
      status.textContent = '';
    }
  });
}
async function deleteDocument(document) {
  closeDialog('knowledge-modal');
  const confirmed = await confirmAction('Eliminar documento', `Se eliminará «${document.name}» de la base de conocimiento.`, 'Eliminar documento');
  let errorMessage = '';
  if (confirmed && currentUser && mode === 'api') {
    try {
      await request(`${API_BASE}/documents/${document.id}`, apiOptions('DELETE'));
      if (selectedDocument?.id === document.id) resetAttachment();
      showToast('Documento eliminado.');
    } catch (error) { errorMessage = error.message; }
  }
  openKnowledge();
  if (errorMessage) errorAt('documents-error', errorMessage);
}
const welcomeCardDefinitions = [
  { title: 'Cuenta y acceso', text: 'Ingreso, contraseña y seguridad', icon: 'account', match: /cuenta|acceso|contrase|seguridad|usuario/i },
  { title: 'Pagos y facturación', text: 'Medios de pago, reembolsos y facturas', icon: 'card', match: /pago|factur|reembolso|cobro|tarjeta/i },
  { title: 'Horarios de atención', text: 'Canales y disponibilidad del servicio', icon: 'clock', match: /horario|atenci|disponibilidad|canal/i },
  { title: 'Más temas', text: 'Explora la base de conocimiento', icon: 'grid', more: true }
];
function renderWelcomeCards() {
  const container = $('welcome-topics'); container.replaceChildren();
  const active = faqsState.filter(f => f.estadoActivo);
  const blocked = chatBusy || operationBusy || checking || mode === 'unselected';
  for (const definition of welcomeCardDefinitions) {
    const suggestion = button('', 'suggestion-card', () => {
      if (blocked) return;
      if (definition.more) { openKnowledge(); return; }
      const faq = active.find(item => definition.match.test(`${item.categoria} ${item.textoPregunta}`));
      if (!faq) { switchView('help', false); $('help-search-input').focus(); return; }
      $('chat-input').value = faq.textoPregunta; syncControls(); $('chat-form').requestSubmit();
    });
    const tag = element('span', 'tagicon'); tag.setAttribute('aria-hidden', 'true'); tag.append(chatIcon(definition.icon));
    const arrow = element('span', 'suggestion-arrow'); arrow.setAttribute('aria-hidden', 'true'); arrow.append(chatIcon('arrow'));
    const words = element('span', 'words'); words.append(element('strong', '', definition.title), element('small', '', definition.text));
    suggestion.append(tag, words, arrow);
    suggestion.disabled = blocked;
    container.append(suggestion);
  }
}
async function setMessageFeedback(message, value, control) {
  const feedback = message.feedback === value ? null : value;
  if (!await mutateSession(mode === 'api' && currentUser && message.id, 'PUT', `messages/${message.id}/rating`,
    { positive: feedback === null ? null : feedback === 'up' })) return;
  message.feedback = feedback;
  saveSessions();
  for (const item of control.parentElement.querySelectorAll('[data-feedback]')) {
    item.setAttribute('aria-pressed', String(message.feedback === item.dataset.feedback));
  }
  showToast(message.feedback === 'up' ? 'Gracias por la valoración.' : message.feedback === 'down' ? 'Registramos que la respuesta puede mejorar.' : 'Valoración retirada.');
}
function plainText(markdown) {
  const container = renderReply(markdown);
  return container.textContent.replace(/\s+/g, ' ').trim();
}
function speakMessage(content) {
  if (!('speechSynthesis' in window)) { showToast('La lectura en voz alta no está disponible en este navegador.'); return; }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(plainText(content).slice(0, 4000));
  utterance.lang = 'es-CO'; utterance.rate = 1;
  window.speechSynthesis.speak(utterance);
  showToast('Leyendo la respuesta en voz alta.');
}
async function shareMessage(content) {
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Viora AI', text: content });
      return;
    } catch (error) { if (error.name === 'AbortError') return; }
  }
  await copyText(content, null);
}
function exportMessage(content) {
  const blob = new Blob([`# Respuesta de Viora AI\n\n${content}\n`], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = element('a');
  link.href = url; link.download = `Viora_${new Date().toISOString().slice(0, 10)}.md`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function printMessage(content) {
  const body = renderReply(content);
  body.querySelectorAll('button').forEach(control => control.remove());
  const sheet = $('print-reply');
  sheet.replaceChildren(element('h1', '', 'Respuesta de Viora AI'), body);
  document.body.classList.add('printing-reply');
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-reply');
    sheet.replaceChildren();
  }, { once: true });
  window.print();
}
function renderRelatedQuestions(message, row) {
  const session = getCurrentSession();
  if (!session) return;
  const index = session.messages.indexOf(message);
  const previousQuestion = [...session.messages.slice(0, index)].reverse().find(item => item.role === 'user')?.content || '';
  if (!previousQuestion) return;
  const matchingFaq = findLocalFaq(previousQuestion);
  const otherFaqs = publicFaqs().filter(faq => faq.id !== matchingFaq?.id && normalize(faq.textoPregunta) !== normalize(previousQuestion));
  const candidates = (matchingFaq
    ? otherFaqs.filter(faq => faq.categoria === matchingFaq.categoria)
    : searchFaqs(previousQuestion, otherFaqs)).slice(0, 3);
  if (!candidates.length) return;
  const wrap = element('div', 'related-questions');
  wrap.setAttribute('aria-label', 'Preguntas relacionadas');
  for (const faq of candidates) {
    const related = button(faq.textoPregunta, '', () => {
      if (chatBusy || operationBusy || checking) return;
      $('chat-input').value = faq.textoPregunta; syncControls(); $('chat-form').requestSubmit();
    });
    related.disabled = chatBusy || operationBusy || checking || mode === 'unselected';
    wrap.append(related);
  }
  row.append(wrap);
}
function renderChatMessages(forceScroll = false) {
  const box = $('chat-scroll-box');
  const nearBottom = box.scrollHeight - box.clientHeight - box.scrollTop < 70;
  const previousScroll = box.scrollTop;
  const container = $('chat-messages-container'); container.replaceChildren();
  const session = getCurrentSession();
  const live = streamingReply?.session === session && streamingReply?.answer;
  $('chat-welcome').hidden = Boolean(live || session?.messages.some(message => message.role === 'user'));
  updateChatTitle();
  if (!session) { empty(container, 'Su conversación aparecerá aquí cuando el servicio esté listo o pruebe la demo.'); return; }
  for (const message of session.messages) {
    if (message === session.messages[0] && message.role === 'bot'
      && message.content === '**Hola.** Cuénteme qué necesita y le ayudo a encontrar una respuesta.') continue;
    const row = element('article', `msg-row ${message.role === 'user' ? 'user' : 'bot'}`);
    // The welcome panel replaces the duplicate initial greeting.
    row.hidden = !$('chat-welcome').hidden && message.role === 'bot';
    const meta = element('div', 'message-meta');
    const date = new Date(message.timestamp);
    const time = element('time', '', Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }));
    if (!Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
    if (message.role === 'bot') {
      const logo = element('img'); logo.src = 'images/viora/mark.svg'; logo.alt = ''; logo.width = 26; logo.height = 26; meta.append(logo);
    }
    meta.append(element('strong', '', message.role === 'user' ? message.author || 'Tú' : 'Viora AI'), time);
    row.append(meta, message.role === 'bot' ? renderReply(message.content) : element('div', 'message-body', message.content));
    if (message.role === 'bot') {
      const actions = element('div', 'message-actions');
      const copy = button('', 'action-btn copy-reply', () => copyReply(message.content, copy));
      copy.setAttribute('aria-label', 'Copiar respuesta'); copy.title = 'Copiar respuesta'; copy.append(chatIcon('copy')); actions.append(copy);
      for (const [icon, label, value] of [['like', 'Me gusta', 'up'], ['dislike', 'No me gusta', 'down']]) {
        const vote = button('', 'action-btn', () => setMessageFeedback(message, value, vote));
        vote.dataset.feedback = value;
        vote.setAttribute('aria-label', label); vote.title = label;
        vote.setAttribute('aria-pressed', String(message.feedback === value));
        vote.append(chatIcon(icon)); actions.append(vote);
      }
      const regenerate = button('', 'action-btn', () => regenerateMessage(message));
      regenerate.setAttribute('aria-label', 'Regenerar respuesta'); regenerate.title = 'Regenerar respuesta';
      regenerate.append(chatIcon('regenerate')); actions.append(regenerate);
      const speak = button('', 'action-btn', () => speakMessage(message.content));
      speak.setAttribute('aria-label', 'Leer en voz alta'); speak.title = 'Leer en voz alta';
      speak.append(chatIcon('speak')); actions.append(speak);
      const share = button('', 'action-btn', () => shareMessage(message.content));
      share.setAttribute('aria-label', 'Compartir respuesta'); share.title = 'Compartir respuesta';
      share.append(chatIcon('share')); actions.append(share);
      const save = button('', 'action-btn', () => exportMessage(message.content));
      save.setAttribute('aria-label', 'Exportar respuesta en Markdown'); save.title = 'Exportar en Markdown';
      save.append(chatIcon('download')); actions.append(save);
      const print = button('', 'action-btn', () => printMessage(message.content));
      print.setAttribute('aria-label', 'Imprimir o guardar respuesta como PDF');
      print.title = 'Imprimir o guardar como PDF';
      print.append(chatIcon('source')); actions.append(print);
      if (Array.isArray(message.sources) && message.sources.length) {
        const sources = button('', 'action-btn', () => showToast(message.sources.join(' · ')));
        sources.setAttribute('aria-label', 'Ver fuentes'); sources.title = 'Ver fuentes';
        sources.append(chatIcon('source')); actions.append(sources);
      }
      row.append(actions);
      if (Array.isArray(message.sources) && message.sources.length) {
        row.append(element('p', 'message-sources', `Fuente: ${message.sources.join(' · ')}`));
      }
      renderRelatedQuestions(message, row);
    }
    container.append(row);
  }
  if (live) {
    const outgoing = element('article', 'msg-row user');
    outgoing.append(element('div', 'message-body', streamingReply.question));
    const incoming = element('article', 'msg-row bot');
    incoming.append(element('div', 'message-meta', 'Viora AI'), element('div', 'message-body stream-preview', streamingReply.answer));
    container.append(outgoing, incoming);
  }
  // A new conversation starts at its welcome panel, not at the greeting below it.
  box.scrollTop = !$('chat-welcome').hidden ? 0 : forceScroll || nearBottom ? box.scrollHeight : previousScroll;
  resizeComposer(); updateScrollButton(); syncControls();
}
let streamingReply = null;
function appendChatDelta(session, question, delta) {
  if (!streamingReply) streamingReply = { session, question, answer: '' };
  streamingReply.answer += delta;
  if (getCurrentSession() !== session) return;
  const preview = document.querySelector('.stream-preview');
  if (!preview) { renderChatMessages(true); return; }
  const box = $('chat-scroll-box');
  const atBottom = box.scrollHeight - box.clientHeight - box.scrollTop < 70;
  preview.textContent = streamingReply.answer;
  if (atBottom) box.scrollTop = box.scrollHeight;
  updateScrollButton();
}
function updateScrollButton() {
  const box = $('chat-scroll-box');
  const buttonNode = $('scroll-bottom');
  if (!buttonNode) return;
  const visibleMessages = $('chat-welcome').hidden;
  buttonNode.hidden = !visibleMessages || box.scrollHeight - box.clientHeight - box.scrollTop < 120;
}
async function performChat(rawText, { keepDraft = false, retryDocument = null } = {}) {
  if (mode === 'unselected' || chatBusy || operationBusy || checking) return false;
  const text = String(rawText || '').trim();
  if (!text || text.length > 1500) { errorAt('chat-error', 'Escriba una consulta de hasta 1500 caracteres.'); return false; }
  const targetSession = getCurrentSession();
  if (!targetSession) { errorAt('chat-error', 'No hay una conversación activa.'); return false; }
  historyRequest++;
  const attachment = keepDraft ? null : pendingAttachment;
  const useDocuments = mode === 'api' && currentUser && (retryDocument || attachment || (!keepDraft && selectedDocument));
  let outgoing = text;
  if (attachment && !useDocuments) {
    if (pendingAttachment.kind !== 'text') {
      errorAt('chat-error', 'Inicia sesión para analizar PDF, DOCX e imágenes. Sin una cuenta, puedes incluir un TXT o CSV corto como texto.');
      return false;
    }
    const heading = `${text}\n\n[Documento adjunto: ${pendingAttachment.name}]\n`;
    if (heading.length + pendingAttachment.text.length > 1500) {
      errorAt('chat-error', 'La consulta y el archivo de texto juntos deben caber en 1500 caracteres.');
      return false;
    }
    outgoing = heading + pendingAttachment.text;
  }
  const startedMode = mode;
  const author = currentUser?.nombre || 'Usuario';
  const timestamp = new Date().toISOString();
  chatBusy = true; activeChatController = new AbortController();
  errorAt('chat-error', ''); $('chat-input').removeAttribute('aria-invalid'); syncControls();
  $('chat-announcement').textContent = 'Consulta enviada. Esperando respuesta.';
  try {
    let dto;
    if (mode === 'api') {
      const payload = { sessionId: targetSession.sessionId, mensaje: outgoing };
      const language = $('response-language').value;
      if (language !== 'es') payload.idioma = language;
      if (useDocuments) {
        if (attachment && !attachment.id) {
          const data = new FormData();
          data.append('file', attachment.file);
          data.append('name', attachment.name);
          const uploaded = await uploadDocument(data, activeChatController.signal);
          attachment.id = uploaded.id;
        }
        payload.consultarDocumentos = true;
        payload.documentoId = retryDocument ? retryDocument.id : attachment?.id || selectedDocument?.id || null;
        if (!keepDraft && $('synthesize-documents').checked) payload.sintetizarDocumentos = true;
      }
      const options = apiOptions('POST', payload);
      options.headers.Accept = 'text/event-stream, application/json';
      dto = await request(`${API_BASE}/chat/send`, { ...options, signal: activeChatController.signal,
        onDelta: delta => appendChatDelta(targetSession, text, delta) }, 70000);
      if (!validHistory([dto])) throw new ServiceError('La respuesta recibida no es válida. Compruebe el historial antes de repetir la consulta.');
    } else {
      const reply = await generateDemoReply(outgoing, targetSession.messages, activeChatController.signal);
      if (activeChatController.signal.aborted) throw new DOMException('Respuesta detenida.', 'AbortError');
      dto = { conversacionId: Math.max(0, ...conversationsDb.map(c => Number(c.conversacionId) || 0)) + 1, sessionId: targetSession.sessionId, usuarioId: currentUser?.usuarioId || null, preguntaUsuario: outgoing, respuestaBot: reply, timestamp: new Date().toISOString() };
    }
    // Keep the result with the initiating session, not whichever session is now selected.
    streamingReply = null;
    targetSession.messages.push({ role: 'user', content: outgoing, author, timestamp });
    targetSession.messages.push({ role: 'bot', content: dto.respuestaBot, timestamp: dto.timestamp,
      id: dto.conversacionId, sources: dto.fuentes, documentId: dto.documentoId, searchedDocuments: dto.consultaDocumentos });
    if (mode === 'api' && currentUser) targetSession.server = true;
    if (targetSession.title === 'Nueva conversación' || targetSession.title === 'Consulta general') targetSession.title = text.slice(0, 60);
    if (mode === startedMode && sessionsState.includes(targetSession)) {
      if (!keepDraft) {
        targetSession.draft = '';
        if (targetSession.sessionId === currentSessionId) {
          $('chat-input').value = '';
          resetAttachment();
        }
      }
      conversationsDb.unshift(dto); saveSessions(); saveHistory(); renderSessionsList();
      if (targetSession.sessionId === currentSessionId) renderChatMessages();
      renderHistoryTable(); renderStats();
    }
    $('chat-announcement').textContent = targetSession.sessionId === currentSessionId ? `Viora AI: ${dto.respuestaBot}` : 'Se recibió una respuesta en la conversación de origen.';
    return true;
  } catch (error) {
    if (error.name === 'AbortError') {
      showToast('Respuesta detenida.');
      $('chat-announcement').textContent = 'Respuesta detenida.';
      return false;
    }
    errorAt('chat-error', error.message); $('chat-input').setAttribute('aria-invalid', 'true');
    $('chat-announcement').textContent = 'No se pudo completar la consulta. El texto se conservó.';
    return false;
  } finally {
    if (streamingReply) { streamingReply = null; renderChatMessages(); }
    activeChatController = null; chatBusy = false; syncControls();
  }
}
async function handleChatSubmit(event) {
  event.preventDefault();
  await performChat($('chat-input').value);
}
async function regenerateMessage(message) {
  if (chatBusy || operationBusy || checking) return;
  const session = getCurrentSession();
  if (!session) return;
  const index = session.messages.indexOf(message);
  const previousUser = [...session.messages.slice(0, index)].reverse().find(item => item.role === 'user');
  if (!previousUser) { showToast('No hay una consulta previa para regenerar.'); return; }
  const retryDocument = message.searchedDocuments ? { id: message.documentId || null } : null;
  await performChat(previousUser.content, { keepDraft: true, retryDocument });
}

const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const attachmentMimes = {
  pdf: ['application/pdf'],
  txt: ['text/plain'],
  csv: ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  png: ['image/png'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'], webp: ['image/webp']
};
function validateAttachment(file) {
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  if (!Object.hasOwn(attachmentMimes, extension)) return { ok: false, reason: 'Formato no permitido. Use PDF, TXT, DOCX, CSV, PNG, JPG o WEBP.' };
  if (file.size > ATTACHMENT_MAX_BYTES) return { ok: false, reason: 'El archivo supera el límite de 10 MB.' };
  if (!file.size || !attachmentMimes[extension].includes(file.type)) {
    return { ok: false, reason: 'El tipo MIME del archivo no coincide con su extensión.' };
  }
  const text = ['txt', 'csv'].includes(extension);
  return { ok: true, kind: text ? 'text' : 'binary', extension };
}
async function setPendingAttachment(file) {
  if (mode === 'unselected' || chatBusy || operationBusy || checking) return;
  const selection = ++attachmentSelection;
  const validation = validateAttachment(file);
  if (!validation.ok) { errorAt('chat-error', validation.reason); return; }
  let text = '';
  if (validation.kind === 'text' && !(mode === 'api' && currentUser)) {
    try { text = (await file.text()).trim(); }
    catch (_) {
      if (selection === attachmentSelection) errorAt('chat-error', 'No se pudo leer el archivo de texto.');
      return;
    }
    if (selection !== attachmentSelection || chatBusy) return;
    if (!text || text.length > 1400) {
      errorAt('chat-error', 'El archivo debe contener entre 1 y 1400 caracteres de texto.');
      return;
    }
  }
  pendingAttachment = { file, name: file.name.slice(0, 120), size: file.size, kind: validation.kind, extension: validation.extension, text };
  errorAt('chat-error', '');
  renderAttachmentPreview();
}
let attachmentSelection = 0;
let selectedDocument = null;
function resetAttachment() {
  attachmentSelection++;
  pendingAttachment = null;
  selectedDocument = null;
  $('synthesize-documents').checked = false;
  renderAttachmentPreview();
}
function renderAttachmentPreview() {
  const preview = $('attachment-preview');
  preview.replaceChildren();
  const document = pendingAttachment || selectedDocument;
  $('synthesize-label').hidden = !document || mode !== 'api' || !currentUser;
  if (!document) { preview.hidden = true; return; }
  const name = element('strong', '', document.name);
  const note = element('small', '', mode === 'api' && currentUser ? 'Búsqueda de fragmentos' :
    pendingAttachment.kind === 'text' ? 'Se incluirá en el mensaje' : 'Requiere iniciar sesión');
  const remove = button('', 'icon', () => { resetAttachment(); errorAt('chat-error', ''); });
  remove.setAttribute('aria-label', 'Quitar adjunto'); remove.title = 'Quitar adjunto'; remove.append(chatIcon('trash'));
  preview.append(name, note, remove);
  preview.hidden = false;
  syncControls();
}
function resizeComposer() {
  const input = $('chat-input');
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
}
function saveDraft() {
  const session = getCurrentSession();
  if (session) {
    session.draft = $('chat-input').value;
    saveSessions();
  }
}
function initializeVoice() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const buttonNode = $('mic-button');
  if (!SpeechRecognition) {
    buttonNode.disabled = true;
    buttonNode.title = 'El dictado por voz no está disponible en este navegador.';
    buttonNode.setAttribute('aria-label', 'Dictado por voz no disponible');
    return;
  }
  let recognition = null;
  buttonNode.addEventListener('click', () => {
    if (recognition) { recognition.stop(); recognition = null; buttonNode.setAttribute('aria-pressed', 'false'); return; }
    recognition = new SpeechRecognition();
    recognition.lang = 'es-CO'; recognition.interimResults = false; recognition.maxAlternatives = 1;
    buttonNode.setAttribute('aria-pressed', 'true');
    recognition.onresult = event => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        $('chat-input').value = `${$('chat-input').value}${$('chat-input').value ? ' ' : ''}${transcript}`.slice(0, 1500);
        saveDraft(); resizeComposer(); syncControls(); $('chat-input').focus();
      }
    };
    recognition.onerror = () => showToast('No se pudo completar el dictado por voz.');
    recognition.onend = () => { recognition = null; buttonNode.setAttribute('aria-pressed', 'false'); };
    try { recognition.start(); }
    catch (_) { recognition = null; buttonNode.setAttribute('aria-pressed', 'false'); showToast('El dictado por voz no pudo iniciarse.'); }
  });
}

function normalize(value) { return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function searchFaqs(query, faqs, threshold = 0.35) {
  const text = normalize(query.trim());
  if (!text) return faqs;
  const entries = faqs.map(faq => ({ faq, question: normalize(faq.textoPregunta), category: normalize(faq.categoria), answer: normalize(faq.respuestas[0]?.textoRespuesta || '') }));
  if (typeof Fuse === 'undefined') return entries.filter(f => `${f.question} ${f.category} ${f.answer}`.includes(text)).map(f => f.faq);
  const index = new Fuse(entries, {
    keys: [{ name: 'question', weight: 0.65 }, { name: 'category', weight: 0.25 }, { name: 'answer', weight: 0.1 }],
    threshold, ignoreLocation: true, minMatchCharLength: Math.min(2, text.length), shouldSort: true
  });
  return index.search(text).map(result => result.item.faq);
}
function findLocalFaq(text) {
  const active = faqsState.filter(f => f.estadoActivo);
  const query = normalize(text);
  const exact = active.find(f => normalize(f.textoPregunta) === query);
  if (exact) return exact;
  const stops = new Set(['como', 'cual', 'cuales', 'donde', 'cuando', 'para', 'puedo', 'sobre', 'quiero', 'saber', 'tengo', 'necesito', 'hola']);
  const tokens = [...new Set(query.split(/\W+/).filter(t => t.length >= 4 && !stops.has(t)))];
  const votes = new Map();
  for (const token of tokens) {
    // Restrict local answers to FAQ question/category matches, not arbitrary prose.
    const candidates = searchFaqs(token, active.map(f => ({ ...f, respuestas: [] })), 0.25);
    for (const [rank, faq] of candidates.entries()) votes.set(faq.id, (votes.get(faq.id) || 0) + 1 / (rank + 1));
  }
  return active.filter(f => votes.has(f.id)).sort((a, b) => votes.get(b.id) - votes.get(a.id))[0] || null;
}
function localReply(text) {
  const query = normalize(text);
  if (/^(hola|buenas|buenos dias|saludos|que tal|como estas)\b/.test(query)) return '¡Hola! ¿En qué puedo ayudarle? Puede consultar horarios, pagos, acceso, reembolsos y PQR.';
  const matched = findLocalFaq(text);
  if (matched) return matched.respuestas[0]?.textoRespuesta || 'La pregunta aún no tiene respuesta oficial.';
  return 'La demo local solo consulta las FAQs y responde saludos. Para preguntas generales, conecte la API o elija un proveedor externo en Conexión, revisando primero el aviso de privacidad.';
}
async function generateDemoReply(text, historyMessages, signal) {
  if (aiConfig.provider === 'local') return localReply(text);
  if (!aiConfig.consent) throw new ServiceError('Autorice el envío externo en Conexión antes de continuar.');
  const system = 'Responde en español con tono claro, útil y amable. Puedes saludar y responder preguntas generales. Para información de la entidad usa exclusivamente estas FAQs de demostración; si falta información, dilo: ' + faqsState.filter(f => f.estadoActivo).map(f => `${f.textoPregunta}: ${f.respuestas[0]?.textoRespuesta || ''}`).join('\n');
  const recent = historyMessages.filter(m => m.role === 'user' || m.role === 'bot').slice(-6).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }));
  while (recent[0]?.role === 'assistant') recent.shift();
  recent.push({ role: 'user', content: text });
  let data;
  if (aiConfig.provider === 'gemini') {
    data = await request('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': aiConfig.apiKey },
      body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: recent.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })) })
    });
    const reply = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
    if (reply?.trim()) return reply.trim();
  } else {
    const openai = aiConfig.provider === 'openai';
    data = await request(openai ? 'https://api.openai.com/v1/chat/completions' : 'https://text.pollinations.ai/openai', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', ...(openai ? { Authorization: `Bearer ${aiConfig.apiKey}` } : {}) },
      body: JSON.stringify({ model: openai ? 'gpt-4o-mini' : 'openai', messages: [{ role: 'system', content: system }, ...recent], temperature: 0.4 })
    });
    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply === 'string' && reply.trim()) return reply.trim();
  }
  throw new ServiceError('El proveedor no devolvió una respuesta. No se consultó otro servicio. Puede elegir «Solo FAQs locales» en Conexión.');
}

function renderHelp() {
  const query = $('help-search-input').value.trim();
  const results = searchFaqs(query, publicFaqs());
  $('help-results').textContent = `${results.length} respuestas disponibles${query ? ' para su búsqueda' : ''}.`;
  const list = $('help-list'); list.replaceChildren();
  if (!results.length) empty(list, faqLoadError ? 'No pudimos cargar la ayuda. Intente más tarde o vuelva al chat.' : query ? 'No encontramos una respuesta. Pruebe otra palabra o pregunte en el chat.' : 'Todavía no hay respuestas disponibles.');
  for (const faq of results) {
    const details = element('details', 'help-item');
    details.append(element('summary', '', faq.textoPregunta));
    const answer = renderReply(faq.respuestas[0]?.textoRespuesta || 'Pronto publicaremos una respuesta.');
    answer.classList.remove('message-body'); answer.classList.add('help-answer');
    answer.append(button('Preguntar en el chat', 'btn btn-quiet', () => {
      switchView('chat', false); $('chat-input').value = faq.textoPregunta; syncControls(); $('chat-input').focus();
    }));
    details.append(answer); list.append(details);
  }
}
function renderFaqsTable() {
  if (!isAdmin()) {
    $('faqs-table-body').replaceChildren(); $('faq-category-pills').replaceChildren();
    $('faq-results').textContent = ''; $('faq-actions-heading').hidden = true;
    return;
  }
  const categories = ['Todas', ...new Set(faqsState.map(f => f.categoria))];
  if (!categories.includes(selectedFaqCategory)) selectedFaqCategory = 'Todas';
  const pills = $('faq-category-pills'); pills.replaceChildren();
  for (const category of categories) {
    const node = button(category, `btn ${selectedFaqCategory === category ? 'btn-primary' : 'btn-secondary'}`, () => {
      selectedFaqCategory = category; renderFaqsTable();
      [...$('faq-category-pills').children].find(item => item.textContent === category)?.focus();
    });
    node.setAttribute('aria-pressed', String(selectedFaqCategory === category)); pills.append(node);
  }
  const query = $('faq-search-input').value.trim();
  const scoped = faqsState.filter(f => selectedFaqCategory === 'Todas' || f.categoria === selectedFaqCategory);
  const filtered = searchFaqs(query, scoped);
  $('faq-results').textContent = faqLoadError ? 'El directorio no se pudo actualizar. Los datos previos, si existen, se conservan.' : `${filtered.length} preguntas encontradas${query ? ' · coincidencias aproximadas' : ''}.`;
  $('faq-actions-heading').hidden = !isAdmin();
  const body = $('faqs-table-body'); body.replaceChildren();
  if (!filtered.length) {
    const row = element('tr'); const cell = element('td'); cell.colSpan = isAdmin() ? 6 : 5;
    empty(cell, faqLoadError ? 'No se pudo cargar el directorio. Compruebe la API.' : mode === 'unselected' ? 'Seleccione una conexión para cargar las preguntas.' : query ? 'No hay coincidencias. Pruebe con otra palabra.' : 'No hay preguntas en esta categoría.');
    row.append(cell); body.append(row); return;
  }
  for (const faq of filtered) {
    const row = element('tr');
    for (const value of [`#${faq.id}`, faq.categoria, faq.textoPregunta, faq.respuestas[0]?.textoRespuesta || 'Sin respuesta oficial']) row.append(element('td', '', value));
    const state = element('td'); state.append(element('span', `tag${faq.estadoActivo ? ' tag-success' : ''}`, faq.estadoActivo ? 'Activa' : 'Inactiva')); row.append(state);
    if (isAdmin()) {
      const actions = element('td');
      const edit = button('Editar', 'btn btn-secondary', () => openFaqEditor(faq.id));
      const remove = button('Eliminar', 'btn btn-secondary btn-danger', () => deleteFaqItem(faq.id));
      for (const node of [edit, remove]) { node.dataset.mutation = ''; node.disabled = chatBusy || operationBusy || checking; }
      actions.append(edit, remove); row.append(actions);
    }
    body.append(row);
  }
}
function openFaqEditor(id = null) {
  if (!isAdmin() || operationBusy || chatBusy || checking) return;
  const faq = faqsState.find(f => f.id === id);
  $('faq-form').reset(); errorAt('faq-error', ''); $('faq-sync-warning').hidden = true;
  $('faq-form').querySelector('[type="submit"]').disabled = false;
  clearFieldErrors('faq-form');
  $('faq-modal-title').textContent = id ? `Editar pregunta #${id}` : 'Registrar pregunta frecuente';
  $('edit-faq-id').value = id || '';
  $('edit-faq-categoria').value = faq?.categoria || '';
  $('edit-faq-estado').value = String(faq?.estadoActivo ?? true);
  $('edit-faq-pregunta').value = faq?.textoPregunta || '';
  $('edit-faq-respuesta').value = faq?.respuestas[0]?.textoRespuesta || '';
  openDialog('faq-modal');
}
function clearFieldErrors(formId) { $(formId).querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid')); }
function formFailure(formId, errorId, error) {
  errorAt(errorId, error.message);
  const mapping = formId === 'auth-form' ? { Email: 'auth-email', Password: 'auth-password' } : { Categoria: 'edit-faq-categoria', TextoPregunta: 'edit-faq-pregunta', TextoRespuesta: 'edit-faq-respuesta' };
  for (const [key, id] of Object.entries(mapping)) if (Object.keys(error.fields || {}).some(k => k.toLowerCase() === key.toLowerCase())) $(id).setAttribute('aria-invalid', 'true');
}
async function busyForm(formId, action) {
  if (operationBusy || chatBusy || checking) return;
  operationBusy = true;
  const form = $(formId); const submit = form.querySelector('[type="submit"]');
  const original = submit.textContent;
  const controls = [...form.querySelectorAll('input, textarea, select')].map(node => [node, node.disabled]);
  for (const [node] of controls) node.disabled = true;
  form.setAttribute('aria-busy', 'true'); submit.textContent = 'Procesando…'; submit.disabled = true; syncControls();
  try { await action(); }
  finally {
    operationBusy = false; form.setAttribute('aria-busy', 'false'); submit.textContent = original;
    for (const [node, wasDisabled] of controls) node.disabled = wasDisabled;
    submit.disabled = formId === 'faq-form' && !$('faq-sync-warning').hidden;
    syncControls();
  }
}
async function saveFaqForm(event) {
  event.preventDefault();
  if (!isAdmin() || !$('faq-sync-warning').hidden) return;
  await busyForm('faq-form', async () => {
    errorAt('faq-error', ''); clearFieldErrors('faq-form');
    const id = Number($('edit-faq-id').value) || null;
    const payload = { categoria: $('edit-faq-categoria').value.trim(), textoPregunta: $('edit-faq-pregunta').value.trim(), textoRespuesta: $('edit-faq-respuesta').value.trim(), estadoActivo: $('edit-faq-estado').value === 'true' };
    if (!payload.categoria || !payload.textoPregunta || !payload.textoRespuesta) { errorAt('faq-error', 'Complete los campos con contenido, no solo espacios.'); return; }
    try {
      if (mode === 'api') {
        await request(`${API_BASE}/faqs${id ? `/${id}` : ''}`, apiOptions(id ? 'PUT' : 'POST', payload));
        try {
          const updated = await request(`${API_BASE}/faqs`, apiOptions('GET'));
          if (!validFaqs(updated)) throw new ServiceError('Formato de directorio inválido.');
          faqsState = updated; faqLoadError = false;
        } catch (_) { $('faq-sync-warning').hidden = false; faqLoadError = true; renderFaqsTable(); return; }
      } else {
        const nextId = id || Math.max(0, ...faqsState.map(f => f.id)) + 1;
        const updated = { id: nextId, ...payload, respuestas: [{ id: nextId, preguntaId: nextId, textoRespuesta: payload.textoRespuesta, ultimaActualizacion: new Date().toISOString() }] };
        faqsState = id ? faqsState.map(f => f.id === id ? updated : f) : [...faqsState, updated];
        store('nexus_v3_demo_faqs', faqsState);
      }
      closeDialog('faq-modal', true); renderHelp(); renderFaqsTable(); renderQuickTopics(); renderWelcomeCards(); renderHistoryTable();
      showToast(mode === 'api' ? 'La API confirmó el guardado.' : 'Directorio demo actualizado en memoria; se intentó guardar en este navegador.');
    } catch (error) { formFailure('faq-form', 'faq-error', error); }
  });
}
async function deleteFaqItem(id) {
  if (!isAdmin() || operationBusy || chatBusy || checking) return;
  if (!await confirmAction('Eliminar pregunta frecuente', mode === 'api' ? `Se eliminará la pregunta #${id} y sus respuestas del servidor.` : `Se eliminará la pregunta #${id} solo del directorio demo.`, 'Eliminar pregunta')) return;
  operationBusy = true; syncControls();
  try {
    if (!isAdmin()) return;
    if (mode === 'api') await request(`${API_BASE}/faqs/${id}`, apiOptions('DELETE'));
    faqsState = faqsState.filter(f => f.id !== id);
    if (mode === 'demo') store('nexus_v3_demo_faqs', faqsState);
    renderHelp(); renderFaqsTable(); renderQuickTopics(); renderWelcomeCards(); renderHistoryTable(); showToast('Pregunta eliminada del directorio seleccionado.');
  } catch (error) { report(error.message); }
  finally { operationBusy = false; syncControls(); }
}

function renderHistoryTable() {
  if (!isAdmin()) {
    $('sql-table-body').replaceChildren(); $('history-scope').textContent = '';
    for (const id of ['kpi-total-chats', 'kpi-unique-sessions', 'kpi-active-faqs']) $(id).textContent = '—';
    syncControls(); return;
  }
  $('history-scope').textContent = mode === 'api' ? 'Copia local de respuestas confirmadas por la API para la identidad actual. No es el historial global del servidor.' : 'Datos locales de la demo, separados de la API. Las cifras solo describen esta bitácora del navegador.';
  $('kpi-total-chats').textContent = conversationsDb.length;
  $('kpi-unique-sessions').textContent = new Set(conversationsDb.map(c => c.sessionId)).size;
  $('kpi-active-faqs').textContent = faqsState.filter(f => f.estadoActivo).length;
  const body = $('sql-table-body'); body.replaceChildren();
  if (!conversationsDb.length) { const row = element('tr'); const cell = element('td'); cell.colSpan = 6; empty(cell, 'Todavía no hay consultas confirmadas en esta bitácora local.'); row.append(cell); body.append(row); }
  for (const record of conversationsDb) {
    const row = element('tr');
    for (const value of [record.conversacionId, record.sessionId.slice(0, 8).toUpperCase(), record.usuarioId ? `ID #${record.usuarioId}` : 'Visitante', record.preguntaUsuario, record.respuestaBot, new Date(record.timestamp).toLocaleString('es-CO')]) row.append(element('td', '', value));
    body.append(row);
  }
  syncControls();
}
let statsRequest = 0;
async function renderStats() {
  const sequence = ++statsRequest;
  const chart = $('stats-chart');
  const noData = $('stats-empty');
  const loading = $('stats-loading');
  loading.hidden = true;
  $('stats-description').textContent = mode === 'api'
    ? 'Actividad global de PostgreSQL. Fechas en UTC.'
    : 'Actividad de la bitácora de demostración de este navegador.';
  chart.replaceChildren();
  chart.hidden = true;
  noData.hidden = true;
  const from = $('stats-from').value;
  const to = $('stats-to').value;
  const reversed = Boolean(from && to && from > to);
  const failure = reversed ? 'La fecha Desde no puede ser posterior a la fecha Hasta.'
    : mode === 'demo' && unreadableKeys.has(cacheKey('history')) ? 'No se pudo leer la bitácora local.' : '';
  errorAt('stats-error', isAdmin() ? failure : '');
  if (!isAdmin() || failure) {
    for (const id of ['stats-total', 'stats-sessions', 'stats-positive']) $(id).textContent = '—';
    return;
  }
  if (mode === 'api') {
    if (currentView !== 'stats') return;
    for (const id of ['stats-total', 'stats-sessions', 'stats-positive']) $(id).textContent = '—';
    loading.hidden = false;
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    try {
      const stats = await request(`${API_BASE}/admin/stats?${params}`, apiOptions('GET'));
      if (sequence !== statsRequest || !isAdmin() || currentView !== 'stats') return;
      if (!stats || !Number.isInteger(stats.total) || !Number.isInteger(stats.sessions)
        || !Number.isInteger(stats.positive) || !Array.isArray(stats.days)
        || !stats.days.every(day => day && typeof day.day === 'string' && Number.isInteger(day.total))) {
        throw new ServiceError('Las estadísticas recibidas no son válidas.');
      }
      $('stats-total').textContent = stats.total;
      $('stats-sessions').textContent = stats.sessions;
      $('stats-positive').textContent = stats.positive;
      renderStatsChart(new Map(stats.days.map(day => [day.day, day.total])));
    } catch (error) {
      if (sequence === statsRequest && isAdmin() && currentView === 'stats') errorAt('stats-error', error.message);
    } finally {
      if (sequence === statsRequest) loading.hidden = true;
    }
    return;
  }
  const dayFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayKey = timestamp => dayFormat.format(new Date(timestamp));
  const inRange = ({ timestamp }) => {
    if (!Number.isFinite(Date.parse(timestamp))) return false;
    const day = dayKey(timestamp);
    return (!from || day >= from) && (!to || day <= to);
  };
  const records = conversationsDb.filter(inRange);
  $('stats-total').textContent = records.length;
  $('stats-sessions').textContent = new Set(records.map(record => record.sessionId)).size;
  const positive = sessionsState.flatMap(session => session.messages)
    .filter(message => message.feedback === 'up' && inRange(message)).length;
  $('stats-positive').textContent = positive;
  const days = new Map();
  for (const record of records) {
    const key = dayKey(record.timestamp);
    days.set(key, (days.get(key) || 0) + 1);
  }
  renderStatsChart(days);
}
function renderStatsChart(days) {
  $('stats-empty').hidden = days.size > 0;
  const chart = $('stats-chart');
  chart.hidden = days.size === 0;
  const keys = [...days.keys()].sort().slice(-7);
  const max = Math.max(...keys.map(key => days.get(key)), 1);
  for (const key of keys) {
    const bar = element('div', 'chart-bar');
    const value = days.get(key);
    const column = element('span');
    column.style.height = `${Math.max(2, Math.round((value / max) * 140))}px`;
    column.title = `${key}: ${value} consulta(s)`;
    bar.append(column, element('small', '', key.slice(5).replace('-', '/')));
    chart.append(bar);
  }
  chart.setAttribute('aria-label', `Consultas por día: ${keys.map(key => `${key}, ${days.get(key)}`).join('; ')}`);
}
function csvCell(value) {
  let text = String(value ?? '');
  // Prevent formula injection, including whitespace/control-prefixed formulas.
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}
function exportHistoryCsv() {
  if (!isAdmin() || !conversationsDb.length) return;
  const rows = [['ID', 'SessionId', 'UsuarioId', 'Pregunta', 'Respuesta', 'Fecha'], ...conversationsDb.map(c => [c.conversacionId, c.sessionId, c.usuarioId ?? 'Visitante', c.preguntaUsuario, c.respuestaBot, c.timestamp])];
  const blob = new Blob(['\uFEFF', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = element('a');
  link.href = url; link.download = `Historial_${mode}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function clearHistoryLog() {
  if (!isAdmin() || operationBusy || chatBusy || checking || !conversationsDb.length) return;
  if (!await confirmAction('Limpiar historial local', 'Se vaciará únicamente esta bitácora en este navegador. No se borran las conversaciones del panel ni los registros del servidor.', 'Limpiar historial local')) return;
  if (unreadableKeys.has(cacheKey('history'))) { report('No se borró el almacenamiento que no se pudo leer. Revíselo antes de continuar.'); return; }
  if (!store(cacheKey('history'), [])) return;
  conversationsDb = []; renderHistoryTable(); showToast('Bitácora local vaciada. El servidor no fue modificado.');
}

function openAuthModal() {
  if (mode === 'unselected') { report('Conecte la API o elija la demo antes de iniciar sesión.'); return; }
  $('auth-form').reset(); clearFieldErrors('auth-form'); errorAt('auth-error', '');
  $('demo-accounts').hidden = mode !== 'demo';
  $('demo-accounts').open = false;
  $('auth-mode-description').textContent = mode === 'demo' ? 'Acceso simulado para probar roles en la demo. No se guarda su contraseña ni se genera un token real.' : 'Autenticación real contra la API. El token se conserva solo en memoria hasta cerrar o recargar esta página.';
  openDialog('auth-modal');
}
async function submitAuthForm(event) {
  event.preventDefault();
  await busyForm('auth-form', async () => {
    errorAt('auth-error', ''); clearFieldErrors('auth-form');
    const email = $('auth-email').value.trim(); const password = $('auth-password').value;
    try {
      if (mode === 'api') {
        const user = await request(`${API_BASE}/auth/login`, apiOptions('POST', { email, password }));
        if (!user?.token || !Number.isInteger(user.usuarioId) || !['Admin', 'User'].includes(user.rol)) throw new ServiceError('Respuesta de autenticación no válida.');
        currentUser = user; loadScope();
        try {
          const updated = await request(`${API_BASE}/faqs`, apiOptions('GET'));
          if (!validFaqs(updated)) throw new ServiceError('No se pudo actualizar el directorio.');
          faqsState = updated; faqLoadError = false;
        } catch (_) { faqLoadError = true; report('La sesión se abrió, pero no pudimos actualizar la ayuda. Intente cargarla nuevamente.'); }
        if (!currentUser) throw new ServiceError('Su sesión no pudo validarse. Inicie sesión nuevamente.');
        await loadServerSessions();
        if (!currentUser) throw new ServiceError('Su sesión no pudo validarse. Inicie sesión nuevamente.');
      } else if (mode === 'demo') {
        const admin = email.toLowerCase() === 'admin@chatbot.com' && password === 'Admin123!';
        const user = email.toLowerCase() === 'usuario@chatbot.com' && password === 'User123!';
        if (!admin && !user) throw new ServiceError('Credenciales demo incorrectas. Use las cuentas de prueba indicadas.');
        currentUser = { usuarioId: admin ? 1 : 2, nombre: admin ? 'Administrador demo' : 'Usuario demo', rol: admin ? 'Admin' : 'User' };
        faqsState = readStored('nexus_v3_demo_faqs', validFaqs, structuredClone(seedFaqs));
        loadScope();
      } else throw new ServiceError('Seleccione una conexión.');
      $('auth-password').value = '';
      if ($('app-error').dataset.source === 'auth') $('app-error').hidden = true;
      closeDialog('auth-modal', true); renderAll(); showToast('Sesión iniciada.');
    } catch (error) { formFailure('auth-form', 'auth-error', error); }
  });
}
function logoutUser() { currentUser = null; if (mode !== 'unselected') loadScope(); renderAll(); showToast('Sesión cerrada.'); }
async function openSupport() {
  openDialog('notifications-modal');
  await refreshSupport();
}
async function refreshSupport() {
  const owner = currentUser;
  const connected = mode === 'api' && Boolean(owner);
  $('support-form').hidden = !connected;
  const status = $('support-status');
  const list = $('support-requests');
  list.replaceChildren(); errorAt('support-error', '');
  status.textContent = connected ? 'Cargando solicitudes…' : 'Inicia sesión en el servicio para solicitar atención humana.';
  if (!connected) return;
  try {
    const tickets = await request(`${API_BASE}/support`, apiOptions('GET'));
    if (currentUser !== owner) return;
    if (!Array.isArray(tickets)) throw new ServiceError('No se pudieron leer tus solicitudes.');
    const unread = tickets.filter(ticket => ticket.repliedAt && !ticket.readAt).length;
    status.textContent = tickets.length ? `${unread} respuestas nuevas` : 'Aún no has enviado solicitudes.';
    for (const ticket of tickets) {
      const card = element('article', 'panel');
      card.append(element('h3', '', new Date(ticket.createdAt).toLocaleString()),
        element('p', '', ticket.message), element('p', 'muted', ticket.reply || 'Pendiente de respuesta'));
      if (ticket.repliedAt && !ticket.readAt) {
        const read = button('Marcar como leída', 'btn btn-secondary', async () => {
          read.disabled = true;
          try {
            await request(`${API_BASE}/support/${ticket.id}/read`, apiOptions('PUT'));
            await refreshSupport();
          } catch (error) { errorAt('support-error', error.message); read.disabled = false; }
        });
        card.append(read);
      }
      list.append(card);
    }
  } catch (error) {
    if (currentUser === owner) { status.textContent = ''; errorAt('support-error', error.message); }
  }
}
async function submitSupport(event) {
  event.preventDefault();
  if (!currentUser || mode !== 'api') return;
  await busyForm('support-form', async () => {
    try {
      await request(`${API_BASE}/support`, apiOptions('POST', { message: $('support-message').value.trim() }));
      $('support-message').value = '';
      await refreshSupport();
      showToast('Solicitud enviada al equipo de atención.');
    } catch (error) { errorAt('support-error', error.message); }
  });
}
async function openAdminTool(tool, after = 0) {
  if (!isAdmin() || mode !== 'api') return;
  const owner = currentUser;
  const list = $('admin-tools-list');
  const status = $('admin-tools-status');
  const path = { users: `/admin/users?after=${after}`, service: '/admin/service', support: '/support/inbox' }[tool];
  $('admin-tools-title').textContent = { users: 'Usuarios registrados', service: 'Estado y configuración', support: 'Solicitudes de atención' }[tool];
  status.textContent = 'Cargando…';
  list.replaceChildren(); errorAt('admin-tools-error', '');
  if (!$('admin-tools-modal').open) openDialog('admin-tools-modal');
  try {
    const result = await request(`${API_BASE}${path}`, apiOptions('GET'));
    if (currentUser !== owner) return;
    if (tool === 'service') {
      status.textContent = 'La API respondió correctamente. Esto no verifica disponibilidad del proveedor de IA.';
      const details = element('dl');
      for (const [label, value] of [
        ['Proveedor principal', result.provider],
        ['Credencial del proveedor', result.credentialConfigured ? 'Configurada' : 'No configurada'],
        ['Límite por IP', `${result.chatPermitLimit} solicitudes cada ${result.chatWindowSeconds} segundos`],
        ['Tamaño máximo de archivo', `${result.maximumAttachmentBytes / (1024 * 1024)} MB`],
        [`Desde ${new Date(result.startedAt).toLocaleString()}`, `${result.failures} errores HTTP 5xx · ${result.throttled} solicitudes limitadas`]
      ]) details.append(element('dt', '', label), element('dd', '', value));
      const form = element('form', 'panel');
      const label = element('label', '', 'Instrucciones adicionales del asistente');
      const field = element('textarea', 'form-input');
      field.rows = 4; field.maxLength = 1500; field.value = result.instructions || '';
      label.append(field);
      const save = element('button', 'btn btn-primary', 'Guardar instrucciones');
      form.append(label, save);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        save.disabled = true; errorAt('admin-tools-error', '');
        try {
          await request(`${API_BASE}/admin/service`, apiOptions('PUT', { instructions: field.value }));
          status.textContent = 'Instrucciones guardadas en el servidor.';
        } catch (error) { errorAt('admin-tools-error', error.message); }
        finally { save.disabled = false; }
      });
      list.append(details, form);
      return;
    }
    if (!Array.isArray(result)) throw new ServiceError('No se recibieron registros válidos.');
    status.textContent = result.length ? '' : 'No hay registros para mostrar.';
    if (tool === 'users') {
      for (const user of result) {
        const card = element('article', 'panel');
        card.append(element('h3', '', user.nombre), element('p', '', user.email), element('p', 'muted', user.rol));
        list.append(card);
      }
      if (result.length === 50) list.append(button('Página siguiente', 'btn btn-secondary', () => openAdminTool('users', result.at(-1).id)));
    } else {
      for (const ticket of result) {
        const form = element('form', 'panel');
        const field = element('textarea', 'form-input');
        field.required = true; field.maxLength = 3000; field.rows = 3;
        field.setAttribute('aria-label', `Respuesta para la solicitud de la cuenta ${ticket.ownerId}`);
        const send = element('button', 'btn btn-primary', 'Enviar respuesta');
        form.append(element('h3', '', `Solicitud de la cuenta ${ticket.ownerId}`), element('p', '', ticket.message), field, send);
        form.addEventListener('submit', async event => {
          event.preventDefault();
          send.disabled = true;
          try {
            await request(`${API_BASE}/support/inbox/${ticket.id}`, apiOptions('PUT', { reply: field.value.trim() }));
            await openAdminTool('support');
          } catch (error) { errorAt('admin-tools-error', error.message); send.disabled = false; }
        });
        list.append(form);
      }
    }
  } catch (error) {
    if (currentUser === owner) { status.textContent = ''; errorAt('admin-tools-error', error.message); }
  }
}
function openSettingsModal() {
  if (!isAdmin()) return;
  $('ai-provider-select').value = aiConfig.provider; $('ai-apikey-input').value = aiConfig.apiKey; $('external-consent').checked = aiConfig.consent;
  $('ai-provider-select').disabled = mode !== 'demo';
  errorAt('settings-error', ''); toggleApiKeyBox(); openDialog('settings-modal');
}
function toggleApiKeyBox() {
  const provider = $('ai-provider-select').value;
  $('ai-apikey-box').hidden = !['gemini', 'openai'].includes(provider);
  $('ai-apikey-input').required = ['gemini', 'openai'].includes(provider);
  $('external-consent-box').hidden = provider === 'local';
}
function saveSettingsForm(event) {
  event.preventDefault();
  if (!isAdmin()) return;
  if (mode !== 'demo') { closeDialog('settings-modal'); return; }
  const provider = $('ai-provider-select').value;
  if (provider !== 'local' && !$('external-consent').checked) { errorAt('settings-error', 'Confirme que autoriza el envío al proveedor seleccionado.'); return; }
  if (['gemini', 'openai'].includes(provider) && !$('ai-apikey-input').value.trim()) { errorAt('settings-error', 'Ingrese una clave temporal o seleccione Solo FAQs locales.'); return; }
  aiConfig = { provider, apiKey: ['gemini', 'openai'].includes(provider) ? $('ai-apikey-input').value.trim() : '', consent: provider !== 'local' && $('external-consent').checked };
  closeDialog('settings-modal'); showToast('Preferencias temporales aplicadas. No se guardaron claves en el navegador.');
}

function openDialog(id) {
  const dialog = $(id);
  if (document.querySelector('dialog[open]')) return;
  dialogTriggers.set(dialog, document.activeElement); dialog.showModal();
  const first = dialog.querySelector('[autofocus], input:not([type="hidden"]), textarea, select, button');
  first?.focus();
}
function closeDialog(id, force = false) {
  const dialog = $(id);
  if (!force && dialog.querySelector('[aria-busy="true"]')) return;
  dialog.close();
}
function confirmAction(title, description, accept) {
  if (document.querySelector('dialog[open]')) return Promise.resolve(false);
  $('confirm-title').textContent = title; $('confirm-description').textContent = description; $('confirm-accept').textContent = accept;
  return new Promise(resolve => { confirmResolver = resolve; openDialog('confirm-modal'); });
}

document.addEventListener('DOMContentLoaded', () => {
  initializeTheme();
  const mobileStart = window.matchMedia('(max-width: 720px)').matches;
  const collapsed = readStored('viora_sidebar_collapsed', value => typeof value === 'boolean', false);
  setSidebarOpen(mobileStart ? false : !collapsed, false, false);
  // Remove only legacy credentials/configuration, never old conversation or FAQ data.
  try {
    if (localStorage.getItem('chatbot_v2_aiconfig') || localStorage.getItem('chatbot_v2_user')) {
      localStorage.removeItem('chatbot_v2_aiconfig'); localStorage.removeItem('chatbot_v2_user');
      report('Se retiraron credenciales y claves persistidas por la versión anterior. Sus FAQs y conversaciones antiguas no se borraron ni se mezclaron con la nueva demo.');
    }
  } catch (_) { report('No se pudo acceder al almacenamiento. La página funcionará en memoria sin persistir credenciales.'); }
  document.querySelectorAll('[data-view]').forEach(node => node.addEventListener('click', () => switchView(node.dataset.view)));
  document.querySelector('.brand').addEventListener('click', () => switchView('chat'));
  window.addEventListener('hashchange', () => switchView(location.hash.slice(1)));
  $('settings-button').addEventListener('click', openSettingsModal);
  $('sidebar-toggle').addEventListener('click', () => setSidebarOpen(!sidebarOpen));
  $('sidebar-close').addEventListener('click', () => setSidebarOpen(false));
  $('sidebar-backdrop').addEventListener('click', () => setSidebarOpen(false));
  $('conversation-search').addEventListener('input', renderSessionsList);
  $('sidebar-conversations').addEventListener('click', () => {
    setSidebarOpen(true, false); $('conversation-search').focus();
  });
  $('sidebar-knowledge').addEventListener('click', openKnowledge);
  $('sidebar-stats').addEventListener('click', () => switchView('stats'));
  $('notifications-button').addEventListener('click', openSupport);
  $('support-form').addEventListener('submit', submitSupport);
  for (const tool of ['users', 'service', 'support']) $('admin-' + tool).addEventListener('click', () => openAdminTool(tool));
  $('knowledge-button').addEventListener('click', openKnowledge);
  $('document-search-form').addEventListener('submit', event => { event.preventDefault(); loadDocuments(); });
  $('query-all-documents').addEventListener('click', () => chooseDocument({ name: 'Todos los documentos' }));
  $('new-document').addEventListener('click', () => openDocumentEditor());
  $('document-form').addEventListener('submit', saveDocument);
  $('document-file').addEventListener('change', () => {
    const file = $('document-file').files[0];
    if (!$('document-name').value && file) $('document-name').value = file.name.slice(0, 120);
  });
  $('chat-settings').addEventListener('click', () => openDialog('preferences-modal'));
  $('theme-select').addEventListener('change', () => setThemePreference($('theme-select').value));
  $('edit-title').addEventListener('click', () => openTitleModal());
  $('title-form').addEventListener('submit', saveTitleForm);
  window.matchMedia('(max-width: 720px)').addEventListener('change', event => {
    const desktopCollapsed = readStored('viora_sidebar_collapsed', value => typeof value === 'boolean', false);
    setSidebarOpen(!event.matches && !desktopCollapsed, false, false);
  });
  document.addEventListener('keydown', event => {
    const mobile = window.matchMedia('(max-width: 720px)').matches;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
      event.preventDefault(); setSidebarOpen(true, false); $('conversation-search').focus();
    }
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && mobile && sidebarOpen) setSidebarOpen(false);
    if (event.key === 'Tab' && mobile && sidebarOpen) {
      const nodes = [...$('chat-sidebar').querySelectorAll('a[href], button:not(:disabled), input:not(:disabled)')].filter(node => node.getClientRects().length);
      const first = nodes[0]; const last = nodes.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  $('manage-connection').addEventListener('click', () => {
    if (!isAdmin()) return;
    closeDialog('settings-modal');
    if (API_BASE) checkConnection();
    else showToast('Abra la aplicación desde el servidor para comprobar la conexión.');
  });
  $('retry-connection').addEventListener('click', checkConnection);
  $('enter-demo').addEventListener('click', enterDemo);
  $('dismiss-error').addEventListener('click', () => { $('app-error').hidden = true; });
  $('profile-action-btn').addEventListener('click', () => currentUser ? logoutUser() : openAuthModal());
  $('new-session').addEventListener('click', () => { if (mode !== 'unselected') createNewSession(); });
  $('chat-form').addEventListener('submit', handleChatSubmit);
  $('chat-input').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); if (!chatBusy) $('chat-form').requestSubmit(); }
  });
  $('chat-input').addEventListener('input', () => { saveDraft(); resizeComposer(); syncControls(); });
  $('stop-button').addEventListener('click', () => activeChatController?.abort());
  $('attach-button').addEventListener('click', () => $('attachment-input').click());
  $('attachment-input').addEventListener('change', () => {
    const file = $('attachment-input').files?.[0];
    if (file) setPendingAttachment(file);
    $('attachment-input').value = '';
  });
  const chatForm = $('chat-form');
  chatForm.addEventListener('dragover', event => { event.preventDefault(); chatForm.classList.add('drop-active'); });
  chatForm.addEventListener('dragleave', () => chatForm.classList.remove('drop-active'));
  chatForm.addEventListener('drop', event => {
    event.preventDefault(); chatForm.classList.remove('drop-active');
    const file = event.dataTransfer?.files?.[0];
    if (file) setPendingAttachment(file);
  });
  $('chat-scroll-box').addEventListener('scroll', updateScrollButton);
  $('scroll-bottom').addEventListener('click', () => {
    const box = $('chat-scroll-box');
    box.scrollTo({ top: box.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  for (const id of ['stats-from', 'stats-to']) $(id).addEventListener('change', renderStats);
  $('stats-clear').addEventListener('click', () => {
    $('stats-from').value = ''; $('stats-to').value = ''; renderStats();
  });
  $('add-faq').addEventListener('click', () => openFaqEditor());
  $('faq-search-input').addEventListener('input', renderFaqsTable);
  $('help-search-input').addEventListener('input', renderHelp);
  $('faq-form').addEventListener('submit', saveFaqForm);
  $('export-history').addEventListener('click', exportHistoryCsv);
  $('clear-history').addEventListener('click', clearHistoryLog);
  $('auth-form').addEventListener('submit', submitAuthForm);
  $('settings-form').addEventListener('submit', saveSettingsForm);
  $('ai-provider-select').addEventListener('change', () => { $('external-consent').checked = false; $('ai-apikey-input').value = ''; toggleApiKeyBox(); });
  $('see-all-help').addEventListener('click', () => { closeDialog('knowledge-modal'); switchView('help'); });
  document.querySelectorAll('[data-demo-role]').forEach(node => node.addEventListener('click', () => {
    if (mode !== 'demo') return;
    $('auth-email').value = node.dataset.demoRole === 'Admin' ? 'admin@chatbot.com' : 'usuario@chatbot.com';
    $('auth-password').value = node.dataset.demoRole === 'Admin' ? 'Admin123!' : 'User123!';
  }));
  document.querySelectorAll('[data-close]').forEach(node => node.addEventListener('click', () => closeDialog(node.dataset.close)));
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')].filter(node => node.getClientRects().length > 0);
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    });
    dialog.addEventListener('cancel', event => { if (dialog.querySelector('[aria-busy="true"]')) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (dialog.id === 'auth-modal') $('auth-password').value = '';
      if (dialog.id === 'settings-modal') $('ai-apikey-input').value = '';
      if (dialog.id === 'confirm-modal' && confirmResolver) { const resolve = confirmResolver; confirmResolver = null; resolve(false); }
      const trigger = dialogTriggers.get(dialog);
      if (trigger?.isConnected && !trigger.disabled && trigger.getClientRects().length && !trigger.closest('[inert]')) trigger.focus();
      else $('sidebar-toggle').focus();
    });
  }
  $('confirm-form').addEventListener('submit', event => {
    event.preventDefault(); const resolve = confirmResolver; confirmResolver = null; closeDialog('confirm-modal'); resolve?.(true);
  });
  document.addEventListener('click', event => {
    if (openSessionMenuState && !openSessionMenuState.menu.contains(event.target) && !openSessionMenuState.trigger.contains(event.target)) closeSessionMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openSessionMenuState) { const trigger = openSessionMenuState.trigger; closeSessionMenu(); trigger.focus(); }
  });
  window.addEventListener('resize', closeSessionMenu);
  initializeVoice();
  switchView(location.hash.slice(1), false); renderAll();
  if (API_BASE) checkConnection(); else { connection = 'error'; renderConnection(); }
});
