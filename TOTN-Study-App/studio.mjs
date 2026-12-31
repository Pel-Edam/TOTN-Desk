const STORAGE_KEY = 'totn-conversations-v1';
const INK_SETTINGS_KEY = 'totn-ink-settings-v1';
const DEFAULT_INK_SETTINGS = { replyLength: 'medium', temperature: 0.3, preset: 'default', customInstructions: '', useNotes: false, useTools: false, twoModelImages: true, errorReporting: false };
const REPLY_LENGTH_TOKENS = { short: 225, medium: 450, long: 900 };
const VALID_PRESETS = ['default', 'custom', 'concise', 'detailed', 'exam', 'tutor'];
const THEME_KEY = 'totn-theme-v1';
const THEME_PALETTES = {
  light: {
    bg: '#eef3fc', surface: '#ffffff', surface2: '#e4edfb', surface3: '#d6e3f7', inset: '#f6f9ff', well: '#eaf1fc',
    line: '#c3d2ea', lineSoft: '#d7e1f2', text: '#101a33', textSoft: '#34425f', muted: '#55617e',
    primary: '#0f766e', hover: '#0b5f59', primaryInk: '#ffffff', accentLine: '#6ec9bd', accentTint: '#d8f3ec', accentText: '#0d6b63',
    secondary: '#db2777', accent2: '#2563eb', accent3: '#db2777', bg2: '#e2ecfb',
    warn: '#9a5b06', warnBg: '#fdf0d5', warnLine: '#e0b45f', bad: '#b42345', badBg: '#fde3ea', badLine: '#e79bb0',
    shadow: '#1b2a4a1f', rustSoft: '#fbe0ee', dark: false,
  },
  dark: {
    bg: '#0b1220', surface: '#121b30', surface2: '#19243d', surface3: '#223150', inset: '#0e1628', well: '#101a2f',
    line: '#2a3a5c', lineSoft: '#1f2d4a', text: '#eef2ff', textSoft: '#c9d3f0', muted: '#a7b0cc',
    primary: '#6ee7b7', hover: '#9df3d0', primaryInk: '#06131f', accentLine: '#35777a', accentTint: '#14303a', accentText: '#8ef0c9',
    secondary: '#f472b6', accent2: '#60a5fa', accent3: '#f472b6', bg2: '#111a2e',
    warn: '#fbbf24', warnBg: '#3a2c0f', warnLine: '#8a6a1f', bad: '#fb7185', badBg: '#3d1a27', badLine: '#8f3a52',
    shadow: '#00000073', rustSoft: '#3a1f33', dark: true,
  },
};
const THEME_MODES = ['light', 'dark', 'custom'];
const THEME_CUSTOM_DEFAULTS = { bg: '#0b1220', text: '#eef2ff', primary: '#6ee7b7', secondary: '#f472b6' };
const FONT_CHOICES = {
  orbitron: '"Orbitron", "Trebuchet MS", "Segoe UI", sans-serif',
  inter: '"Inter", system-ui, "Segoe UI", sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
  segoe: '"Segoe UI", Tahoma, Arial, sans-serif',
  trebuchet: '"Trebuchet MS", "Segoe UI", Arial, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
  cambria: 'Cambria, Georgia, "Times New Roman", serif',
  verdana: 'Verdana, Geneva, sans-serif',
  consolas: 'Consolas, "Courier New", monospace',
};
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

function themeColour(value, fallback) { return typeof value === 'string' && HEX_COLOUR.test(value) ? value.toLowerCase() : fallback; }
function themeBytes(hex) { return [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)); }
function themeHex(bytes) { return `#${bytes.map((byte) => Math.max(0, Math.min(255, Math.round(byte))).toString(16).padStart(2, '0')).join('')}`; }
function themeMix(from, to, amount) {
  const [a, b] = [themeBytes(from), themeBytes(to)];
  return themeHex(a.map((value, index) => value * (1 - amount) + b[index] * amount));
}
function themeLuminance(hex) {
  const channels = themeBytes(hex).map((value) => { const part = value / 255; return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function themeContrast(a, b) {
  const [first, second] = [themeLuminance(a), themeLuminance(b)].sort((x, y) => y - x);
  return (first + 0.05) / (second + 0.05);
}
function themeReadable(on) { return themeContrast(on, '#ffffff') >= themeContrast(on, '#111111') ? '#ffffff' : '#111111'; }
function themeEnsureContrast(colour, background, guide) {
  let value = colour;
  for (let step = 0; step < 6 && themeContrast(value, background) < 4.5; step++) value = themeMix(value, guide, 0.22);
  return value;
}
function themeState(value) {
  const source = value && typeof value === 'object' ? value : {};
  const mode = THEME_MODES.includes(source.mode) ? source.mode : 'dark';
  const custom = {};
  for (const [key, fallback] of Object.entries(THEME_CUSTOM_DEFAULTS)) {
    custom[key] = themeColour(source.custom?.[key], fallback);
  }
  const font = (value, fallback) => typeof value === 'string' && Object.hasOwn(FONT_CHOICES, value) ? value : fallback;
  return {
    mode,
    light: { secondary: themeColour(source.light?.secondary, THEME_PALETTES.light.secondary) },
    dark: { secondary: themeColour(source.dark?.secondary, THEME_PALETTES.dark.secondary) },
    custom,
    fonts: { body: font(source.fonts?.body, 'inter'), heading: font(source.fonts?.heading, 'inter') },
  };
}
function customThemePalette(custom) {
  const { bg, text, primary, secondary } = custom;
  const dark = themeLuminance(bg) < 0.42;
  const base = THEME_PALETTES[dark ? 'dark' : 'light'];
  const surface = dark ? themeMix(bg, '#ffffff', 0.07) : themeMix(bg, '#ffffff', 0.58);
  const hover = dark ? themeMix(primary, '#ffffff', 0.18) : themeMix(primary, '#000000', 0.18);
  return {
    ...base,
    bg, surface,
    surface2: dark ? themeMix(bg, '#ffffff', 0.11) : themeMix(bg, '#ffffff', 0.34),
    surface3: dark ? themeMix(bg, '#ffffff', 0.17) : themeMix(bg, '#000000', 0.08),
    inset: dark ? themeMix(bg, '#000000', 0.18) : themeMix(bg, '#ffffff', 0.45),
    well: dark ? themeMix(bg, '#ffffff', 0.09) : themeMix(bg, '#000000', 0.04),
    line: themeMix(text, bg, 0.78), lineSoft: themeMix(text, bg, 0.88),
    text, textSoft: themeMix(text, bg, 0.18), muted: themeMix(text, bg, 0.38),
    primary, hover, primaryInk: themeReadable(primary),
    accentLine: themeMix(primary, bg, 0.48), accentTint: themeMix(primary, bg, dark ? 0.80 : 0.86),
    accentText: themeEnsureContrast(primary, surface, text), secondary,
    accent2: dark ? '#60a5fa' : '#2563eb', accent3: secondary, bg2: dark ? themeMix(bg, '#60a5fa', 0.10) : themeMix(bg, '#2563eb', 0.08),
    rustSoft: themeMix(secondary, surface, dark ? 0.78 : 0.82), dark,
  };
}
function activeThemePalette(state) {
  if (state.mode === 'custom') return customThemePalette(state.custom);
  const base = THEME_PALETTES[state.mode];
  const secondary = state[state.mode].secondary;
  return { ...base, secondary, accent3: secondary, rustSoft: themeMix(secondary, base.surface, base.dark ? 0.78 : 0.82) };
}
function applyTheme(root, state) {
  const palette = activeThemePalette(state);
  const values = {
    bg: palette.bg, surface: palette.surface, 'surface-2': palette.surface2, 'surface-3': palette.surface3,
    inset: palette.inset, well: palette.well, line: palette.line, 'line-soft': palette.lineSoft,
    text: palette.text, 'text-soft': palette.textSoft, muted: palette.muted, faint: palette.muted,
    accent: palette.primary, 'accent-hover': palette.hover, 'accent-ink': palette.primaryInk,
    'accent-line': palette.accentLine, 'accent-tint': palette.accentTint, 'accent-text': palette.accentText,
    focus: palette.secondary, secondary: palette.secondary, ok: palette.primary,
    'ok-bg': palette.accentTint, 'ok-line': palette.accentLine,
    warn: palette.warn, 'warn-bg': palette.warnBg, 'warn-line': palette.warnLine,
    bad: palette.bad, 'bad-bg': palette.badBg, 'bad-line': palette.badLine,
    shadow: palette.shadow, 'rust-soft': palette.rustSoft,
    'bg-2': palette.bg2, 'accent-2': palette.accent2, 'accent-3': palette.accent3,
  };
  root.dataset.theme = state.mode;
  for (const [name, value] of Object.entries(values)) root.style.setProperty(`--${name}`, value);
  root.style.setProperty('--font-body', FONT_CHOICES[state.fonts.body]);
  root.style.setProperty('--font-heading', FONT_CHOICES[state.fonts.heading]);
  root.style.colorScheme = palette.dark ? 'dark' : 'light';
}
function setupTheme(doc, win) {
  const root = doc.documentElement;
  if (!root) return;
  let storage = null;
  try { storage = win.localStorage; } catch { /* Storage is optional. */ }
  let state = themeState(null);
  try {
    const saved = storage?.getItem(THEME_KEY);
    if (saved) state = themeState(JSON.parse(saved));
  } catch { /* Keep the default theme if stored data cannot be read. */ }
  const save = () => { try { storage?.setItem(THEME_KEY, JSON.stringify(state)); } catch { /* Saving is optional. */ } };
  const radios = [...doc.querySelectorAll('input[name="theme-mode"]')];
  const secondaryRow = doc.getElementById('theme-secondary-row');
  const customRows = doc.getElementById('theme-custom-rows');
  const status = doc.getElementById('theme-status');
  const fields = {
    secondary: doc.getElementById('theme-secondary'),
    bg: doc.getElementById('theme-custom-bg'), text: doc.getElementById('theme-custom-text'),
    primary: doc.getElementById('theme-custom-primary'), customSecondary: doc.getElementById('theme-custom-secondary'),
    fontBody: doc.getElementById('theme-font-body'), fontHeading: doc.getElementById('theme-font-heading'),
  };
  const modeNames = { light: 'Light', dark: 'Dark', custom: 'Custom' };
  function sync() {
    for (const radio of radios) radio.checked = radio.value === state.mode;
    if (secondaryRow) secondaryRow.hidden = state.mode === 'custom';
    if (customRows) customRows.hidden = state.mode !== 'custom';
    if (fields.secondary) fields.secondary.value = state.mode === 'custom' ? state.custom.secondary : state[state.mode].secondary;
    if (fields.bg) fields.bg.value = state.custom.bg;
    if (fields.text) fields.text.value = state.custom.text;
    if (fields.primary) fields.primary.value = state.custom.primary;
    if (fields.customSecondary) fields.customSecondary.value = state.custom.secondary;
    if (fields.fontBody) fields.fontBody.value = state.fonts.body;
    if (fields.fontHeading) fields.fontHeading.value = state.fonts.heading;
    if (status) status.textContent = `Current theme: ${modeNames[state.mode]}. Fonts: ${fields.fontBody?.selectedOptions?.[0]?.textContent || 'Inter'}. Saved in this browser.`;
    applyTheme(root, state);
  }
  const bind = (field, update) => field?.addEventListener('input', () => { update(field.value); save(); sync(); });
  for (const radio of radios) radio.addEventListener('change', () => { if (radio.checked) { state.mode = radio.value; save(); sync(); } });
  bind(fields.secondary, (value) => {
    if (state.mode === 'custom') state.custom.secondary = value;
    else state[state.mode].secondary = value;
  });
  bind(fields.bg, (value) => { state.custom.bg = value; });
  bind(fields.text, (value) => { state.custom.text = value; });
  bind(fields.primary, (value) => { state.custom.primary = value; });
  bind(fields.customSecondary, (value) => { state.custom.secondary = value; });
  fields.fontBody?.addEventListener('change', () => { state.fonts.body = fields.fontBody.value; save(); sync(); });
  fields.fontHeading?.addEventListener('change', () => { state.fonts.heading = fields.fontHeading.value; save(); sync(); });
  const dialog = doc.getElementById('theme-dialog');
  doc.getElementById('theme-button')?.addEventListener('click', () => {
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else if (typeof dialog.setAttribute === 'function') dialog.setAttribute('open', '');
  });
  doc.getElementById('theme-close')?.addEventListener('click', () => {
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else if (typeof dialog.removeAttribute === 'function') dialog.removeAttribute('open');
  });
  sync();
}
const MAX_CONVERSATIONS = 20;
const MAX_MESSAGES = 60;
const MAX_STORE_CHARS = 1000000;
const ACTIVE_DOWNLOADS = new Set(['checking', 'downloading', 'cancelling']);

const isoNow = () => new Date().toISOString();
const defaultId = () => globalThis.crypto?.randomUUID?.() || `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
function delay(ms, setTimer, clearTimer, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(false); return; }
    let timer = null;
    let settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', aborted);
      resolve(value);
    }
    function aborted() {
      if (timer !== null) clearTimer(timer);
      finish(false);
    }
    signal?.addEventListener('abort', aborted, { once: true });
    timer = setTimer(() => finish(!signal?.aborted), ms);
  });
}

function formatBytes(value) {
  if (!Number.isSafeInteger(value) || value < 0) return 'Size unknown';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GiB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${value} bytes`;
}

function formatRate(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
  if (bytesPerSecond >= 1024 ** 3) return `${(bytesPerSecond / 1024 ** 3).toFixed(2)} GiB/s`;
  if (bytesPerSecond >= 1024 ** 2) return `${(bytesPerSecond / 1024 ** 2).toFixed(1)} MiB/s`;
  if (bytesPerSecond >= 1024) return `${(bytesPerSecond / 1024).toFixed(1)} KiB/s`;
  return `${Math.round(bytesPerSecond)} bytes/s`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  if (total < 1) return 'under 1 s';
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return `${minutes} min ${rest} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

function formatCacheDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'an earlier time';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function cleanConversations(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value.slice(0, MAX_CONVERSATIONS)) {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100 || !Array.isArray(item.messages)) continue;
    const messages = [];
    for (const message of item.messages.slice(-MAX_MESSAGES)) {
      if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim()) continue;
      if (message.content.length > (message.role === 'user' ? 500 : 8000)) continue;
      messages.push({ role: message.role, content: message.content, ...(message.role === 'user' && typeof message.thumbnail === 'string' && /^data:image\//.test(message.thumbnail) && message.thumbnail.length <= 20000 ? { thumbnail: message.thumbnail } : {}), ...(message.role === 'assistant' && typeof message.model === 'string' ? { model: message.model.slice(0, 200) } : {}), ...(message.role === 'assistant' && message.mode === 'image' ? { mode: 'image' } : {}), ...(message.role === 'assistant' && typeof message.visionModel === 'string' ? { visionModel: message.visionModel.slice(0, 200) } : {}), ...(message.role === 'assistant' && typeof message.visionReading === 'string' ? { visionReading: message.visionReading.slice(0, 4000) } : {}) });
    }
    result.push({
      id: item.id,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 100) : 'Conversation',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : isoNow(),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : isoNow(),
      messages,
    });
  }
  return result;
}

// Only complete, bounded user/assistant pairs are sent. A stopped question or a long earlier answer is not
// allowed to make the next public chat request invalid or silently change its role order.
export function boundedHistory(messages) {
  const pairs = [];
  for (let index = 0; index + 1 < messages.length; index++) {
    const user = messages[index];
    const assistant = messages[index + 1];
    if (user?.role !== 'user' || assistant?.role !== 'assistant') continue;
    if (user.content.length > 500 || assistant.content.length > 2000) continue;
    pairs.push({ role: 'user', content: user.content }, { role: 'assistant', content: assistant.content });
    index++;
  }
  return pairs.slice(-4);
}

function trimMessages(messages) {
  const result = [...messages];
  while (result.length > MAX_MESSAGES) {
    if (result[0]?.role === 'user' && result[1]?.role === 'assistant') result.splice(0, 2);
    else result.shift();
  }
  return result;
}

export function createStudioController({
  document: doc,
  window: win,
  fetchImpl = globalThis.fetch,
  storage,
  confirmImpl = globalThis.confirm || (() => true),
  promptImpl = (message, value) => (typeof globalThis.prompt === 'function' ? globalThis.prompt(message, value) : null),
  now = isoNow,
  idFactory = defaultId,
  setTimeoutImpl = (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeoutImpl = timer => globalThis.clearTimeout(timer),
  pollIntervalMs = 1000,
  statusIntervalMs = 5000,
} = {}) {
  if (!doc || !win) throw new TypeError('document and window are required.');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl is required.');
  const $ = id => doc.getElementById(id);
  let store = storage;
  if (store === undefined) { try { store = win.localStorage; } catch { store = null; } }
  let conversations = [];
  let currentId = null;
  let currentView = 'chat';
  let status = { available: false, activeModel: '', activeId: '', message: 'Checking AI model…', runtime: { state: 'stopped' }, library: [], downloads: [] };
  let chatController = null;
  let chatPending = false;
  let lastChatRenderSignature = '';
  let statusPromise = null;
  let statusController = null;
  let statusTimer = null;
  let statusLoaded = false;
  let tutorialOpen = false;
  let modelChoicePending = false;
  let backgroundActive = false;
  let toastTimer = null;
  let hubBusy = false;
  let importController = null;
  let attachment = null; // The one image file waiting to be sent in Ink.
  let fileAttachment = null; // { id, name, chars } for a PDF/DOCX/text attachment.
  let flashcards = [];
  let flashcardIndex = 0;
  let flashcardFlipped = false;
  let reuseLastImage = false; // Reuse the last sent image in this page for a follow-up question.
  let inkSettings = { ...DEFAULT_INK_SETTINGS };
  const lastImages = new Map(); // Page id -> last sent image data URL. Memory only; never saved.
  let visionPreference = null; // Chosen image model id, remembered in this browser.
  let streamingText = ''; // Partial reply text shown while a streamed answer arrives.
  let guideOpen = false;
  let searchController = null;
  let filesController = null;
  let started = false;
  let destroyed = false;
  const polling = new Map();

  function element(tag, className = '', content) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function show(id, visible) { $(id).hidden = !visible; }
  const SUPERSCRIPTS = { '0':'⁰','1':'¹','2':'²','3':'³','4':'⁴','5':'⁵','6':'⁶','7':'⁷','8':'⁸','9':'⁹','+':'⁺','-':'⁻','=':'⁼','(':'⁽',')':'⁾','n':'ⁿ','i':'ⁱ' };
  const SUBSCRIPTS = { '0':'₀','1':'₁','2':'₂','3':'₃','4':'₄','5':'₅','6':'₆','7':'₇','8':'₈','9':'₉','+':'₊','-':'₋','=':'₌','(':'₍',')':'₎','a':'ₐ','e':'ₑ','o':'ₒ','x':'ₓ' };
  const GREEK = { alpha:'α', beta:'β', gamma:'γ', delta:'δ', epsilon:'ε', zeta:'ζ', eta:'η', theta:'θ', iota:'ι', kappa:'κ', lambda:'λ', mu:'μ', nu:'ν', xi:'ξ', omicron:'ο', pi:'π', rho:'ρ', sigma:'σ', tau:'τ', upsilon:'υ', phi:'φ', chi:'χ', psi:'ψ', omega:'ω', Delta:'Δ', Theta:'Θ', Lambda:'Λ', Xi:'Ξ', Pi:'Π', Sigma:'Σ', Phi:'Φ', Psi:'Ψ', Omega:'Ω' };
  function toSuper(text) { return [...text].map(ch => SUPERSCRIPTS[ch] || ch).join(''); }
  function toSub(text) { return [...text].map(ch => SUBSCRIPTS[ch] || ch).join(''); }
  function mathToUnicode(tex) {
    let value = String(tex);
    value = value.replace(/\\([A-Za-z]+)/g, (_, name) => Object.prototype.hasOwnProperty.call(GREEK, name) ? GREEK[name] : name);
    value = value.replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)');
    value = value.replace(/\\sqrt\{([^}]*)\}/g, '√($1)');
    value = value.replace(/\^\{([^}]*)\}/g, (_, s) => toSuper(s));
    value = value.replace(/\^(\d)/g, (_, d) => SUPERSCRIPTS[d] || `^${d}`);
    value = value.replace(/_\{([^}]*)\}/g, (_, s) => toSub(s));
    value = value.replace(/_(\d)/g, (_, d) => SUBSCRIPTS[d] || `_${d}`);
    return value.replace(/\\/g, '');
  }

  function appendInline(parent, text) {
    const lines = String(text).split('\n');
    lines.forEach((line, lineIndex) => {
      if (lineIndex) parent.append(element('br'));
      const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\$[^$\n]+\$)/g;
      let last = 0;
      let match;
      while ((match = pattern.exec(line))) {
        if (match.index > last) parent.append(line.slice(last, match.index));
        const token = match[0];
        if (token.startsWith('`')) parent.append(element('code', '', token.slice(1, -1)));
        else if (token.startsWith('**')) parent.append(element('strong', '', token.slice(2, -2)));
        else if (token.startsWith('$')) parent.append(element('span', 'studio-math', mathToUnicode(token.slice(1, -1))));
        else parent.append(element('em', '', token.slice(1, -1)));
        last = match.index + token.length;
      }
      if (last < line.length) parent.append(line.slice(last));
    });
  }
  // Safe Markdown: build elements and text nodes only. Raw HTML and scripts stay plain text.
  function tokenizeCode(code, language) {
    const keywords = {
      js: 'const let var function return if else for while class import export new this async await try catch throw true false null undefined',
      python: 'def return if else for while class import from as True False None and or not in lambda pass break continue',
      bash: 'if then else fi for do done while case esac function export source',
      json: '',
    }[language] || '';
    const keywordSet = new Set(keywords.split(/\s+/).filter(Boolean));
    const regex = /(\"(?:[^\"\\]|\\.)*\"|'(?:[^'\\]|\\.)*')|(\/\/.*|#.*)|\b\d+(?:\.\d+)?\b|[A-Za-z_]\w*|\s+|[^\s\w]+/g;
    const tokens = [];
    let match;
    while ((match = regex.exec(code)) !== null) {
      const text = match[0];
      if (match[1]) tokens.push({ type: 'str', text });
      else if (match[2]) tokens.push({ type: 'com', text });
      else if (/^\d/.test(text)) tokens.push({ type: 'num', text });
      else if (keywordSet.has(text)) tokens.push({ type: 'kw', text });
      else tokens.push({ type: null, text });
    }
    return tokens;
  }

  function renderMarkdown(target, text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (/^\s*```/.test(line)) {
        const language = line.replace(/^\s*```/, '').trim().toLowerCase();
        const code = [];
        index++;
        while (index < lines.length && !/^\s*```/.test(lines[index])) code.push(lines[index++]);
        if (index < lines.length) index++;
        const pre = element('pre', 'studio-md-code');
        const codeEl = element('code', '');
        for (const token of tokenizeCode(code.join('\n'), language)) {
          if (token.type) {
            const span = element('span', `tok-${token.type}`);
            span.textContent = token.text;
            codeEl.append(span);
          } else {
            codeEl.append(token.text);
          }
        }
        pre.append(codeEl);
        target.append(pre);
        continue;
      }
      const blockMath = /^\s*\$\$(.+)\$\$\s*$/.exec(line);
      if (blockMath) {
        target.append(element('div', 'studio-math', mathToUnicode(blockMath[1])));
        index++;
        continue;
      }
      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      if (heading) {
        target.append(element(heading[1].length <= 2 ? 'h3' : 'h4', 'studio-md-heading', heading[2]));
        index++;
        continue;
      }
      const isUnordered = /^\s*[-*+]\s+/.test(line);
      const isOrdered = /^\s*\d+[.)]\s+/.test(line);
      if (isUnordered || isOrdered) {
        const list = element(isOrdered ? 'ol' : 'ul');
        while (index < lines.length) {
          const item = isOrdered ? /^\s*\d+[.)]\s+(.*)$/.exec(lines[index]) : /^\s*[-*+]\s+(.*)$/.exec(lines[index]);
          if (!item) break;
          const li = element('li');
          appendInline(li, item[1]);
          list.append(li);
          index++;
        }
        target.append(list);
        continue;
      }
      if (!line.trim()) { index++; continue; }
      const paragraph = [];
      while (index < lines.length && lines[index].trim()
        && !/^(#{1,4})\s+/.test(lines[index]) && !/^\s*```/.test(lines[index])
        && !/^\s*[-*+]\s+/.test(lines[index]) && !/^\s*\d+[.)]\s+/.test(lines[index])) {
        paragraph.push(lines[index++]);
      }
      const p = element('p');
      appendInline(p, paragraph.join('\n'));
      target.append(p);
    }
  }
  function currentLastImage() {
    const conversation = currentConversation();
    return conversation ? lastImages.get(conversation.id) || null : null;
  }
  function rememberLastImage(conversationId, image) {
    lastImages.delete(conversationId);
    lastImages.set(conversationId, image);
    while (lastImages.size > 3) lastImages.delete(lastImages.keys().next().value);
  }
  function syncLastImageButton() {
    const last = currentLastImage();
    const visible = Boolean(last) && !attachment;
    if (!visible) reuseLastImage = false;
    const button = $('studio-reuse-image');
    show('studio-reuse-image', visible);
    if (!visible) { button.setAttribute('aria-pressed', 'false'); button.classList.remove('active'); return; }
    button.textContent = reuseLastImage ? `Using last image: ${last.name}` : `Ask about last image (${last.name})`;
    button.setAttribute('aria-pressed', String(reuseLastImage));
    button.classList.toggle('active', reuseLastImage);
    button.disabled = chatPending;
  }
  function emit(name, detail) {
    if (typeof win.dispatchEvent !== 'function') return;
    const Constructor = win.CustomEvent || globalThis.CustomEvent;
    if (Constructor) win.dispatchEvent(new Constructor(name, { detail }));
  }
  function notify(message) {
    clearTimeoutImpl(toastTimer);
    $('studio-toast').textContent = message;
    show('studio-toast', true);
    toastTimer = setTimeoutImpl(() => show('studio-toast', false), 6500);
  }
  function hubError(message = '') {
    $('hub-error').textContent = message;
    show('hub-error', Boolean(message));
  }
  let imageStudioReady = false;
  let imageStudioBusy = false;
  let imageStudioDownloadTimer = null;
  let imageStudioDownloadBusy = false;
  let imageStudioDownloadId = null;
  function imageStudioError(message = '') { $('image-studio-error').textContent = message; show('image-studio-error', Boolean(message)); }
  function stopImageStudioDownloadPoll() {
    if (imageStudioDownloadTimer) { clearTimeoutImpl(imageStudioDownloadTimer); imageStudioDownloadTimer = null; }
  }
  function downloadProgressText(job) {
    if (!job) return '';
    if (['checking', 'downloading', 'cancelling'].includes(job.state)) {
      const parts = [job.message || 'Downloading…'];
      if (job.total) parts.push(`${job.percent}%`);
      if (job.bytesPerSecond) parts.push(`${(job.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`);
      if (job.etaSeconds !== null && job.etaSeconds !== undefined) parts.push(`${job.etaSeconds >= 60 ? `${Math.ceil(job.etaSeconds / 60)} min` : `${job.etaSeconds} s`} left`);
      return parts.join(' · ');
    }
    if (job.state === 'complete') return 'Download complete. The model passed the size and SHA-256 check.';
    if (job.state === 'error') return job.message || 'The download could not be completed.';
    if (job.state === 'cancelled') return 'Download cancelled. Select Resume download to continue from where it stopped.';
    return job.message || '';
  }
  function renderImageStudioDownload(data) {
    const row = $('image-studio-download-row');
    const button = $('image-studio-download-model');
    const cancel = $('image-studio-download-cancel');
    const statusEl = $('image-studio-download-status');
    if (!row || !button || !cancel || !statusEl) return;
    const job = data.download || null;
    const active = Boolean(job && ['checking', 'downloading', 'cancelling'].includes(job.state));
    imageStudioDownloadId = job ? job.id : null;
    const showRow = Boolean(data.needsModel || active || (job && job.state !== 'complete' && !data.available));
    show('image-studio-download-row', showRow);
    if (!showRow) { statusEl.textContent = ''; return; }
    button.textContent = job && ['cancelled', 'error'].includes(job.state) ? 'Resume download' : 'Download model (about 1.6 GB)';
    button.disabled = active || imageStudioDownloadBusy;
    cancel.hidden = !active;
    cancel.disabled = job?.state === 'cancelling';
    statusEl.textContent = downloadProgressText(job);
  }
  async function refreshImageStudio() {
    const info = $('image-studio-info');
    const button = $('image-studio-generate');
    if (!info || !button) return;
    button.disabled = true;
    stopImageStudioDownloadPoll();
    try {
      const response = await fetchImpl('/api/image-tool/status', { headers: managementHeaders() });
      const data = await responseData(response, 'Could not check the image tool.');
      imageStudioReady = Boolean(data.available) && !data.busy;
      if (data.available) info.textContent = `Ready. Model: ${data.model}. Pictures are made on this PC and can take about a minute.`;
      else if (!data.tool) info.textContent = 'The bundled image tool is missing from the image-tool folder. Reinstall TOTN Desk to restore it.';
      else info.textContent = 'The Image tool needs the Stable Diffusion 1.5 model (about 1.6 GB). Select Download model. TOTN checks the size and SHA-256 when the download ends.';
      button.disabled = !imageStudioReady || imageStudioBusy;
      renderImageStudioDownload(data);
      if (data.download && ['checking', 'downloading', 'cancelling'].includes(data.download.state)) {
        imageStudioDownloadTimer = setTimeoutImpl(() => { void refreshImageStudio(); }, 1200);
      } else if (data.download?.state === 'complete' && data.needsModel) {
        imageStudioDownloadTimer = setTimeoutImpl(() => { void refreshImageStudio(); }, 800);
      }
    } catch (error) {
      imageStudioReady = false;
      info.textContent = 'Could not check the image tool.';
      imageStudioError(error?.message || 'Could not check the image tool.');
    }
  }
  async function startImageStudioModelDownload() {
    if (imageStudioDownloadBusy) return;
    imageStudioDownloadBusy = true;
    imageStudioError('');
    const button = $('image-studio-download-model');
    if (button) button.disabled = true;
    try {
      const response = await fetchImpl('/api/image-tool/download-model', { method: 'POST', headers: managementHeaders(true), body: '{}' });
      await responseData(response, 'The model download could not start.');
      await refreshImageStudio();
    } catch (error) {
      imageStudioError(error?.message || 'The model download could not start.');
      const current = $('image-studio-download-model');
      if (current) current.disabled = false;
    } finally {
      imageStudioDownloadBusy = false;
    }
  }
  async function cancelImageStudioModelDownload() {
    if (!imageStudioDownloadId) return;
    const cancel = $('image-studio-download-cancel');
    if (cancel) cancel.disabled = true;
    try {
      const response = await fetchImpl('/api/models/downloads/cancel', { method: 'POST', headers: managementHeaders(true), body: JSON.stringify({ id: imageStudioDownloadId }) });
      await responseData(response, 'The download could not be cancelled.');
      await refreshImageStudio();
    } catch (error) {
      imageStudioError(error?.message || 'The download could not be cancelled.');
    }
  }
  function openImageStudio() {
    const dialog = $('image-studio-dialog');
    if (!dialog) return;
    imageStudioError('');
    $('image-studio-status').textContent = '';
    const statusEl = $('image-tool-status');
    if (statusEl) statusEl.textContent = '';
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.hidden = false;
    void refreshImageStudio();
    $('image-studio-prompt').focus?.();
  }
  function closeImageStudio() {
    stopImageStudioDownloadPoll();
    const dialog = $('image-studio-dialog');
    if (dialog && typeof dialog.close === 'function') dialog.close();
    else if (dialog) dialog.hidden = true;
  }
  async function generateImageStudio() {
    if (imageStudioBusy) return;
    const prompt = $('image-studio-prompt').value.trim();
    if (!prompt) { imageStudioError('Write a short prompt first.'); return; }
    imageStudioBusy = true;
    imageStudioError('');
    const button = $('image-studio-generate');
    button.disabled = true;
    show('image-studio-result', false);
    $('image-studio-status').textContent = 'Making the image on this PC. This can take about a minute…';
    try {
      const response = await fetchImpl('/api/image-tool/generate', {
        method: 'POST', headers: managementHeaders(true),
        body: JSON.stringify({ prompt, size: Number($('image-studio-size').value) || 512, steps: Number($('image-studio-steps').value) || 8 }),
        signal: AbortSignal.timeout(660000),
      });
      const data = await responseData(response, 'The image could not be made.');
      const image = $('image-studio-image');
      image.src = data.image;
      const save = $('image-studio-save');
      save.href = data.image;
      save.download = data.file || 'totn-image.png';
      show('image-studio-result', true);
      $('image-studio-status').textContent = `Done in ${data.seconds || '?'} s with ${data.model || 'the image model'}. Select Save image to keep the picture.`;
    } catch (error) {
      $('image-studio-status').textContent = '';
      imageStudioError(error?.message || 'The image could not be made.');
    } finally {
      imageStudioBusy = false;
      if (button) button.disabled = !imageStudioReady;
    }
  }
  let modelSwitchBusy = false;
  function switchableModels() {
    return (Array.isArray(status.library) ? status.library : []).filter(model => model && model.available !== false && !model.projector);
  }
  function renderModelSwitch() {
    const list = $('model-switch-list');
    if (!list) return;
    list.replaceChildren();
    const models = switchableModels();
    if (!models.length) {
      list.append(element('p', 'hub-muted', 'No model file is on this PC yet. Open Library to download the default Qwen3 4B model or import a .gguf file.'));
    }
    for (const model of models) {
      const active = model.id === status.activeId;
      const row = element('div', `model-switch-row${active ? ' active' : ''}`);
      const identity = element('div', 'model-switch-identity');
      identity.append(element('strong', '', model.name || model.alias), element('span', '', `${model.alias || ''}${model.vision ? ' · reads pictures' : ''}`));
      const use = element('button', 'studio-button primary small', active && status.available ? 'Active' : active && status.runtime?.state === 'loading' ? 'Loading…' : 'Use');
      use.type = 'button';
      use.disabled = modelSwitchBusy || hubBusy || !model.available || (active && status.available) || Boolean(status.runtime?.transitioning);
      use.addEventListener('click', () => { void switchModelFromInk(model.id); });
      row.append(identity, use);
      list.append(row);
    }
    $('model-switch-status').textContent = modelSwitchBusy || hubBusy ? 'Loading the selected model. Wait until it is ready…' : '';
  }
  function openModelSwitch() {
    const dialog = $('model-switch-dialog');
    if (!dialog) return;
    $('model-switch-error').textContent = ''; show('model-switch-error', false);
    renderModelSwitch();
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.hidden = false;
  }
  function closeModelSwitch() {
    const dialog = $('model-switch-dialog');
    if (dialog && typeof dialog.close === 'function') dialog.close();
    else if (dialog) dialog.hidden = true;
  }
  async function switchModelFromInk(id) {
    if (modelSwitchBusy || hubBusy || !id) return;
    const model = switchableModels().find(item => item.id === id);
    if (!model) return;
    if (id === status.activeId && status.available) { closeModelSwitch(); return; }
    modelSwitchBusy = true;
    $('model-switch-error').textContent = ''; show('model-switch-error', false);
    renderModelSwitch();
    try {
      const ok = await activateModel(id, { quiet: true });
      if (destroyed) return;
      if (!ok) throw new Error($('hub-error').textContent || 'The model could not be loaded. Try again from Library.');
      closeModelSwitch();
      notify(`${status.activeModel} is now the Ink model.`);
    } catch (error) {
      if (!destroyed) { $('model-switch-error').textContent = error?.message || 'The model could not be loaded.'; show('model-switch-error', true); }
    } finally {
      modelSwitchBusy = false;
      if (!destroyed) { renderModelSwitch(); renderChat(); }
    }
  }
  function visionCandidates() {
    const library = Array.isArray(status.library) ? status.library : [];
    return library.filter(model => model?.vision && model.available && !model.projector);
  }
  function preferredVision() {
    const list = visionCandidates();
    return list.find(model => model.id === visionPreference) || list[0] || null;
  }
  function rememberVision(id) {
    visionPreference = id || null;
    try { store?.setItem('totn-vision-model-v1', visionPreference || ''); } catch { /* Saving the choice is optional. */ }
  }
  let visionRuntimeAvailable = false;
  let visionRuntimeModel = '';
  async function refreshVisionRuntime() {
    try {
      const response = await fetchImpl('/api/models/vision-status');
      if (response.ok) {
        const data = await response.json();
        visionRuntimeAvailable = Boolean(data?.vision);
        visionRuntimeModel = visionRuntimeAvailable ? String(data?.activeModel || '') : '';
      } else { visionRuntimeAvailable = false; visionRuntimeModel = ''; }
    } catch { visionRuntimeAvailable = false; visionRuntimeModel = ''; }
  }
  function imageReady() { return Boolean(status.available && (status.runtime?.vision || visionRuntimeAvailable || visionCandidates().length)); }
  function imageReaderLabel() {
    if (status.runtime?.vision) return status.activeModel;
    if (visionRuntimeAvailable && visionRuntimeModel) return visionRuntimeModel;
    return preferredVision()?.alias || status.activeModel;
  }
  function imageUsesTwoModels() {
    return Boolean(!status.runtime?.vision && inkSettings.twoModelImages !== false && (visionRuntimeAvailable || preferredVision()));
  }
  function imageStatusText() {
    if (!status.available) return status.message || 'Load a model in Library before reading pictures.';
    if (status.runtime?.vision) return `${status.activeModel} can read images. Choose an image.`;
    if (imageUsesTwoModels()) return `${imageReaderLabel()} will read the image; ${status.activeModel} will write the answer.`;
    const candidate = preferredVision();
    if (candidate) return `The active model cannot read images. TOTN will switch to ${candidate.alias} automatically when you read a picture.`;
    return `${status.activeModel} cannot read images. Open Library and load a vision or OCR model with its image-reader (mmproj) file.`;
  }
  function syncVisionPicker(has) {
    const list = visionCandidates();
    const showPicker = has && !status.runtime?.vision && list.length > 0;
    show('studio-vision-wrap', showPicker);
    const select = $('studio-vision-model');
    if (!showPicker) { select.replaceChildren(); select.value = ''; return; }
    const chosen = preferredVision()?.id || '';
    select.replaceChildren(...list.map(model => {
      const option = element('option', '', model.alias);
      option.value = model.id;
      return option;
    }));
    select.value = chosen;
    select.disabled = chatPending;
  }
  function syncAttachment() {
    const hasImage = Boolean(attachment);
    const hasFile = Boolean(fileAttachment);
    const has = hasImage || hasFile;
    show('studio-attachment', has);
    show('studio-attachment-preview', hasImage);
    if (hasImage) {
      $('studio-attachment-name').textContent = `Image: ${attachment.name} · ${formatBytes(attachment.size)}`;
      try {
        const url = win.URL?.createObjectURL?.(attachment);
        if (url) $('studio-attachment-preview').src = url;
      } catch { /* The preview is optional. */ }
    } else if (hasFile) {
      $('studio-attachment-name').textContent = `File: ${fileAttachment.name} · ${fileAttachment.chars} chars`;
      if (typeof $('studio-attachment-preview').removeAttribute === 'function') $('studio-attachment-preview').removeAttribute('src');
    } else {
      $('studio-attachment-name').textContent = '';
      if (typeof $('studio-attachment-preview').removeAttribute === 'function') $('studio-attachment-preview').removeAttribute('src');
    }
    syncVisionPicker(hasImage);
    syncComposer();
  }
  function chatError(message = '') {
    $('studio-chat-error').textContent = message;
    show('studio-chat-error', Boolean(message));
  }
  function reportError(title, error) {
    try {
      if (inkSettings?.errorReporting !== true) return;
      const payload = { title: String(title || 'TOTN Desk error'), name: String(error?.name || 'Error') };
      void fetchImpl('/api/error-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).catch(() => {});
    } catch {}
  }
  async function responseData(response, fallback) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || fallback);
    return data;
  }
  function managementHeaders(json = false) {
    return { 'X-TOTN-Local': '1', ...(json ? { 'Content-Type': 'application/json' } : {}) };
  }
  function currentConversation() { return conversations.find(item => item.id === currentId) || null; }
  function storeSize() { return conversations.reduce((total, item) => total + item.title.length + item.messages.reduce((sum, message) => sum + message.content.length + (typeof message.thumbnail === 'string' ? message.thumbnail.length : 0), 0), 0); }

  function persistConversations() {
    while (storeSize() > MAX_STORE_CHARS && conversations.length > 1) {
      let index = -1;
      for (let position = conversations.length - 1; position >= 0; position--) {
        if (conversations[position].id !== currentId) { index = position; break; }
      }
      if (index < 0) break;
      conversations.splice(index, 1);
    }
    if (!store) return false;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(conversations));
      return true;
    } catch {
      notify('Browser conversation storage is full. Clear an old conversation before continuing.');
      return false;
    }
  }

  function loadConversations() {
    if (!store) return;
    try {
      const saved = store.getItem(STORAGE_KEY);
      conversations = saved ? cleanConversations(JSON.parse(saved)) : [];
      // currentId starts null on every page load. Restore the most recently used saved conversation rather
      // than rendering an unselected log until the user happens to click its title.
      if (!conversations.some(item => item.id === currentId)) currentId = conversations[0]?.id || null;
    } catch {
      conversations = [];
      currentId = null;
      notify('The saved Ink page list could not be read. New pages can still be started.');
    }
  }

  function loadInkSettings() {
    try {
      const saved = store?.getItem(INK_SETTINGS_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      const replyLength = ['short', 'medium', 'long'].includes(parsed?.replyLength) ? parsed.replyLength : 'medium';
      const temperature = Number.isFinite(parsed?.temperature) && parsed.temperature >= 0 && parsed.temperature <= 2 ? parsed.temperature : 0.3;
      const preset = VALID_PRESETS.includes(parsed?.preset) ? parsed.preset : 'default';
      const customInstructions = typeof parsed?.customInstructions === 'string'
        ? parsed.customInstructions.replace(/\r\n?/g, '\n').slice(0, 1200) : '';
      const useNotes = parsed?.useNotes === true;
      const useTools = parsed?.useTools === true;
      const twoModelImages = parsed?.twoModelImages !== false;
      inkSettings = { replyLength, temperature, preset, customInstructions, useNotes, useTools, twoModelImages };
    } catch { inkSettings = { ...DEFAULT_INK_SETTINGS }; }
  }
  function saveInkSettings() {
    try { store?.setItem(INK_SETTINGS_KEY, JSON.stringify(inkSettings)); } catch { /* Saving is optional. */ }
  }
  function currentGenerationSettings() {
    return { temperature: inkSettings.temperature, maxTokens: REPLY_LENGTH_TOKENS[inkSettings.replyLength] || 650, preset: inkSettings.preset };
  }
  function assistantInstructions() {
    const text = String(inkSettings.customInstructions || '').trim();
    return inkSettings.preset === 'custom' && text ? text.slice(0, 1200) : '';
  }
  function generalChatBody(model, message, history) {
    const instructions = assistantInstructions();
    return instructions ? { model, message, history, instructions } : { model, message, history };
  }
  function syncSettingsPanel() {
    const reply = $('studio-reply-length'); if (reply) reply.value = inkSettings.replyLength;
    const temp = $('studio-temperature'); if (temp) temp.value = String(inkSettings.temperature);
    const preset = $('studio-study-preset'); if (preset) preset.value = inkSettings.preset;
    const customInstructions = $('studio-custom-instructions'); if (customInstructions) customInstructions.value = inkSettings.customInstructions || '';
    const useNotes = $('studio-use-notes'); if (useNotes) useNotes.checked = inkSettings.useNotes === true;
    const useTools = $('studio-use-tools'); if (useTools) useTools.checked = inkSettings.useTools === true;
    const twoModels = $('studio-use-two-models'); if (twoModels) twoModels.checked = inkSettings.twoModelImages !== false;
    const errorReporting = $('studio-error-reporting'); if (errorReporting) errorReporting.checked = inkSettings.errorReporting === true;
  }
  function openSettings() {
    const dialog = $('studio-settings-dialog');
    if (!dialog) return;
    syncSettingsPanel();
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }
  function closeSettings() {
    const dialog = $('studio-settings-dialog');
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
  async function openGpuSettings() {
    const dialog = $('studio-gpu-dialog');
    if (!dialog) return;
    $('studio-gpu-status').textContent = '';
    const runtime = status.runtime || {};
    $('studio-gpu-current').textContent = runtime.runtime
      ? `Active engine: ${runtime.runtime} · Memory: ${runtime.contextSize || 'unknown'} tokens · GPU layers: ${runtime.gpuLayers ?? 0}`
      : 'Active engine information is not available yet.';
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
    try {
      const response = await fetchImpl('/api/runtime/gpu-settings', { headers: managementHeaders() });
      const data = await responseData(response, 'The GPU settings could not be loaded.');
      const settings = data.settings || {};
      $('studio-gpu-use').value = settings.useGpu === 'off' ? 'off' : 'auto';
      $('studio-gpu-layers').value = settings.gpuLayers === 'auto' || settings.gpuLayers === undefined ? '' : String(settings.gpuLayers);
      $('studio-gpu-note').textContent = data.gpuAvailable === false
        ? 'No Vulkan GPU was found for the bundled Windows engine. Automatic uses the CPU on this computer.'
        : 'A Vulkan GPU is available for the bundled engine.';
    } catch (error) {
      $('studio-gpu-status').textContent = error.message || 'The GPU settings could not be loaded.';
    }
  }
  function closeGpuSettings() {
    const dialog = $('studio-gpu-dialog');
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
  async function saveGpuSettings(restart) {
    const useGpu = $('studio-gpu-use').value === 'off' ? 'off' : 'auto';
    const rawLayers = $('studio-gpu-layers').value.trim();
    let gpuLayers = 'auto';
    if (rawLayers !== '') {
      if (!/^[0-9]{1,3}$/.test(rawLayers) || Number(rawLayers) > 999) {
        $('studio-gpu-status').textContent = 'GPU layers must be empty for automatic, or a whole number from 0 to 999.';
        return;
      }
      gpuLayers = Number(rawLayers);
    }
    $('studio-gpu-status').textContent = 'Saving…';
    try {
      const response = await fetchImpl('/api/runtime/gpu-settings', { method: 'POST', headers: managementHeaders(true), body: JSON.stringify({ useGpu, gpuLayers }) });
      await responseData(response, 'The GPU settings could not be saved.');
      if (!restart) {
        $('studio-gpu-status').textContent = 'Saved. Restart TOTN to apply the new GPU settings.';
        return;
      }
      $('studio-gpu-status').textContent = 'Restarting TOTN…';
      const restartResponse = await fetchImpl('/api/runtime/restart', { method: 'POST', headers: managementHeaders() });
      await responseData(restartResponse, 'TOTN could not restart. Close and open TOTN to apply the settings.');
      $('studio-gpu-status').textContent = 'TOTN is restarting. Reload this page in a few seconds.';
    } catch (error) {
      $('studio-gpu-status').textContent = error.message || 'The GPU settings could not be saved.';
    }
  }

  function moveRecent(conversation) {
    conversations = [conversation, ...conversations.filter(item => item.id !== conversation.id)].slice(0, MAX_CONVERSATIONS);
  }

  function newConversation() {
    stopChat(false);
    reuseLastImage = false;
    const conversation = { id: idFactory(), title: 'Untitled page', createdAt: now(), updatedAt: now(), messages: [] };
    conversations.unshift(conversation);
    conversations = conversations.slice(0, MAX_CONVERSATIONS);
    currentId = conversation.id;
    persistConversations();
    chatError();
    renderConversations();
    renderChat();
    navigate('chat');
    $('studio-chat-input').focus();
    return conversation;
  }

  function ensureConversation() {
    return currentConversation() || newConversation();
  }

  function selectConversation(id) {
    if (!conversations.some(item => item.id === id)) return;
    stopChat(false);
    reuseLastImage = false;
    currentId = id;
    chatError();
    renderConversations();
    renderChat();
    navigate('chat');
  }

  function clearCurrent() {
    const conversation = currentConversation();
    if (!conversation || chatPending) return;
    if (conversation.messages.length && !confirmImpl('Clear this Ink page from this browser?')) return;
    conversation.messages = [];
    conversation.title = 'Untitled page';
    conversation.updatedAt = now();
    lastImages.delete(conversation.id);
    reuseLastImage = false;
    persistConversations();
    chatError();
    renderConversations();
    renderChat();
  }

  function renameConversation(id) {
    const conversation = conversations.find(item => item.id === id);
    if (!conversation) return;
    const proposed = promptImpl('Rename this Ink page', conversation.title);
    if (typeof proposed !== 'string') return;
    const title = proposed.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!title) return;
    conversation.title = title;
    conversation.updatedAt = now();
    persistConversations();
    renderConversations();
    if (id === currentId) renderChat();
  }

  function deleteConversation(id) {
    const conversation = conversations.find(item => item.id === id);
    if (!conversation) return;
    if (id === currentId && chatPending) return;
    const question = conversation.messages.length
      ? `Delete the Ink page "${conversation.title}" from this browser? This cannot be undone.`
      : 'Delete this empty Ink page?';
    if (!confirmImpl(question)) return;
    conversations = conversations.filter(item => item.id !== id);
    lastImages.delete(id);
    if (currentId === id) {
      stopChat(false);
      reuseLastImage = false;
      currentId = conversations[0]?.id || null;
      chatError();
      renderChat();
    }
    persistConversations();
    renderConversations();
  }

  function renderConversations() {
    const list = $('studio-conversation-list');
    list.replaceChildren();
    const query = ($('studio-page-search')?.value || '').trim().toLowerCase();
    const visible = query
      ? conversations.filter(conversation => conversation.title.toLowerCase().includes(query)
        || conversation.messages.some(message => message.content.toLowerCase().includes(query)))
      : conversations;
    $('studio-conversation-count').textContent = query ? `${visible.length}/${conversations.length}` : String(conversations.length);
    show('studio-conversations-empty', visible.length === 0);
    $('studio-conversations-empty').textContent = conversations.length === 0
      ? 'Your Ink pages stay in this browser.' : 'No Ink pages match this search.';
    for (const conversation of visible) {
      const active = conversation.id === currentId;
      const row = element('div', `studio-conversation-row${active ? ' active' : ''}`);
      const button = element('button', `studio-conversation-button${active ? ' active' : ''}`, conversation.title);
      button.type = 'button';
      button.title = conversation.title;
      button.setAttribute('aria-label', `Open Ink page: ${conversation.title}`);
      button.addEventListener('click', () => selectConversation(conversation.id));
      const actions = element('div', 'studio-conversation-actions');
      const rename = element('button', 'studio-conversation-action', 'Rename');
      rename.type = 'button';
      rename.setAttribute('aria-label', `Rename Ink page: ${conversation.title}`);
      rename.disabled = active && chatPending;
      rename.addEventListener('click', () => renameConversation(conversation.id));
      const remove = element('button', 'studio-conversation-action danger', 'Delete');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Delete Ink page: ${conversation.title}`);
      remove.disabled = active && chatPending;
      remove.addEventListener('click', () => deleteConversation(conversation.id));
      actions.append(rename, remove);
      row.append(button, actions);
      list.append(row);
    }
  }

  function tone() {
    if (status.available) return 'ready';
    if (status.runtime?.transitioning || ['loading', 'stopping'].includes(status.runtime?.state)) return 'loading';
    if (status.runtime?.state === 'error') return 'error';
    return '';
  }

  function renderStatus() {
    const state = status.runtime?.state || 'stopped';
    const stateTone = tone();
    $('studio-status-dot').className = `studio-status-dot ${stateTone}`.trim();
    $('hub-status-dot').className = `studio-status-dot ${stateTone}`.trim();
    $('studio-model-name').textContent = status.activeModel || 'No local model selected';
    $('studio-connection-text').textContent = status.message || (status.available ? 'Local model ready' : 'Local model unavailable');
    const labels = { ready: 'Ready', loading: 'Loading model…', stopping: 'Stopping…', error: 'Model needs attention', stopped: 'Model stopped' };
    $('hub-runtime-status').textContent = labels[state] || state;
    $('hub-runtime-detail').textContent = `${status.message || ''}${status.runtime?.diagnostic ? ` ${status.runtime.diagnostic}` : ''}`.trim();
    const context = status.runtime?.contextSize;
    const source = status.runtime?.contextSource === 'recorded-fallback' ? 'recorded 8192 fallback' : '16384 first choice';
    $('hub-context').textContent = context ? `Memory length: ${context} tokens · ${source}` : 'Memory length: unavailable';
    $('hub-retry-model').disabled = hubBusy || !status.activeId || state === 'loading' || Boolean(status.runtime?.transitioning);
    renderModelSwitch();
  }

  function syncComposer() {
    const conversation = currentConversation();
    const hasMessages = Boolean(conversation?.messages.length);
    const input = $('studio-chat-input');
    const hasText = Boolean(input.value.trim());
    const image = attachment;
    const imageBlocked = Boolean(image && !imageReady());
    const hasFile = Boolean(fileAttachment);
    syncLastImageButton();
    const last = currentLastImage();
    const reuse = Boolean(!image && reuseLastImage && last);
    const reuseBlocked = Boolean(reuse && !imageReady());
    $('studio-chat-send').disabled = chatPending || !status.available || !status.activeModel || imageBlocked || reuseBlocked || (!hasText && !image && !hasFile);
    $('studio-chat-stop').hidden = !chatPending;
    $('studio-chat-clear').disabled = chatPending || (!hasMessages && !attachment && !fileAttachment && !hasText);
    $('studio-chat-copy').disabled = chatPending || !hasMessages;
    const hasAssistant = Boolean(conversation?.messages?.some(message => message.role === 'assistant'));
    $('studio-chat-read').disabled = chatPending || !hasAssistant;
    $('studio-flashcards').disabled = chatPending || !hasMessages;
    $('studio-chat-export').disabled = chatPending || !hasMessages;
    $('studio-compare').disabled = chatPending || usableModels().length < 2;
    $('studio-vision-model').disabled = chatPending;
    input.disabled = chatPending;
    $('studio-attach-image').disabled = chatPending;
    $('studio-attach-slides').disabled = chatPending;
    const attachToggle = $('studio-attach-toggle'); if (attachToggle) attachToggle.disabled = chatPending;
    $('studio-chat-form').setAttribute('aria-busy', String(chatPending));
    $('studio-chat-status').textContent = chatPending ? `Waiting for ${status.activeModel} on this computer…`
      : !status.available ? (status.message || 'Load a local model in Library before chatting.')
        : image && !imageReady() ? imageStatusText()
          : image ? (imageUsesTwoModels() ? `${imageReaderLabel()} will read the image; ${status.activeModel} will write the answer.` : `${imageReaderLabel()} will read this image on this computer.`)
            : reuse ? (imageUsesTwoModels() ? `${imageReaderLabel()} will read the last image again; ${status.activeModel} will write the answer.` : `${imageReaderLabel()} will read the last image again on this computer.`)
              : `${status.activeModel} is ready. Text uses this model; pictures can use a vision model plus this model; slides open the Guide.`;
  }

  function renderChat() {
    const conversation = currentConversation();
    const messages = conversation?.messages || [];
    const signature = `${conversation?.id || ''}|${conversation?.title || ''}|${messages.length}|${chatPending}|${streamingText}|${messages.map(m => m.content).join('\u0001')}`;
    if (signature === lastChatRenderSignature) { syncComposer(); return; }
    lastChatRenderSignature = signature;    $('studio-chat-title').textContent = messages.length ? conversation.title : 'What are you working through?';
    $('studio-chat-subtitle').textContent = messages.length ? `${messages.length} messages · older replies keep their original model attribution.`
      : 'Ask, compare ideas, or plan the next step. Replies come only from your selected local model.';
    show('studio-chat-empty', messages.length === 0);
    show('studio-chat-log', messages.length > 0 || chatPending);
    const log = $('studio-chat-log');
    log.replaceChildren();
    const lastUserIndex = messages.reduce((found, item, index) => item.role === 'user' ? index : found, -1);
    for (const [index, message] of messages.entries()) {
      const article = element('article', `studio-message ${message.role}`);
      article.append(element('span', 'studio-message-label', message.role === 'user' ? 'YOUR ENTRY' : 'LOCAL REPLY'));
      if (message.role === 'assistant') {
        const body = element('div', 'studio-message-body');
        renderMarkdown(body, message.content);
        article.append(body);
        if (message.visionReading) {
          const details = element('details', 'studio-vision-reading');
          details.append(element('summary', '', `Image reading from ${message.visionModel || 'the vision model'}`));
          details.append(element('p', '', message.visionReading));
          article.append(details);
        }
      } else {
        const imageMatch = /^\[Image: ([^\]]+)\]/.exec(message.content);
        const lastImage = currentLastImage();
        let previewSrc = null;
        let previewAlt = 'Sent image';
        if (imageMatch) {
          if (typeof message.thumbnail === 'string' && message.thumbnail) {
            previewSrc = message.thumbnail;
            previewAlt = imageMatch[1] || 'Sent image';
          } else if (lastImage && lastImage.name === imageMatch[1] && lastImage.dataUrl) {
            previewSrc = lastImage.dataUrl;
            previewAlt = lastImage.name || 'Sent image';
          }
        }
        if (previewSrc) {
          const preview = element('img', 'studio-message-image');
          preview.src = previewSrc;
          preview.alt = previewAlt;
          article.append(preview);
        }
        article.append(element('p', '', message.content));
      }
      if (message.role === 'assistant' && message.model) article.append(element('small', '', message.mode === 'image'
        ? `Model: ${message.model}${message.visionModel ? ` · Image reading from ${message.visionModel}` : ''}; check details against the original image.`
        : `Model: ${message.model} · Built-in knowledge; verify important facts.`));
      if (!chatPending && message.role === 'user' && index === lastUserIndex && !message.content.startsWith('[Image:')) {
        const actions = element('div', 'studio-message-actions');
        const edit = element('button', 'studio-message-action', 'Edit');
        edit.type = 'button';
        edit.addEventListener('click', editLastMessage);
        actions.append(edit);
        article.append(actions);
      }
      if (!chatPending && message.role === 'assistant' && index === messages.length - 1 && lastUserIndex === index - 1) {
        const actions = element('div', 'studio-message-actions');
        const retry = element('button', 'studio-message-action', 'Retry');
        retry.type = 'button';
        retry.addEventListener('click', () => { void retryLastMessage(); });
        actions.append(retry);
        article.append(actions);
      }
      log.append(article);
    }
    if (chatPending) {
      const pending = element('article', 'studio-message assistant pending');
      pending.append(element('span', 'studio-message-label', streamingText ? 'LOCAL REPLY · STREAMING' : 'LOCAL REPLY'));
      const body = element('div', 'studio-message-body');
      renderMarkdown(body, streamingText || 'Preparing a local reply…');
      pending.append(body);
      log.append(pending);
    }
    log.scrollTop = log.scrollHeight;
    syncComposer();
  }

  async function activateVisionModel(id) {
    const select = $('hub-vision-model');
    const loadButton = $('hub-vision-load');
    const statusEl = $('hub-vision-status');
    const errorEl = $('hub-vision-error');
    if (loadButton) loadButton.disabled = true;
    if (errorEl) { errorEl.hidden = true; errorEl.textContent = ''; }
    if (statusEl) statusEl.textContent = 'Loading the picture-reading model into the second engine…';
    try {
      const response = await fetchImpl('/api/models/vision-activate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Could not load the vision model.');
      if (statusEl) statusEl.textContent = data?.activeModel ? `${data.activeModel} is ready in the second engine.` : 'Second engine is ready.';
      await refreshVisionRuntime();
      renderVisionRuntime();
    } catch (error) {
      if (errorEl) { errorEl.hidden = false; errorEl.textContent = error.message; }
      if (statusEl) statusEl.textContent = 'The vision model did not load.';
    } finally {
      if (loadButton) loadButton.disabled = false;
    }
  }

  function renderVisionRuntime() {
    const select = $('hub-vision-model');
    const statusEl = $('hub-vision-status');
    const errorEl = $('hub-vision-error');
    const library = Array.isArray(status.library) ? status.library : [];
    const candidates = library.filter(model => model.vision && model.available);
    if (select) {
      const previous = select.value;
      select.replaceChildren();
      if (!candidates.length) {
        const option = doc.createElement('option');
        option.value = '';
        option.textContent = 'No installed vision-capable model';
        select.append(option);
        select.disabled = true;
      } else {
        select.disabled = false;
        for (const model of candidates) {
          const option = doc.createElement('option');
          option.value = model.id;
          option.textContent = model.name || model.alias;
          select.append(option);
        }
        if (previous && candidates.some(model => model.id === previous)) select.value = previous;
      }
    }
    if (statusEl) {
      // visionRuntimeAvailable is set by refreshVisionRuntime; reuse the cached fetch result.
      statusEl.textContent = visionRuntimeAvailable
        ? 'A picture-reading model is loaded in the second engine. Picture tasks use it while the text model stays loaded.'
        : 'The second engine is empty. Load a picture-reading model above before adding pictures.';
    }
    if (errorEl && !errorEl.textContent) errorEl.hidden = true;
  }

  function renderInstalled() {
    const list = $('hub-installed-list');
    list.replaceChildren();
    const library = Array.isArray(status.library) ? status.library : [];
    const hasUsableModel = library.some(model => Boolean(model?.available) && !Boolean(model?.projector));
    function defaultModelDownloadLink() {
      const activeDownload = (status.downloads || []).some(job => ACTIVE_DOWNLOADS.has(job?.state));
      const partialDownload = (status.downloads || []).find(job => String(job?.repo || '') === 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF' && String(job?.path || '') === 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf' && (job?.state === 'cancelled' || job?.state === 'error') && Number(job?.received) > 0);
      const partialFile = (status.partials || []).find(item => String(item?.relativePath || '') === 'hub/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
      const resumeSize = partialDownload ? Number(partialDownload.received) : (partialFile ? Number(partialFile.size) : 0);
      const hasPartial = Boolean(partialDownload || (partialFile && partialFile.size > 0));
      const downloadLink = element('a', 'studio-button primary small', activeDownload ? 'Download in progress…' : (hasPartial ? `Resume Qwen3 4B model into the app (${formatBytes(resumeSize)})` : 'Download Qwen3 4B model into the app'));
      downloadLink.href = 'https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf?download=true';
      if (activeDownload) downloadLink.setAttribute('aria-disabled', 'true');
      downloadLink.addEventListener('click', event => {
        event.preventDefault();
        if (downloadLink.getAttribute('aria-disabled') === 'true') return;
        downloadLink.setAttribute('aria-disabled', 'true');
        const originalText = downloadLink.textContent;
        downloadLink.textContent = 'Starting download…';
        hubError('');
        void (async () => {
          try {
            await downloadDefaultModel();
            const downloads = $('hub-downloads');
            downloads?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
          } catch (error) {
            hubError(error?.message || 'The download could not be started.');
          } finally {
            downloadLink.removeAttribute('aria-disabled');
            downloadLink.textContent = originalText;
          }
        })();
      });
      return downloadLink;
    }
    if (!library.length) {
      list.append(element('p', 'hub-muted', 'No model records are available.'));
      list.append(defaultModelDownloadLink());
      return;
    }
    if (!hasUsableModel) {
      list.append(element('p', 'hub-muted', 'No usable model is installed.'));
    }
    for (const model of library) {
      const active = model.id === status.activeId;
      const projector = Boolean(model.projector);
      const card = element('article', `hub-model-card${active ? ' active' : ''}`);
      const main = element('div', 'hub-model-main');
      const identity = element('div', 'hub-model-identity');
      identity.append(element('strong', '', model.name || model.alias), element('p', '', `${model.alias} · ${model.relativePath || model.fileName}`));
      const actions = element('div', 'hub-model-actions');
      const load = element('button', 'studio-button primary small', projector ? 'Image-reader' : active && status.available ? 'Active' : active && status.runtime?.state === 'loading' ? 'Loading…' : 'Load');
      load.type = 'button';
      load.disabled = hubBusy || !model.available || projector || (active && status.available) || Boolean(status.runtime?.transitioning);
      if (projector) load.title = 'Image-reader files attach to the main model in the same folder.';
      load.addEventListener('click', () => activateModel(model.id));
      actions.append(load);
      if (!model.default && model.source !== 'bundled') {
        const remove = element('button', 'studio-button secondary small', 'Remove');
        remove.type = 'button';
        remove.disabled = hubBusy || active || Boolean(status.runtime?.transitioning);
        remove.addEventListener('click', () => removeModel(model.id));
        actions.append(remove);
      }
      main.append(identity, actions);
      const meta = element('div', 'hub-model-meta');
      const tags = [
        ...(projector ? [['Image-reader (mmproj)', 'warn']] : model.vision ? [['Can read images', 'ok']] : []),
        [formatBytes(model.size), ''], [model.quantization || (String(model.name || '').match(/Q\d[_A-Z0-9-]*/i)?.[0] || 'Quantization unknown'), ''], [`Needs about ${formatBytes(Math.round((model.size || 0) * 1.2))} RAM`, ''], [model.fit?.label || 'Fit unknown', model.fit?.tone || ''],
        [model.available ? 'File present; verified when loaded' : 'File missing', model.available ? 'ok' : 'bad'],
        [model.default ? 'Protected default' : model.source === 'bundled' ? 'Bundled' : model.source === 'download' ? 'Verified download' : 'Local import', (model.default || model.source === 'bundled') ? 'ok' : ''],
        ...(model.benchmark ? [[`≈ ${model.benchmark.tokensPerSecond} tok/s · first token ${(model.benchmark.timeToFirstTokenMs / 1000).toFixed(1)} s · peak RAM ${(model.benchmark.peakRamMb / 1024).toFixed(1)} GB`, '']] : []),
        [`SHA-256 ${String(model.sha256 || '').slice(0, 12)}…`, ''],
      ];
      for (const [text, className] of tags) meta.append(element('span', `hub-tag ${className}`.trim(), text));
      card.append(main, meta);
      list.append(card);
    }
    if (!hasUsableModel) list.append(defaultModelDownloadLink());
  }

  function renderDownloads() {
    const list = $('hub-downloads');
    list.replaceChildren();
    const downloads = Array.isArray(status.downloads) ? status.downloads : [];
    const partials = Array.isArray(status.partials) ? status.partials : [];
    if (!downloads.length && !partials.length) { list.append(element('p', 'hub-muted', 'No downloads in this app session.')); return; }
    for (const job of downloads) {
      const card = element('article', 'hub-download-card');
      const identity = element('div', '');
      const active = ACTIVE_DOWNLOADS.has(job.state) && job.state !== 'cancelling';
      const rate = active ? formatRate(job.bytesPerSecond) : '';
      const eta = active ? formatEta(job.etaSeconds) : '';
      const pace = [rate, eta ? `about ${eta} left` : ''].filter(Boolean).join(' · ');
      identity.append(element('strong', '', job.path || 'GGUF download'), element('p', '', `${job.repo || ''}${job.revision ? `@${job.revision}` : ''}${job.source === 'modelscope' ? ' · ModelScope mirror' : ''} · ${job.message || job.error || job.state}${pace ? ` · ${pace}` : ''}`));
      const actions = element('div', 'hub-button-row');
      if (ACTIVE_DOWNLOADS.has(job.state)) {
        const cancel = element('button', 'studio-button secondary small', job.state === 'cancelling' ? 'Cancelling…' : 'Cancel');
        cancel.type = 'button';
        cancel.disabled = job.state === 'cancelling';
        cancel.addEventListener('click', () => cancelDownload(job.id));
        actions.append(cancel);
      }
      if (job.state === 'error' || job.state === 'cancelled') {
        const resumeLabel = (job.received > 0 ? `Resume (${formatBytes(job.received)})` : (job.state === 'cancelled' ? 'Resume' : 'Retry'));
        const resume = element('button', 'studio-button primary small', resumeLabel);
        resume.type = 'button';
        resume.addEventListener('click', () => {
          void resumeDownload({ repo: job.repo, path: job.path, revision: job.revision || 'main', source: job.source });
        });
        actions.append(resume);
      }
      const progress = element('progress');
      progress.max = 100;
      progress.value = Number.isFinite(job.percent) ? job.percent : 0;
      progress.setAttribute('aria-label', `Download progress for ${job.path || 'model'}`);
      card.append(identity, actions, progress);
      list.append(card);
    }
    // Resume entry points for partials that survived job eviction.
    const jobBasenames = new Set((status.downloads || []).map(job => String(job?.path || '').split('/').pop()));
    for (const partial of (status.partials || [])) {
      const base = String(partial?.relativePath || '').split('/').pop();
      if (jobBasenames.has(base)) continue;
      if (!partial?.size) continue;
      const card = element('article', 'hub-download-card');
      const identity = element('div', '');
      const meta = partial?.meta && typeof partial.meta === 'object' ? partial.meta : {};
      identity.append(element('strong', '', base || 'Partial download'), element('p', '', `Partial file · ${formatBytes(Number(partial.size))} already downloaded · resume available`));
      const actions = element('div', 'hub-button-row');
      const resume = element('button', 'studio-button primary small', `Resume (${formatBytes(Number(partial.size))})`);
      resume.type = 'button';
      resume.addEventListener('click', () => {
        const parts = String(partial.relativePath || '').split('/');
        const spec = {
          repo: meta.repo || (parts.length >= 3 ? `${parts[1]}/${parts[2]}` : ''),
          path: meta.path || base,
          revision: meta.revision || 'main',
          source: meta.source === 'modelscope' ? 'modelscope' : 'huggingface',
          acknowledgeSlow: true,
        };
        void resumeDownload(spec);
      });
      actions.append(resume);
      card.append(identity, actions);
      list.append(card);
    }
  }

  function renderHub() { renderStatus(); renderInstalled(); renderVisionRuntime(); renderDownloads(); }
  function renderAll() { renderConversations(); renderStatus(); renderChat(); renderHub(); }

  function setStatus(next, { reconcile = true } = {}) {
    if (!next || typeof next !== 'object') return;
    status = { ...status, ...next, runtime: next.runtime || status.runtime, library: next.library || status.library, downloads: next.downloads || status.downloads, partials: next.partials || status.partials || [] };
    renderStatus();
    renderChat();
    renderHub();
    emit('totn:status', status);
    if (reconcile) reconcileDownloadPolling();
  }

  async function refreshStatus({ quiet = false } = {}) {
    if (destroyed || !backgroundActive) return null;
    if (statusPromise) return statusPromise;
    const controller = new AbortController();
    statusController = controller;
    const promise = (async () => {
      try {
        const response = await fetchImpl('/api/models/status', {
          headers: managementHeaders(), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        const next = await responseData(response, 'The local model status could not be read.');
        if (destroyed || !backgroundActive || controller.signal.aborted) return null;
        setStatus(next);
        await refreshVisionRuntime();
        statusLoaded = true;
        if (modelChoicePending && !tutorialOpen) { modelChoicePending = false; maybeOpenModelChoice(); }
        return next;
      } catch (error) {
        if (!destroyed && backgroundActive && !controller.signal.aborted) {
          const message = error.name === 'TimeoutError' ? 'The local model status timed out. Retry from Library.' : 'Cannot reach TOTN. Keep the app window open and retry.';
          // Fail closed for new chat without erasing the model id, library, or download jobs needed for retry.
          setStatus({ available: false, message, runtime: { ...status.runtime, state: 'error', transitioning: false } }, { reconcile: false });
          if (!quiet) hubError(message);
        }
        return null;
      }
    })();
    statusPromise = promise;
    try { return await promise; }
    finally {
      if (statusPromise === promise) statusPromise = null;
      if (statusController === controller) statusController = null;
    }
  }

  async function statusLoop() {
    statusTimer = null;
    if (destroyed || !backgroundActive) return;
    await refreshStatus({ quiet: true });
    if (!destroyed && backgroundActive) statusTimer = setTimeoutImpl(statusLoop, statusIntervalMs);
  }

  function startBackgroundPolling() {
    if (destroyed || backgroundActive) return;
    backgroundActive = true;
    statusTimer = setTimeoutImpl(statusLoop, statusIntervalMs);
    reconcileDownloadPolling();
  }

  function stopBackgroundPolling() {
    backgroundActive = false;
    if (statusTimer !== null) clearTimeoutImpl(statusTimer);
    statusTimer = null;
    statusController?.abort();
    statusController = null;
    statusPromise = null;
    for (const controller of polling.values()) controller.abort();
    polling.clear();
  }

  function openGuidePanel() {
    if (guideOpen) return;
    guideOpen = true;
    show('studio-chat-column', false);
    show('study-view', true);
    emit('totn:guide-open');
  }

  function closeGuidePanel() {
    if (!guideOpen) return;
    guideOpen = false;
    show('study-view', false);
    show('studio-chat-column', true);
    emit('totn:guide-closed');
  }

  function navigate(view) {
    if (!['chat', 'models'].includes(view)) return;
    if (view !== 'chat' && chatPending) stopChat(true);
    if (view === 'chat') closeGuidePanel();
    currentView = view;
    for (const name of ['chat', 'models']) show(`${name}-view`, name === view);
    for (const name of ['chat', 'models']) {
      const button = $(`nav-${name}`);
      button.classList.toggle('active', name === view);
      if (name === view) button.setAttribute('aria-current', 'page');
      else if (typeof button.removeAttribute === 'function') button.removeAttribute('aria-current');
    }
    $('studio-sidebar').classList.remove('open');
    $('studio-menu').setAttribute('aria-expanded', 'false');
    emit('totn:navigate', view);
    if (view === 'models') { renderHub(); void refreshStatus({ quiet: true }); }
    if (view === 'chat') { renderChat(); syncAttachment(); }
  }

  const IMAGE_TYPES = /^image\/(png|jpeg|webp)$/;
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  const MAX_IMAGE_DATA_URL_CHARS = 13 * 1024 * 1024;

  function readFileText(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const Reader = win.FileReader || globalThis.FileReader;
      if (!Reader) { reject(new Error('This browser cannot read the pages file.')); return; }
      const reader = new Reader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('The pages file could not be read.'));
      reader.readAsText(file);
    });
  }

  function readFileDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const Reader = win.FileReader || globalThis.FileReader;
      if (!Reader) { reject(new Error('This browser cannot read the image file.')); return; }
      const reader = new Reader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('The image could not be read.'));
      reader.readAsDataURL(blob);
    });
  }

  // Resize large photos in the browser first, so a phone photo stays within the request limit and needs less
  // memory on the local vision model. If resizing is unavailable, the original file is used after size checks.
  async function prepareImage(file) {
    if (!IMAGE_TYPES.test(file.type || '')) throw new Error('Choose a PNG, JPEG, or WebP image.');
    if (!file.size || file.size > MAX_IMAGE_BYTES) throw new Error('Choose a PNG, JPEG, or WebP image up to 10 MB.');
    let dataUrl = '';
    if (typeof win.createImageBitmap === 'function') {
      try {
        const bitmap = await win.createImageBitmap(file);
        const scale = Math.min(1, 1400 / Math.max(bitmap.width || 1, bitmap.height || 1));
        const canvas = doc.createElement('canvas');
        canvas.width = Math.max(1, Math.round((bitmap.width || 1) * scale));
        canvas.height = Math.max(1, Math.round((bitmap.height || 1) * scale));
        const context = canvas.getContext?.('2d');
        if (context && typeof canvas.toBlob === 'function') {
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          bitmap.close?.();
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
          if (blob) dataUrl = await readFileDataUrl(blob);
        } else bitmap.close?.();
      } catch { dataUrl = ''; }
    }
    if (!dataUrl) dataUrl = await readFileDataUrl(file);
    if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(dataUrl)) throw new Error('The image could not be prepared. Choose a PNG, JPEG, or WebP image.');
    if (dataUrl.length > MAX_IMAGE_DATA_URL_CHARS) throw new Error('This image is too large to send. Try a smaller image.');
    return dataUrl;
  }

  async function makeThumbnailFromDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string' || !/^data:image\//.test(dataUrl)) return null;
    if (typeof win.Image === 'undefined' || typeof doc.createElement !== 'function') return null;
    try {
      const img = new win.Image();
      const loaded = await new Promise(resolve => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = dataUrl;
      });
      if (!loaded) return null;
      const max = 96;
      const width = img.naturalWidth || img.width || 1;
      const height = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, max / Math.max(width, height));
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext?.('2d');
      if (!context || typeof canvas.toDataURL !== 'function') return null;
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.6);
    } catch { return null; }
  }

  function inferImageTask(question) {
    const text = String(question || '').toLowerCase();
    if (/\b(ocr|transcri\w*|copy|extract|read (?:the )?text|what does (?:it|this) say)\b/.test(text)) return 'ocr';
    if (/\b(explain|diagram|chart|figure|graph|how does)\b/.test(text)) return 'explain';
    if (/\b(summari[sz]e|summary|notes)\b/.test(text)) return 'summarise';
    return 'describe';
  }

  function acceptImageFile(file) {
    if (!file) return false;
    if (!IMAGE_TYPES.test(file.type || '') || !file.size || file.size > MAX_IMAGE_BYTES) {
      chatError('Choose a PNG, JPEG, or WebP image up to 10 MB.');
      return false;
    }
    fileAttachment = null;
    attachment = file;
    chatError();
    syncAttachment();
    return true;
  }

  async function acceptFile(file) {
    if (!file) return false;
    if (!file.size || file.size > 25 * 1024 * 1024) {
      chatError('Choose a PDF, DOCX, or text file up to 25 MB.');
      return false;
    }
    chatError('Reading the file…');
    try {
      const dataUrl = await readFileDataUrl(file);
      const base64 = dataUrl.split(',')[1] || '';
      const response = await fetchImpl('/api/study/attach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TOTN-Local': '1' },
        body: JSON.stringify({ filename: file.name, data: base64 }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || 'The file could not be read.');
      }
      const result = await response.json();
      attachment = null;
      fileAttachment = { id: result.id, name: result.name || file.name, chars: result.chars || 0 };
      chatError();
      syncAttachment();
      return true;
    } catch (error) {
      chatError(error.message || 'The file could not be read.');
      return false;
    }
  }

  function handleImageFile() {
    const input = $('studio-image-file');
    const file = input.files?.[0] || null;
    if (!file) return;
    if (!acceptImageFile(file)) input.value = '';
  }

  function handleFileFile() {
    const input = $('studio-file-file');
    const file = input.files?.[0] || null;
    if (!file) return;
    if (input) input.value = '';
    void acceptFile(file);
  }

  let voiceRecognition = null;
  let voiceListening = false;
  function startVoiceInput() {
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) { chatError('Voice input is not supported in this browser.'); return; }
    if (voiceListening) { stopVoiceInput(); return; }
    const recognition = new SR();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) transcript += event.results[i][0].transcript;
      const input = $('studio-chat-input');
      input.value = (input.value.trim() ? input.value.trim() + ' ' : '') + transcript;
      syncComposer();
    };
    recognition.onend = () => { voiceListening = false; chatError(); syncComposer(); };
    recognition.onerror = () => { voiceListening = false; chatError('Voice input failed.'); syncComposer(); };
    voiceRecognition = recognition;
    voiceListening = true;
    try { recognition.start(); chatError('Listening…'); }
    catch { voiceListening = false; chatError('Voice input could not start.'); }
    syncComposer();
  }
  function stopVoiceInput() { if (voiceRecognition) try { voiceRecognition.stop(); } catch {} voiceListening = false; syncComposer(); }
  function readAloud() {
    const synth = win.speechSynthesis;
    if (!synth) { chatError('Read aloud is not supported in this browser.'); return; }
    const conversation = currentConversation();
    const last = [...(conversation?.messages || [])].reverse().find(message => message.role === 'assistant');
    if (!last) { chatError('No reply to read.'); return; }
    synth.cancel();
    synth.speak(new SpeechSynthesisUtterance(last.content));
  }

  function usableModels() {
    return (status.library || []).filter(model => model && model.available !== false && !model.projector);
  }

  function comparePanel(label, name, text, detail) {
    const panel = element('article', 'studio-compare-panel');
    panel.append(element('span', 'studio-message-label', label), element('strong', '', name), element('p', 'hub-muted', detail), element('div', 'studio-compare-answer', text));
    return panel;
  }

  async function runCompare() {
    const result = $('studio-compare-result');
    const statusLine = $('studio-compare-status');
    const aId = $('studio-compare-a').value;
    const bId = $('studio-compare-b').value;
    const prompt = $('studio-compare-prompt').value.trim();
    if (!aId || !bId || aId === bId) { statusLine.textContent = 'Choose two different models.'; return; }
    if (!prompt) { statusLine.textContent = 'Type a question for both models.'; return; }
    const models = usableModels();
    const originalId = status.activeId;
    result.replaceChildren();
    for (const [label, id] of [['MODEL A', aId], ['MODEL B', bId]]) {
      const name = models.find(model => model.id === id)?.name || id;
      statusLine.textContent = `Running ${name} on this computer…`;
      let text = 'This model could not be loaded.';
      let detail = 'No answer';
      if (await activateModel(id, { quiet: true })) {
        const started = Date.now();
        try {
          const response = await fetchImpl('/api/study/ai/general-chat', {
            method: 'POST', headers: managementHeaders(true),
            body: JSON.stringify({ model: status.activeModel, message: prompt, history: [] }),
            signal: AbortSignal.timeout(240000),
          });
          const data = await response.json();
          text = data?.answer || data?.error || 'No answer.';
          detail = `${status.activeModel} · ${((Date.now() - started) / 1000).toFixed(1)} s`;
        } catch (error) {
          text = `Error: ${error.message || error}`;
          detail = `${status.activeModel} · failed`;
        }
      }
      result.append(comparePanel(label, name, text, detail));
    }
    if (originalId && originalId !== status.activeId) await activateModel(originalId, { quiet: true });
    statusLine.textContent = originalId ? `Done. Restored ${models.find(m => m.id === originalId)?.name || originalId}.` : 'Done.';
  }

  function openCompare() {
    const dialog = $('studio-compare-dialog');
    const selectA = $('studio-compare-a');
    const selectB = $('studio-compare-b');
    const models = usableModels();
    selectA.replaceChildren();
    selectB.replaceChildren();
    for (const model of models) {
      for (const select of [selectA, selectB]) {
        const option = element('option', '', model.name || model.id);
        option.value = model.id;
        select.append(option);
      }
    }
    if (models.length) selectA.value = models[0].id;
    if (models.length > 1) selectB.value = models[1].id;
    const promptField = $('studio-compare-prompt');
    if (!promptField.value.trim()) promptField.value = $('studio-chat-input').value.trim();
    $('studio-compare-result').replaceChildren();
    $('studio-compare-status').textContent = models.length < 2 ? 'Install two models to compare them.' : '';
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.hidden = false;
  }
  function simpleHash(value) {
    let hash = 0;
    for (let i = 0; i < value.length; i++) hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
    return String(hash);
  }
  function hasPin() { try { return Boolean(store?.getItem('totn-pin-hash')); } catch { return false; } }
  function lockIfNeeded() {
    if (!hasPin()) return;
    const overlay = $('studio-lock');
    if (overlay) overlay.hidden = false;
  }
  function unlock() {
    const pin = $('studio-lock-pin').value;
    const stored = store?.getItem('totn-pin-hash');
    if (simpleHash(pin) === stored) {
      $('studio-lock').hidden = true;
      $('studio-lock-error').hidden = true;
    } else {
      $('studio-lock-error').hidden = false;
    }
  }
  function setPin() {
    const pin = win.prompt('Enter a new PIN (leave empty to clear):');
    if (pin === null) return;
    if (pin.trim() === '') { store?.removeItem('totn-pin-hash'); chatError('PIN cleared.'); return; }
    store?.setItem('totn-pin-hash', simpleHash(pin.trim()));
    chatError('PIN set.');
  }

  async function generateFlashcards() {
    const conversation = currentConversation();
    if (!conversation?.messages?.length || !status.activeModel) { chatError('Open a page with messages first.'); return; }
    chatError('Generating flashcards…');
    try {
      const genSettings = { ...currentGenerationSettings(), temperature: 0.2, maxTokens: 600 };
      // Keep the conversation in an attached text document so the instruction stays the only user turn.
      const transcript = (conversation.messages || [])
        .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
        .slice(-8)
        .map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content).trim().slice(0, 1500)}`)
        .join('\n')
        .slice(0, 6000);
      const attachResponse = await fetchImpl('/api/study/attach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TOTN-Local': '1' },
        body: JSON.stringify({ filename: 'conversation.txt', data: encodeBase64Text(transcript) }),
      });
      if (!attachResponse.ok) throw new Error('The conversation could not be prepared for flashcards.');
      const attached = await attachResponse.json();
      const instruction = 'Make 4 flashcards from the attached study conversation. Reply ONLY as a JSON array of 4 objects with keys q and a. No prose, no markdown, no code fences. Each q and a <= 12 words.';
      let cards = [];
      let lastError = null;
      for (let attempt = 0; attempt < 2 && !cards.length; attempt++) {
        try {
          const response = await fetchImpl('/api/study/ai/general-chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-TOTN-Temperature': String(genSettings.temperature), 'X-TOTN-Max-Tokens': String(genSettings.maxTokens), 'X-TOTN-Preset': genSettings.preset, 'X-TOTN-Attachment': String(attached.id || '') },
            body: JSON.stringify({ model: status.activeModel, message: instruction, history: [] }),
          });
          if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data?.error || 'Flashcards could not be generated.'); }
          const result = await response.json();
          const rawAnswer = String(result.answer || '').trim();
          const cleaned = rawAnswer.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
          let parsed = null;
          try { parsed = JSON.parse(cleaned); } catch {}
          if (!Array.isArray(parsed)) {
            const match = cleaned.match(/\[[\s\S]*\]/);
            if (match) {
              try { parsed = JSON.parse(match[0]); } catch {
                try { parsed = JSON.parse(match[0].replace(/'/g, '"')); } catch { parsed = null; }
              }
            }
          }
          if (Array.isArray(parsed)) {
            cards = parsed.map(item => {
              if (typeof item === 'string') {
                const m = item.match(/^(.+?)[.?!]\s*(.+)$/);
                return m ? { q: m[1].trim(), a: m[2].trim() } : null;
              }
              const q = String(item?.q || item?.question || '').trim();
              const a = String(item?.a || item?.answer || '').trim();
              return q && a ? { q, a } : null;
            }).filter(Boolean);
          }
        } catch (e) { lastError = e; }
      }
      if (!cards.length) throw (lastError || new Error('No flashcards were returned.'));
      bumpStat('flashcardsGenerated');
      flashcards = cards.slice(0, 4).map(card => ({ q: card.q, a: card.a }));
      flashcardIndex = 0;
      flashcardFlipped = false;
      renderFlashcard();
      const dialog = $('studio-flashcards-dialog');
      if (dialog && typeof dialog.showModal === 'function') dialog.showModal();
      syncDueButton();
      chatError();
    } catch (error) { chatError(error.message || 'Flashcards could not be generated.'); }
  }

  function renderFlashcard() {
    const body = $('studio-flashcards-body');
    if (!body) return;
    if (!flashcards.length) { body.textContent = 'No flashcards.'; syncDueButton(); return; }
    const card = flashcards[flashcardIndex];
    body.innerHTML = '';
    const cardEl = doc.createElement('div');
    cardEl.className = 'studio-flashcard';
    cardEl.textContent = flashcardFlipped ? card.a : card.q;
    cardEl.addEventListener('click', () => { flashcardFlipped = !flashcardFlipped; renderFlashcard(); });
    body.append(cardEl);
    const meta = doc.createElement('p');
    meta.className = 'studio-flashcard-meta';
    meta.textContent = `${flashcardIndex + 1} / ${flashcards.length} · Click to flip · Due: ${dueCardCount()}`;
    body.append(meta);
    syncDueButton();
  }

  function exportFlashcards() {
    if (!flashcards.length) { chatError('No flashcards to export.'); return; }
    const lines = ['Front,Back'];
    for (const card of flashcards) {
      const q = '"' + String(card.q).replace(/"/g, '""') + '"';
      const a = '"' + String(card.a).replace(/"/g, '""') + '"';
      lines.push(q + ',' + a);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = url;
    link.download = 'totn-flashcards.csv';
    link.click();
    URL.revokeObjectURL(url);
    chatError('Flashcards exported as CSV (Anki-compatible).');
  }

  function rateCard(rating) {
    if (!flashcards.length) return;
    const card = flashcards[flashcardIndex];
    const key = simpleHash(card.q);
    let state = {};
    try { state = JSON.parse(store?.getItem('totn-flashcards-sr-v1') || '{}'); } catch { state = {}; }
    const entry = state[key] || { interval: 1, ease: 2.5 };
    if (rating === 'again') { entry.interval = 1; entry.ease = Math.max(1.3, (entry.ease || 2.5) - 0.2); }
    else { entry.interval = Math.round((entry.interval || 1) * (entry.ease || 2.5)); entry.ease = Math.min(3.0, (entry.ease || 2.5) + 0.1); }
    entry.due = Date.now() + entry.interval * 24 * 60 * 60 * 1000;
    state[key] = entry;
    try { store?.setItem('totn-flashcards-sr-v1', JSON.stringify(state)); } catch {}
    flashcardIndex = (flashcardIndex + 1) % flashcards.length;
    flashcardFlipped = false;
    renderFlashcard();
    syncDueButton();
  }

  function dueCardCount() {
    let state = {};
    try { state = JSON.parse(store?.getItem('totn-flashcards-sr-v1') || '{}'); } catch { state = {}; }
    const now = Date.now();
    let count = 0;
    for (const card of flashcards) {
      const entry = state[simpleHash(card.q)];
      if (!entry || !entry.due || entry.due <= now) count += 1;
    }
    return count;
  }

  function jumpToDue() {
    if (!flashcards.length) { chatError('No flashcards.'); return; }
    let state = {};
    try { state = JSON.parse(store?.getItem('totn-flashcards-sr-v1') || '{}'); } catch { state = {}; }
    const now = Date.now();
    let found = -1;
    for (let i = 0; i < flashcards.length; i++) {
      const idx = (flashcardIndex + i) % flashcards.length;
      const entry = state[simpleHash(flashcards[idx].q)];
      if (!entry || !entry.due || entry.due <= now) { found = idx; break; }
    }
    if (found < 0) { chatError('No cards are due right now.'); return; }
    flashcardIndex = found;
    flashcardFlipped = false;
    renderFlashcard();
    syncDueButton();
  }

  function syncDueButton() {
    const btn = $('studio-flashcards-due');
    if (btn) btn.textContent = `Due (${dueCardCount()})`;
  }

  function retrieveNotesText(query) {
    const terms = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2);
    if (!terms.length) return '';
    const results = [];
    for (const conv of conversations || []) {
      if (!conv || conv.id === currentConversation()?.id) continue;
      for (const msg of conv.messages || []) {
        if (!msg || typeof msg.content !== 'string') continue;
        const lower = msg.content.toLowerCase();
        let score = 0;
        for (const term of terms) if (lower.includes(term)) score += 1;
        if (score > 0) results.push({ score, source: conv.title || 'Saved page', text: msg.content.slice(0, 320) });
      }
    }
    results.sort((a, b) => b.score - a.score);
    const top = results.slice(0, 4);
    if (!top.length) return '';
    return top.map((item, index) => `[${index + 1}] ${item.source}: ${item.text}`).join('\n\n');
  }

  async function clipFromClipboard() {
    try {
      const text = await (win.navigator?.clipboard?.readText?.() || Promise.resolve(''));
      if (!text) { chatError('Clipboard is empty.'); return; }
      const clean = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      const base64 = btoa(unescape(encodeURIComponent(clean || text)));
      const resp = await fetchImpl('/api/study/attach', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TOTN-Local': '1' }, body: JSON.stringify({ filename: 'clip.txt', data: base64 }) });
      if (!resp.ok) throw new Error('Clip could not be saved.');
      const result = await resp.json();
      fileAttachment = { id: result.id, name: 'Clipboard clip', chars: clean.length };
      syncComposer();
      chatError('Clipped text attached.');
    } catch { chatError('Clipboard access failed.'); }
  }

  function usageStats() { try { return JSON.parse(store?.getItem('totn-usage-stats') || '{}'); } catch { return {}; } }
  function bumpStat(name) {
    try {
      const stats = usageStats();
      stats[name] = (stats[name] || 0) + 1;
      stats.lastUsed = new Date().toISOString();
      store?.setItem('totn-usage-stats', JSON.stringify(stats));
    } catch {}
  }
  function showUsage() {
    const stats = usageStats();
    const lines = [
      'Chats sent: ' + (stats.chatsSent || 0),
      'Pages exported: ' + (stats.pagesExported || 0),
      'Flashcards generated: ' + (stats.flashcardsGenerated || 0),
      'Backups made: ' + (stats.backupsMade || 0),
      'Last used: ' + (stats.lastUsed || 'never'),
    ];
    alert('Local usage (stored only on this PC):\n\n' + lines.join('\n'));
  }
  function backupData() {
    bumpStat('backupsMade');
    const payload = {};
    for (let i = 0; i < (store?.length || 0); i++) {
      const key = store.key(i);
      if (key && key.startsWith('totn-')) payload[key] = store.getItem(key);
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url; a.download = 'totn-backup.json'; a.click();
    URL.revokeObjectURL(url);
  }
  function restoreData() { $('studio-restore-file').click(); }
  function handleRestoreFile() {
    const input = $('studio-restore-file');
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        for (const [key, value] of Object.entries(parsed || {})) {
          if (key.startsWith('totn-')) store?.setItem(key, String(value));
        }
        loadConversations();
        loadInkSettings();
        syncSettingsPanel();
        chatError('Data restored. Reload to apply everything.');
      } catch { chatError('Restore failed.'); }
      input.value = '';
    };
    reader.readAsText(file);
  }

  function removeAttachment() {
    attachment = null;
    fileAttachment = null;
    const input = $('studio-image-file');
    if (input) input.value = '';
    const fileInput = $('studio-file-file');
    if (fileInput) fileInput.value = '';
    chatError();
    syncAttachment();
  }

  const MAX_DECK_BYTES = 25 * 1024 * 1024;
  function handleSlidesFile(file) {
    const input = $('studio-slides-file');
    if (input) input.value = '';
    if (!file) return;
    if (!/\.(pptx|md|txt|pdf)$/i.test(file.name || '') || !file.size || file.size > MAX_DECK_BYTES) {
      chatError('Choose a .pptx, .md, .txt, or .pdf file up to 25 MB.');
      return;
    }
    chatError();
    openGuidePanel();
    emit('totn:guide-import', { file });
  }

  function askInInk(detail) {
    const title = String(detail?.title || '').replace(/\s+/g, ' ').trim();
    const body = String(detail?.body || '').replace(/\s+/g, ' ').trim();
    if (!title && !body) return;
    if (chatPending) stopChat(false);
    navigate('chat');
    newConversation();
    let text = title ? `Help me understand this slide: "${title}".` : 'Help me understand this slide.';
    if (body) text += ` ${body}`;
    const input = $('studio-chat-input');
    input.value = text.slice(0, 500);
    syncComposer();
    input.focus();
    notify('Slide text added to a new Ink page. Edit the question, then send.');
  }

  function pageText(conversation) {
    const lines = [conversation.title, ''];
    for (const message of conversation.messages) {
      if (message.role === 'user') lines.push(`You: ${message.content}`, '');
      else lines.push(`Ink (${message.model || 'local model'}${message.mode === 'image' ? ' · image' : ''}): ${message.content}`, '');
    }
    return `${lines.join('\n').trim()}\n`;
  }

  function downloadText(text, filename, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = element('a');
    anchor.href = url;
    anchor.download = filename;
    doc.body.append(anchor);
    anchor.click();
    anchor.remove?.();
    setTimeoutImpl(() => URL.revokeObjectURL(url), 60000);
  }

  function exportPage() {
    const conversation = currentConversation();
    if (!conversation?.messages.length) { chatError('Start an Ink page before exporting it.'); return; }
    try {
      bumpStat('pagesExported');
      downloadText(pageText(conversation), `${(conversation.title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').trim().slice(0, 80) || 'Ink page')}.md`, 'text/markdown;charset=utf-8');
      notify('Ink page download started.');
    } catch { chatError('The page could not be exported in this browser.'); }
  }

  function exportAllPages() {
    if (!conversations.length) { chatError('Start an Ink page before exporting.'); return; }
    try {
      const payload = { format: 'totn-ink-pages', version: 1, exportedAt: now(), pages: conversations };
      downloadText(`${JSON.stringify(payload, null, 2)}\n`, 'totn-ink-pages.json', 'application/json;charset=utf-8');
      notify('All Ink pages download started.');
    } catch { chatError('The pages could not be exported in this browser.'); }
  }

  async function importAllPages(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { chatError('Choose an Ink pages JSON file up to 5 MB.'); return; }
    try {
      const data = JSON.parse(await readFileText(file));
      const raw = Array.isArray(data) ? data : Array.isArray(data?.pages) ? data.pages : null;
      if (!raw) throw new Error('This file is not an Ink pages export.');
      const prepared = raw.map(page => ({ ...page, id: typeof page?.id === 'string' && page.id ? page.id : idFactory() }));
      const imported = cleanConversations(prepared);
      if (!imported.length) throw new Error('No Ink pages were found in this file.');
      const importedIds = new Set(imported.map(page => page.id));
      conversations = [...imported, ...conversations.filter(page => !importedIds.has(page.id))].slice(0, MAX_CONVERSATIONS);
      currentId = imported[0].id;
      reuseLastImage = false;
      persistConversations();
      chatError();
      renderConversations();
      renderChat();
      notify(`${imported.length} Ink page${imported.length === 1 ? '' : 's'} imported.`);
    } catch (error) {
      chatError(error instanceof SyntaxError ? 'The pages file is not valid JSON.' : error.message || 'The pages could not be imported.');
    }
  }

  async function copyPage() {
    const conversation = currentConversation();
    if (!conversation?.messages.length) { chatError('Start an Ink page before copying it.'); return; }
    try {
      const clipboard = win.navigator?.clipboard;
      if (!clipboard || typeof clipboard.writeText !== 'function') throw new Error('Copy is not available in this browser. Use Export page.');
      await clipboard.writeText(pageText(conversation));
      notify('Ink page copied as text.');
    } catch (error) { chatError(error.message || 'The page could not be copied. Use Export page.'); }
  }

  // The server relays full-text progress as {"text"} events, then one {"done": true, "result"} event.
  async function readReplyStream(response, controller, onText) {
    const reader = response.body?.getReader?.();
    if (!reader) throw new Error('The local reply stream could not be read.');
    const abortReader = () => { try { reader.cancel(); } catch { /* best effort */ } };
    controller?.signal?.addEventListener('abort', abortReader, { once: true });
    const decoder = new TextDecoder();
    let buffer = '';
    let result = null;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (chatController !== controller) return null;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
          if (!data) continue;
          let event;
          try { event = JSON.parse(data); } catch { throw new Error('The local reply stream was not readable.'); }
          if (typeof event?.text === 'string') onText(event.text);
          else if (event?.done) result = event.result;
          else if (typeof event?.error === 'string') throw new Error(event.error);
        }
      }
    } finally {
      try { controller?.signal?.removeEventListener('abort', abortReader); } catch { /* best effort */ }
      try { reader.releaseLock(); } catch { /* The reader may already be released after an abort. */ }
    }
    return result;
  }

  function editLastMessage() {
    if (chatPending) return;
    const conversation = currentConversation();
    if (!conversation) return;
    let index = -1;
    for (let position = conversation.messages.length - 1; position >= 0; position--) {
      if (conversation.messages[position].role === 'user') { index = position; break; }
    }
    if (index < 0 || conversation.messages[index].content.startsWith('[Image:')) return;
    const message = conversation.messages[index];
    conversation.messages = conversation.messages.slice(0, index);
    conversation.updatedAt = now();
    persistConversations();
    chatError();
    $('studio-chat-input').value = message.content;
    renderConversations();
    renderChat();
    $('studio-chat-input').focus();
  }

  async function retryLastMessage() {
    if (chatPending) return;
    const conversation = currentConversation();
    if (!conversation || conversation.messages.length < 2) return;
    const index = conversation.messages.length - 2;
    const message = conversation.messages[index];
    if (message.role !== 'user' || conversation.messages[index + 1].role !== 'assistant' || message.content.startsWith('[Image:')) return;
    conversation.messages = conversation.messages.slice(0, index);
    conversation.updatedAt = now();
    persistConversations();
    chatError();
    $('studio-chat-input').value = message.content;
    renderChat();
    await sendCurrentMessage();
  }

  function parseToolCall(text) {
    const trimmed = String(text || '').trim();
    try { const parsed = JSON.parse(trimmed); if (parsed && typeof parsed.tool === 'string') return parsed; } catch {}
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (match) { try { const parsed = JSON.parse(match[0]); if (parsed && typeof parsed.tool === 'string') return parsed; } catch {} }
    return null;
  }
  function runTool(call) {
    if (!call || typeof call.tool !== 'string') return 'Unknown tool.';
    if (call.tool === 'calculate') {
      const expression = String(call.args?.expression || '');
      if (!/^[0-9+\-*/().\s]+$/.test(expression)) return 'Invalid expression.';
      try { return String(Function('"use strict"; return (' + expression + ')')()); }
      catch { return 'Calculation failed.'; }
    }
    if (call.tool === 'current_date') return new Date().toISOString();
    if (call.tool === 'word_count') {
      const text = String(call.args?.text ?? '');
      if (!text.trim() || text.length > 5000) return 'Provide text up to 5000 characters.';
      return String(text.trim().split(/\s+/).length);
    }
    if (call.tool === 'days_between') {
      const parse = value => {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
        if (!match) return null;
        const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
        const time = Date.UTC(year, month - 1, day);
        const date = new Date(time);
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
        return time;
      };
      const start = parse(call.args?.start_date); const end = parse(call.args?.end_date);
      if (start === null || end === null) return 'Use two dates in YYYY-MM-DD form.';
      return String(Math.round((end - start) / 86400000));
    }
    return 'Unknown tool.';
  }

  async function sendCurrentMessage() {
    if (chatPending || !status.available) return;
    bumpStat('chatsSent');
    const input = $('studio-chat-input');
    let message = input.value.trim();
    if (fileAttachment && !message) message = 'Summarise this document.';
    if (attachment) {
      if (!imageReady()) { chatError(imageStatusText()); return; }
      if (message && (message.length > 500 || new TextEncoder().encode(message).length > 1200)) {
        chatError('Enter up to 500 characters; use fewer for longer Unicode text.');
        return;
      }
      await sendImageMessage(message, attachment);
      return;
    }
    if (!status.activeModel) return;
    if (!message || message.length > 500 || new TextEncoder().encode(message).length > 1200 || !/[\p{L}\p{N}]/u.test(message)) {
      chatError('Enter a message using words (up to 500 characters; use fewer for longer Unicode text).');
      return;
    }
    const previousImage = reuseLastImage ? currentLastImage() : null;
    if (previousImage) { await sendImageMessage(message, previousImage, { dataUrl: previousImage.dataUrl, reuse: true }); return; }
    const conversation = ensureConversation();
    const model = status.activeModel;
    const history = boundedHistory(conversation.messages);
    let attachmentId = fileAttachment?.id || '';
    if (fileAttachment) removeAttachment();
    // RAG: pull relevant snippets from saved conversations when enabled.
    if (!attachmentId && inkSettings.useNotes) {
      const notes = retrieveNotesText(message);
      if (notes) {
        try {
          const base64 = btoa(unescape(encodeURIComponent(notes)));
          const resp = await fetchImpl('/api/study/attach', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TOTN-Local': '1' },
            body: JSON.stringify({ filename: 'notes.txt', data: base64 }),
          });
          if (resp.ok) { const r = await resp.json(); attachmentId = r.id; }
        } catch { /* ignore */ }
      }
    }
    const userMessage = message;
    conversation.messages.push({ role: 'user', content: message });
    if (conversation.messages.length === 1) conversation.title = message.replace(/\s+/g, ' ').slice(0, 80);
    conversation.messages = trimMessages(conversation.messages);
    conversation.updatedAt = now();
    moveRecent(conversation);
    if (inkSettings.useTools) {
      const toolHint = 'You may use tools if needed. To call one, reply with JSON only: {"tool":"calculate","args":{"expression":"..."}}. Tools: calculate(expression), current_date(), word_count(text), days_between(start_date, end_date). If no tool is needed, answer the question normally and follow the assistant instructions.';
      const instructions = assistantInstructions();
      message = instructions
        ? `Assistant instructions: ${instructions}\n\nQuestion: ${message}\n\n${toolHint}`
        : `${message}\n\n${toolHint}`;
    }
    input.value = '';
    chatError();
    const controller = new AbortController();
    chatController = controller;
    chatPending = true;
    streamingText = '';
    persistConversations();
    renderConversations();
    renderChat();
    try {
      const genSettings = currentGenerationSettings();
      const response = await fetchImpl('/api/study/ai/general-chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TOTN-Temperature': String(genSettings.temperature), 'X-TOTN-Max-Tokens': String(genSettings.maxTokens), 'X-TOTN-Preset': genSettings.preset, 'X-TOTN-Attachment': attachmentId },
        body: JSON.stringify(generalChatBody(model, message, history)),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
      });
      if (chatController !== controller) return;
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || 'The local model did not return a usable reply.');
      }
      const result = await readReplyStream(response, controller, text => {
        streamingText = text.slice(0, 8000);
        renderChat();
      });
      if (chatController !== controller) return;
      if (!result || typeof result.answer !== 'string' || !result.answer.trim() || result.answer.length > 8000 || result.model !== model
        || !Number.isInteger(result.historyExchanges) || typeof result.historyTrimmed !== 'boolean') {
        throw new Error('The local model returned an invalid reply. Please try again.');
      }
      let finalAnswer = result.answer;
      if (inkSettings.useTools) {
        const call = parseToolCall(finalAnswer);
        if (call) {
          const toolResult = runTool(call);
          try {
            const followupResponse = await fetchImpl('/api/study/ai/general-chat/stream', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-TOTN-Temperature': String(genSettings.temperature), 'X-TOTN-Max-Tokens': String(genSettings.maxTokens), 'X-TOTN-Preset': genSettings.preset, 'X-TOTN-Attachment': attachmentId },
              body: JSON.stringify(generalChatBody(model, `Tool result: ${toolResult}`, [...history, { role: 'user', content: userMessage }, { role: 'assistant', content: finalAnswer }])),
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
            });
            if (followupResponse.ok) {
              const followupResult = await readReplyStream(followupResponse, controller, text => {
                streamingText = text.slice(0, 8000);
                renderChat();
              });
              if (followupResult?.answer) finalAnswer = followupResult.answer;
            }
          } catch { /* Keep the tool result as the reply if follow-up fails. */ }
        }
      }
      conversation.messages.push({ role: 'assistant', content: finalAnswer, model: result.model });
      conversation.messages = trimMessages(conversation.messages);
      conversation.updatedAt = now();
      moveRecent(conversation);
    } catch (error) {
      if (chatController !== controller) return;
      chatError(error.name === 'TimeoutError' ? 'The reply took too long. Try a shorter message.' : error instanceof TypeError ? 'Cannot reach TOTN. Check the app and active local model, then try again.' : error.message);
    } finally {
      if (chatController === controller) {
        chatController = null;
        chatPending = false;
        streamingText = '';
        persistConversations();
        renderConversations();
        renderChat();
        $('studio-chat-input').focus();
      }
    }
  }

  function stopChat(showMessage = true) {
    if (!chatController) return;
    const controller = chatController;
    chatController = null;
    chatPending = false;
    controller.abort();
    fetchImpl('/api/study/ai/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    persistConversations();
    if (showMessage) chatError('Reply stopped. Your entry is kept; you can edit it or send again.');
    renderChat();
  }

  function encodeBase64Text(value) {
    return btoa(unescape(encodeURIComponent(value)));
  }

  async function sendImageMessage(message, file, options = {}) {
    const conversation = ensureConversation();
    if (!options.reuse) reuseLastImage = false;
    const originalId = status.activeId;
    const defaultModel = status.activeModel;
    const userImageMessage = { role: 'user', content: (message ? `[Image: ${file.name}] ${message}` : `[Image: ${file.name}]`).slice(0, 500) };
    conversation.messages.push(userImageMessage);
    if (conversation.messages.length === 1) conversation.title = (message || file.name).replace(/\s+/g, ' ').slice(0, 80);
    conversation.messages = trimMessages(conversation.messages);
    conversation.updatedAt = now();
    moveRecent(conversation);
    $('studio-chat-input').value = '';
    removeAttachment();
    chatError();
    const controller = new AbortController();
    chatController = controller;
    chatPending = true;
    streamingText = '';
    persistConversations();
    renderConversations();
    renderChat();
    let switchedForVision = false;
    try {
      if (!status.runtime?.vision) {
        // Read the second engine once. It lets the picture model work while the active text model stays loaded.
        try {
          const visionResponse = await fetchImpl('/api/models/vision-status');
          if (visionResponse.ok) {
            const data = await visionResponse.json();
            visionRuntimeAvailable = Boolean(data?.vision);
            visionRuntimeModel = visionRuntimeAvailable ? String(data?.activeModel || '') : '';
          } else { visionRuntimeAvailable = false; visionRuntimeModel = ''; }
        } catch { visionRuntimeAvailable = false; visionRuntimeModel = ''; }
      }
      if (!status.runtime?.vision && inkSettings.twoModelImages !== false) {
        // Step 1: a vision model reads the image for the student's question.
        let visionModel = '';
        if (visionRuntimeAvailable && visionRuntimeModel) {
          visionModel = visionRuntimeModel;
        } else {
          const candidate = preferredVision();
          if (!candidate) throw new Error('The active model cannot read images. Open Library and load a vision or OCR model with its image-reader (mmproj) file.');
          $('studio-chat-status').textContent = `Loading ${candidate.alias} to read the image…`;
          const switched = await activateModel(candidate.id, { quiet: true });
          if (chatController !== controller) return;
          if (!switched || !status.runtime?.vision) throw new Error(status.message || 'TOTN could not load an installed vision model.');
          visionModel = status.activeModel;
          switchedForVision = true;
        }
        const dataUrl = options.dataUrl || await prepareImage(file);
        userImageMessage.thumbnail = await makeThumbnailFromDataUrl(dataUrl);
        if (chatController !== controller) return;
        const task = inferImageTask(message);
        $('studio-chat-status').textContent = `${visionModel} is reading the image; ${defaultModel} will write the answer…`;
        const visionResponse = await fetchImpl('/api/study/ai/image/stream', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: visionModel, task, question: message, image: dataUrl }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
        });
        if (chatController !== controller) return;
        if (!visionResponse.ok) {
          const data = await visionResponse.json().catch(() => ({}));
          throw new Error(data?.error || `${visionModel} could not read the image.`);
        }
        streamingText = `${visionModel} is reading the image…`;
        renderChat();
        const visionResult = await readReplyStream(visionResponse, controller, text => {
          streamingText = `Image reading from ${visionModel}:\n${text.slice(0, 4000)}`;
          renderChat();
        });
        if (chatController !== controller) return;
        if (!visionResult || typeof visionResult.text !== 'string' || !visionResult.text.trim() || visionResult.text.length > 12000 || visionResult.model !== visionModel || visionResult.task !== task) {
          throw new Error(`${visionModel} returned an invalid image reading. Please try again.`);
        }
        const reading = visionResult.text.trim();
        if (switchedForVision) {
          $('studio-chat-status').textContent = `Reloading ${defaultModel} to write the answer…`;
          const restored = await activateModel(originalId, { quiet: true });
          if (chatController !== controller) return;
          if (!restored) throw new Error(status.message || `TOTN could not reload ${defaultModel} for the answer.`);
          switchedForVision = false;
        }
        const model = status.activeModel;
        if (!model || model !== defaultModel) throw new Error('The original model is not active for the answer. Please try again.');
        // Step 2: pass the image reading to the active text model as an attached text document.
        const readingText = `Image reading from ${visionModel} for the student's image. Use it as evidence about the image when you answer the question.\n\n${reading.slice(0, 12000)}`;
        const attachResponse = await fetchImpl('/api/study/attach', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TOTN-Local': '1' },
          body: JSON.stringify({ filename: 'image-reading.txt', data: encodeBase64Text(readingText) }),
        });
        if (chatController !== controller) return;
        const attached = await attachResponse.json().catch(() => ({}));
        if (!attachResponse.ok || !attached?.id) throw new Error(attached?.error || 'The image reading could not be prepared for the answer.');
        const question = message || 'Describe this image and explain what it shows for a student.';
        const history = boundedHistory(conversation.messages.slice(0, -1));
        const genSettings = currentGenerationSettings();
        streamingText = `${visionModel} read the image. ${model} is writing the answer…`;
        renderChat();
        const answerResponse = await fetchImpl('/api/study/ai/general-chat/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json', 'X-TOTN-Temperature': String(genSettings.temperature),
            'X-TOTN-Max-Tokens': String(genSettings.maxTokens), 'X-TOTN-Preset': genSettings.preset,
            'X-TOTN-Attachment': attached.id,
          },
          body: JSON.stringify(generalChatBody(model, question, history)),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
        });
        if (chatController !== controller) return;
        if (!answerResponse.ok) {
          const data = await answerResponse.json().catch(() => ({}));
          throw new Error(data?.error || `${model} did not return a usable answer.`);
        }
        const result = await readReplyStream(answerResponse, controller, text => {
          streamingText = text.slice(0, 8000);
          renderChat();
        });
        if (chatController !== controller) return;
        if (!result || typeof result.answer !== 'string' || !result.answer.trim() || result.answer.length > 8000 || result.model !== model
          || !Number.isInteger(result.historyExchanges) || typeof result.historyTrimmed !== 'boolean') {
          throw new Error(`${model} returned an invalid reply. Please try again.`);
        }
        conversation.messages.push({ role: 'assistant', content: result.answer, model: result.model, mode: 'image', visionModel, visionReading: reading.slice(0, 4000) });
        conversation.messages = trimMessages(conversation.messages);
        conversation.updatedAt = now();
        rememberLastImage(conversation.id, { name: file.name, type: file.type || 'image/jpeg', size: file.size || 0, dataUrl });
        moveRecent(conversation);
        return;
      }
      // Single-model path: the active vision model reads the image directly.
      let model = status.activeModel;
      let useVisionRuntime = false;
      if (!status.runtime?.vision) {
        if (visionRuntimeAvailable && visionRuntimeModel) {
          model = visionRuntimeModel;
          useVisionRuntime = true;
        }
        if (!useVisionRuntime) {
          const candidate = preferredVision();
          if (!candidate) throw new Error('The active model cannot read images. Open Library and load a vision or OCR model with its projector (mmproj) file.');
          $('studio-chat-status').textContent = `Switching to ${candidate.alias} for images…`;
          const switched = await activateModel(candidate.id, { quiet: true });
          if (chatController !== controller) return;
          if (!switched || !status.runtime?.vision) throw new Error(status.message || 'TOTN could not switch to an installed vision model.');
          model = status.activeModel;
          if (!model) throw new Error('No active vision model is ready.');
        }
      }
      const dataUrl = options.dataUrl || await prepareImage(file);
      userImageMessage.thumbnail = await makeThumbnailFromDataUrl(dataUrl);
      if (chatController !== controller) return;
      const task = inferImageTask(message);
      const response = await fetchImpl('/api/study/ai/image/stream', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, task, question: message, image: dataUrl }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
      });
      if (chatController !== controller) return;
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || 'The local model did not return a usable answer.');
      }
      const result = await readReplyStream(response, controller, text => {
        streamingText = text.slice(0, 12000);
        renderChat();
      });
      if (chatController !== controller) return;
      if (!result || typeof result.text !== 'string' || !result.text.trim() || result.text.length > 12000 || result.model !== model || result.task !== task) {
        throw new Error('The local model returned an invalid answer. Please try again.');
      }
      conversation.messages.push({ role: 'assistant', content: result.text, model: result.model, mode: 'image' });
      conversation.messages = trimMessages(conversation.messages);
      conversation.updatedAt = now();
      rememberLastImage(conversation.id, { name: file.name, type: file.type || 'image/jpeg', size: file.size || 0, dataUrl });
      moveRecent(conversation);
    } catch (error) {
      if (chatController !== controller) return;
      chatError(error.name === 'AbortError' ? 'Reading stopped.' : error.name === 'TimeoutError' ? 'The image took too long. Try a smaller image or another question.' : error instanceof TypeError ? 'Cannot reach TOTN. Check the app and active model, then try again.' : error.message);
    } finally {
      if (switchedForVision && status.activeId !== originalId && !destroyed) {
        try { await activateModel(originalId, { quiet: true }); } catch { /* Keep the original error. */ }
      }
      if (chatController === controller) {
        chatController = null;
        chatPending = false;
        streamingText = '';
        persistConversations();
        renderConversations();
        renderChat();
        $('studio-chat-input').focus();
      }
    }
  }

  async function activateModel(id, { quiet = false } = {}) {
    if (hubBusy || !id || destroyed) return false;
    hubBusy = true;
    hubError();
    clearTimeoutImpl(toastTimer);
    show('studio-toast', false);
    $('studio-toast').textContent = '';
    $('hub-status').textContent = 'Loading the selected local model. AI and PDF work must be finished…';
    renderHub();
    try {
      const response = await fetchImpl('/api/models/active', { method: 'POST', headers: managementHeaders(true), body: JSON.stringify({ id }), signal: AbortSignal.timeout(240000) });
      const result = await responseData(response, 'The local model could not be loaded.');
      if (destroyed || !backgroundActive) return false;
      let current = result;
      if (result.runtime) setStatus(result);
      else current = await refreshStatus();
      if (current?.activeId !== id) throw new Error('TOTN returned a different active model. Refresh Library before chatting.');
      if (!current.available || current.runtime?.state !== 'ready' || current.runtime?.transitioning) {
        throw new Error(current.message || 'The model process started, but local AI is not ready yet. Retry from Library.');
      }
      if (!quiet) notify(`${current.activeModel} is ready for Ink and Guide.`);
      return true;
    } catch (error) {
      if (!destroyed && backgroundActive) {
        hubError(error.name === 'TimeoutError' ? 'Model loading took too long. Check RAM or try a smaller model / the recorded 8192 fallback.' : error.message);
        await refreshStatus({ quiet: true });
      }
      return false;
    } finally {
      hubBusy = false;
      if (!destroyed && backgroundActive) {
        $('hub-status').textContent = '';
        renderHub();
        renderChat();
      }
    }
  }

  async function removeModel(id) {
    if (hubBusy || !confirmImpl('Remove this non-default model file from TOTN? This cannot be undone.')) return;
    hubBusy = true;
    hubError();
    try {
      const response = await fetchImpl('/api/models/remove', { method: 'POST', headers: managementHeaders(true), body: JSON.stringify({ id, confirm: true }) });
      const result = await responseData(response, 'The model could not be removed.');
      if (result.status) setStatus(result.status);
      else await refreshStatus();
      notify(result.cleanupWarning || 'The non-default model was removed from TOTN.');
    } catch (error) { hubError(error.message); }
    finally { hubBusy = false; renderHub(); }
  }

  async function searchHub(event) {
    event?.preventDefault();
    if (searchController) searchController.abort();
    const controller = new AbortController();
    searchController = controller;
    const query = $('hub-search-input').value.trim();
    $('hub-search-status').textContent = query ? 'Searching Hugging Face…' : 'Showing curated starting points; no search text is sent.';
    show('hub-files-panel', false);
    show('hub-search-results', true);
    try {
      const response = await fetchImpl(`/api/models/hub?query=${encodeURIComponent(query)}`, { headers: managementHeaders(), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]) });
      const result = await responseData(response, 'The model catalog could not be loaded.');
      if (searchController !== controller) return;
      const list = $('hub-search-results');
      list.replaceChildren();
      const repositories = Array.isArray(result.repositories) ? result.repositories : [];
      $('hub-search-status').textContent = result.cached
        ? `Offline: showing saved search results from ${formatCacheDate(result.cachedAt)}. Downloads need internet.`
        : repositories.length ? `${repositories.length} repositories. Check the model card and license before downloading.` : 'No GGUF repositories found. Try another search.';
      for (const repository of repositories) {
        const card = element('article', 'hub-repository-card');
        const identity = element('div', '');
        identity.append(element('strong', '', repository.name || repository.repo), element('p', '', `${repository.repo}${repository.gated ? ' · gated repository; access may fail' : ''}`));
        const button = element('button', 'studio-button secondary small', 'View GGUF files');
        button.type = 'button';
        button.addEventListener('click', () => showFiles(repository.repo));
        card.append(identity, button);
        list.append(card);
      }
    } catch (error) {
      if (error.name !== 'AbortError') $('hub-search-status').textContent = error.message;
    } finally { if (searchController === controller) searchController = null; }
  }

  async function showFiles(repo) {
    if (!repo) return;
    filesController?.abort();
    const controller = new AbortController();
    filesController = controller;
    $('hub-files-title').textContent = `GGUF files · ${repo}`;
    $('hub-files-list').replaceChildren(element('p', 'hub-muted', 'Loading repository files…'));
    show('hub-files-panel', true);
    show('hub-search-results', false);
    try {
      const response = await fetchImpl(`/api/models/hub/files?repo=${encodeURIComponent(repo)}&revision=main`, { headers: managementHeaders(), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]) });
      const result = await responseData(response, 'The repository files could not be loaded.');
      if (filesController !== controller) return;
      const list = $('hub-files-list');
      list.replaceChildren();
      const files = Array.isArray(result.files) ? result.files : [];
      if (result.cached) list.append(element('p', 'hub-muted', `Offline: showing the saved file list from ${formatCacheDate(result.cachedAt)}. Downloads need internet.`));
      if (!files.length) list.append(element('p', 'hub-muted', 'No supported GGUF files were listed.'));
      for (const file of files) {
        const card = element('article', 'hub-file-card');
        const identity = element('div', '');
        identity.append(element('strong', '', file.fileName || file.path), element('p', '', file.path));
        const button = element('button', 'studio-button primary small', file.sha256 ? 'Download' : 'Hash unavailable');
        button.type = 'button';
        button.disabled = !file.sha256 || file.fit?.tone === 'bad' || (status.downloads || []).some(job => ACTIVE_DOWNLOADS.has(job.state));
        button.addEventListener('click', () => startDownload(file));
        const meta = element('div', 'hub-model-meta');
        if (file.projector) meta.append(element('span', 'hub-tag warn', 'Vision projector (mmproj)'));
        meta.append(element('span', 'hub-tag', formatBytes(file.size)), element('span', `hub-tag ${file.fit?.tone || ''}`, file.fit?.label || 'Fit unknown'), element('span', `hub-tag ${file.sha256 ? 'ok' : 'bad'}`, file.sha256 ? 'SHA-256 listed' : 'No expected hash'));
        card.append(identity, button, meta);
        list.append(card);
      }
    } catch (error) {
      if (error.name !== 'AbortError' && filesController === controller) $('hub-files-list').replaceChildren(element('p', 'studio-error', error.message));
    } finally { if (filesController === controller) filesController = null; }
  }

  function updateDownload(job) {
    const downloads = Array.isArray(status.downloads) ? status.downloads : [];
    const found = downloads.some(item => item.id === job.id);
    status = { ...status, downloads: found ? downloads.map(item => item.id === job.id ? job : item) : [job, ...downloads] };
    renderDownloads();
  }

  async function downloadDefaultModel() {
    const file = {
      repo: 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF',
      path: 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
      revision: 'main',
      sha256: '2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e',
      size: 2497280736,
      fileName: 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
      fit: { tone: 'ok', label: 'Likely fits' },
      acknowledgeSlow: true,
    };
    await startDownload(file);
  }

  async function resumeDownload(spec) {
    hubError('');
    try {
      const response = await fetchImpl('/api/models/downloads', {
        method: 'POST', headers: managementHeaders(true),
        body: JSON.stringify({ repo: spec.repo, path: spec.path, revision: spec.revision || 'main', acknowledgeSlow: true, ...(spec.source === 'modelscope' ? { source: 'modelscope' } : {}) }),
      });
      const result = await responseData(response, 'The download could not be started.');
      if (destroyed || !backgroundActive) return;
      updateDownload(result.download);
      void pollDownload(result.download.id);
      const downloads = $('hub-downloads');
      downloads?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    } catch (error) {
      hubError(error?.message || 'The download could not be resumed.');
    }
  }

  function downloadSource() {
    const select = $('hub-download-source');
    return select && select.value === 'modelscope' ? 'modelscope' : 'huggingface';
  }

  async function startDownload(file) {
    if (destroyed) return;
    if (!backgroundActive) { hubError('Open the Library view to start a download.'); return; }
    if (!file?.sha256) { hubError('This file does not have a verified SHA-256.'); return; }
    if (file.fit?.tone === 'bad') { hubError('This file is likely too large for this computer.'); return; }
    // Battery awareness: warn before a heavy download on battery power.
    try {
      const battery = (win.navigator && typeof win.navigator.getBattery === 'function') ? await win.navigator.getBattery() : null;
      if (battery && battery.charging === false && (battery.level || 1) < 0.25) {
        if (!confirmImpl('Your battery is low and not charging. A large download may drain it. Continue?')) return;
      }
    } catch { /* battery API unavailable */ }
    const autoAcknowledge = file?.acknowledgeSlow === true;
    if (file.fit?.tone === 'warn' && !autoAcknowledge && !confirmImpl('This model may be slow or heavy on this computer. Continue with the verified download?')) return;
    hubError();
    const source = file?.source === 'modelscope' || file?.source === 'huggingface' ? file.source : downloadSource();
    const downloadBody = acknowledgeSlow => ({ repo: file.repo, path: file.path, revision: file.revision || 'main', acknowledgeSlow, ...(source === 'modelscope' ? { source: 'modelscope' } : {}) });
    try {
      let acknowledgeSlow = autoAcknowledge || file.fit?.tone === 'warn';
      let response = await fetchImpl('/api/models/downloads', {
        method: 'POST', headers: managementHeaders(true),
        body: JSON.stringify(downloadBody(acknowledgeSlow)),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 409 && /confirm that you accept/i.test(data?.error || '') && !acknowledgeSlow) {
          if (!confirmImpl(data.error || 'Confirm that you accept a model that may be slow on this computer.')) { hubError(data.error); return; }
          acknowledgeSlow = true;
          response = await fetchImpl('/api/models/downloads', {
            method: 'POST', headers: managementHeaders(true),
            body: JSON.stringify(downloadBody(acknowledgeSlow)),
          });
        }
      }
      const result = await responseData(response, 'The download could not be started.');
      if (destroyed || !backgroundActive) return;
      updateDownload(result.download);
      void pollDownload(result.download.id);
    } catch (error) { if (!destroyed && backgroundActive) hubError(error.message); }
  }

  async function cancelDownload(id) {
    try {
      const response = await fetchImpl('/api/models/downloads/cancel', { method: 'POST', headers: managementHeaders(true), body: JSON.stringify({ id }) });
      const result = await responseData(response, 'The download could not be cancelled.');
      updateDownload(result.download);
    } catch (error) { hubError(error.message); }
  }

  function reconcileDownloadPolling() {
    if (destroyed || !backgroundActive) return;
    const downloads = Array.isArray(status.downloads) ? status.downloads : [];
    for (const job of downloads) {
      if (job?.id && ACTIVE_DOWNLOADS.has(job.state) && !polling.has(job.id)) void pollDownload(job.id);
    }
  }

  async function pollDownload(id) {
    if (destroyed || !backgroundActive || polling.has(id)) return;
    const controller = new AbortController();
    polling.set(id, controller);
    let finalJob = null;
    let failures = 0;
    try {
      while (!destroyed && !controller.signal.aborted) {
        const proceed = await delay(pollIntervalMs, setTimeoutImpl, clearTimeoutImpl, controller.signal);
        if (!proceed) break;
        try {
          const response = await fetchImpl(`/api/models/downloads/${encodeURIComponent(id)}`, {
            headers: managementHeaders(), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          });
          const result = await responseData(response, 'The download status could not be read.');
          if (destroyed || controller.signal.aborted) break;
          failures = 0;
          updateDownload(result.download);
          if (!ACTIVE_DOWNLOADS.has(result.download.state)) { finalJob = result.download; break; }
        } catch (error) {
          if (destroyed || controller.signal.aborted) break;
          failures++;
          if (failures >= 5) {
            hubError(`Lost track of this download: ${error.message} Automatic reconnect will retry when TOTN can be reached.`);
            break;
          }
        }
      }
    } finally {
      if (finalJob && !destroyed && !controller.signal.aborted && backgroundActive) {
        // Keep this id marked while refreshing so reconciliation cannot start a duplicate final poller.
        await refreshStatus({ quiet: true });
      }
      if (polling.get(id) === controller) polling.delete(id);
      if (finalJob && !destroyed && !controller.signal.aborted && backgroundActive) {
        notify(finalJob.state === 'complete' ? 'Download verified and added to Model files.' : finalJob.message || `Download ${finalJob.state}.`);
      }
    }
  }

  function syncImport() {
    const file = $('hub-import-file').files?.[0];
    $('hub-import-file-name').textContent = file ? `${file.name} · ${formatBytes(file.size)}` : 'No file selected.';
    $('hub-import-button').disabled = !file || Boolean(importController);
    $('hub-import-cancel').hidden = !importController;
  }

  async function importFile(event) {
    event?.preventDefault();
    if (importController) return;
    const input = $('hub-import-file');
    const file = input.files?.[0];
    if (!file || !/\.gguf$/i.test(file.name) || file.size < 8 || file.size > 64 * 1024 ** 3) {
      $('hub-import-status').textContent = 'Choose a valid .gguf file between 8 bytes and 64 GiB.';
      return;
    }
    if (file.size > 8 * 1024 ** 3 && !confirmImpl(`This model is very large (${formatBytes(file.size)}). It may be slow or fail to load on this computer. Import it anyway?`)) return;
    const controller = new AbortController();
    importController = controller;
    hubError();
    $('hub-import-status').textContent = 'Copying and verifying the GGUF. Keep this window open…';
    syncImport();
    try {
      const response = await fetchImpl(`/api/models/import?name=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { ...managementHeaders(), 'Content-Type': 'application/octet-stream' }, body: file, signal: controller.signal,
      });
      const result = await responseData(response, 'The local GGUF import could not be completed.');
      $('hub-import-status').textContent = result.model?.duplicate ? 'This file was already in your library.' : 'Import verified and added to Model files.';
      input.value = '';
      await refreshStatus({ quiet: true });
      notify(result.model?.duplicate ? 'The model was already installed.' : 'Local GGUF imported and verified.');
    } catch (error) {
      $('hub-import-status').textContent = error.name === 'AbortError' ? 'Import cancelled. The partial file was removed.' : error.message;
    } finally {
      importController = null;
      syncImport();
    }
  }

  function openTutorial() {
    const dialog = $('studio-tutorial');
    if (!dialog) return;
    tutorialOpen = true;
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.hidden = false;
  }

  function markModelChoiceSeen() { try { store?.setItem('totn-model-choice-seen-v1', '1'); } catch {} }
  function openModelChoice() {
    const dialog = $('studio-model-choice');
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.hidden = false;
  }
  function closeModelChoice() {
    const dialog = $('studio-model-choice');
    markModelChoiceSeen();
    if (dialog && typeof dialog.close === 'function') dialog.close();
    else if (dialog) dialog.hidden = true;
  }
  // The short model choice follows the welcome tour on first run. It is skipped when a usable model is already on this PC.
  function maybeOpenModelChoice() {
    let seen = false;
    try { seen = store?.getItem('totn-model-choice-seen-v1') === '1'; } catch { seen = false; }
    if (seen) return;
    const library = Array.isArray(status.library) ? status.library : [];
    if (library.some(model => Boolean(model?.available) && !Boolean(model?.projector))) { markModelChoiceSeen(); return; }
    openModelChoice();
  }
  async function chooseModelDownload() {
    closeModelChoice();
    navigate('models');
    await downloadDefaultModel();
    if (!$('hub-error').textContent) notify('The default model download started in Library. Watch Download activity.');
  }
  function chooseModelImport() {
    closeModelChoice();
    navigate('models');
    const input = $('hub-import-file');
    if (input && typeof input.click === 'function') input.click();
    notify('Choose a .gguf file to import.');
  }
  function chooseModelLater() {
    closeModelChoice();
    notify('You can choose a model any time in Library.');
  }

  function closeTutorial() {
    const dialog = $('studio-tutorial');
    try { store?.setItem('totn-tutorial-seen-v1', '1'); } catch {}
    tutorialOpen = false;
    if (dialog && typeof dialog.close === 'function') dialog.close();
    else if (dialog) dialog.hidden = true;
    if (statusLoaded) maybeOpenModelChoice();
    else modelChoicePending = true;
  }

  function bind(id, type, listener) { $(id).addEventListener(type, listener); }

  function start() {
    if (started) return;
    started = true;
    try { visionPreference = store?.getItem('totn-vision-model-v1') || null; } catch { visionPreference = null; }
    loadInkSettings();
    syncSettingsPanel();
    loadConversations();
    lockIfNeeded();
    bind('studio-tutorial-start', 'click', closeTutorial);
    bind('studio-tutorial', 'cancel', event => { event.preventDefault(); closeTutorial(); });
    bind('studio-model-choice-download', 'click', () => { void chooseModelDownload(); });
    bind('studio-model-choice-import', 'click', chooseModelImport);
    bind('studio-model-choice-later', 'click', chooseModelLater);
    bind('studio-model-choice', 'cancel', event => { event.preventDefault(); chooseModelLater(); });
    // The quick-start card is the first thing on screen every time the app opens.
    openTutorial();
    bind('model-switch-close', 'click', closeModelSwitch);
    bind('model-switch-library', 'click', () => { closeModelSwitch(); navigate('models'); });
    bind('model-switch-dialog', 'cancel', event => { event.preventDefault(); closeModelSwitch(); });
    bind('image-studio-close', 'click', closeImageStudio);
    bind('image-studio-generate', 'click', () => { void generateImageStudio(); });
    bind('image-studio-download-model', 'click', () => { void startImageStudioModelDownload(); });
    bind('image-studio-download-cancel', 'click', () => { void cancelImageStudioModelDownload(); });
    bind('image-studio-dialog', 'cancel', event => { event.preventDefault(); closeImageStudio(); });
    bind('studio-new-chat', 'click', newConversation);
    bind('nav-chat', 'click', () => navigate('chat'));
    bind('nav-models', 'click', () => navigate('models'));
    bind('studio-model-chip', 'click', openModelSwitch);
    bind('studio-menu', 'click', () => {
      const open = $('studio-sidebar').classList.toggle('open');
      $('studio-menu').setAttribute('aria-expanded', String(open));
    });
    bind('studio-chat-form', 'submit', event => { event.preventDefault(); void sendCurrentMessage(); });
    bind('studio-chat-input', 'input', syncComposer);
    bind('studio-chat-input', 'keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!$('studio-chat-send').disabled) void sendCurrentMessage();
      }
    });
    bind('studio-chat-stop', 'click', () => stopChat());
    bind('studio-chat-clear', 'click', clearCurrent);
    for (const [id, text] of [
      ['studio-prompt-explain', 'Untangle this idea in plain words with a simple example: '],
      ['studio-prompt-plan', 'Help me plan a realistic routine for: '],
      ['studio-prompt-quiz', 'Test my recall one question at a time on: '],
    ]) bind(id, 'click', () => { $('studio-chat-input').value = text; syncComposer(); $('studio-chat-input').focus(); });
    bind('hub-refresh', 'click', () => { hubError(); void refreshStatus(); });
    bind('image-tool-open', 'click', openImageStudio);
    bind('image-tool-open-bar', 'click', openImageStudio);
    bind('hub-vision-load', 'click', () => {
      const select = $('hub-vision-model');
      if (select && select.value) void activateVisionModel(select.value);
    });
    bind('hub-gpu-settings', 'click', () => { void openGpuSettings(); });
    bind('studio-gpu-close', 'click', closeGpuSettings);
    bind('studio-gpu-save', 'click', () => { void saveGpuSettings(true); });
    bind('studio-gpu-save-only', 'click', () => { void saveGpuSettings(false); });
    bind('hub-retry-model', 'click', () => { if (status.activeId) void activateModel(status.activeId); });
    bind('hub-search-form', 'submit', searchHub);
    bind('hub-files-back', 'click', () => { show('hub-files-panel', false); show('hub-search-results', true); });
    bind('hub-import-file', 'change', syncImport);
    bind('hub-import-form', 'submit', importFile);
    bind('hub-import-cancel', 'click', () => importController?.abort());
    bind('studio-attach-image', 'click', () => $('studio-image-file').click());
    bind('studio-attach-file', 'click', () => $('studio-file-file').click());
    bind('studio-attach-toggle', 'click', () => {
      const popup = $('studio-attach-popup');
      const toggle = $('studio-attach-toggle');
      if (!popup) return;
      const open = popup.hidden;
      popup.hidden = !open;
      if (toggle) toggle.setAttribute('aria-expanded', String(open));
    });
    for (const id of ['studio-attach-image', 'studio-attach-file', 'studio-attach-slides', 'studio-voice-input', 'studio-clip']) {
      const button = $(id);
      if (button) button.addEventListener('click', () => {
        const popup = $('studio-attach-popup');
        const toggle = $('studio-attach-toggle');
        if (popup) popup.hidden = true;
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
      });
    }
    bind('studio-lock-unlock', 'click', unlock);
    bind('studio-set-pin', 'click', setPin);
    bind('studio-backup', 'click', backupData);
    bind('studio-usage', 'click', showUsage);
    bind('studio-restore', 'click', restoreData);
    bind('studio-restore-file', 'change', handleRestoreFile);
    bind('studio-voice-input', 'click', startVoiceInput);
    bind('studio-clip', 'click', () => { void clipFromClipboard(); });
    bind('studio-attach-slides', 'click', () => { openGuidePanel(); $('studio-slides-file').click(); });
    bind('study-back-chat', 'click', () => navigate('chat'));
    bind('studio-image-file', 'change', handleImageFile);
    bind('studio-file-file', 'change', handleFileFile);
    bind('studio-slides-file', 'change', () => handleSlidesFile($('studio-slides-file').files?.[0] || null));
    bind('studio-attachment-remove', 'click', removeAttachment);
    bind('studio-vision-model', 'change', () => { rememberVision($('studio-vision-model').value); syncAttachment(); });
    bind('studio-reuse-image', 'click', () => { reuseLastImage = !reuseLastImage; chatError(); syncComposer(); });
    bind('studio-settings-button', 'click', openSettings);
    bind('studio-settings-close', 'click', closeSettings);
    bind('studio-reply-length', 'change', event => { inkSettings.replyLength = event.target.value; saveInkSettings(); syncSettingsPanel(); });
    bind('studio-temperature', 'change', event => { inkSettings.temperature = Number(event.target.value); saveInkSettings(); syncSettingsPanel(); });
    bind('studio-study-preset', 'change', event => { inkSettings.preset = event.target.value; saveInkSettings(); syncSettingsPanel(); });
    bind('studio-custom-instructions', 'input', event => {
      const value = String(event.target.value || '').replace(/\r\n?/g, '\n').slice(0, 1200);
      inkSettings.customInstructions = value;
      if (event.target.value !== value) event.target.value = value;
      saveInkSettings();
    });
    bind('studio-use-notes', 'change', event => { inkSettings.useNotes = Boolean(event.target.checked); saveInkSettings(); syncSettingsPanel(); });
    bind('studio-use-tools', 'change', event => { inkSettings.useTools = Boolean(event.target.checked); saveInkSettings(); syncSettingsPanel(); });
    bind('studio-use-two-models', 'change', event => { inkSettings.twoModelImages = Boolean(event.target.checked); saveInkSettings(); syncSettingsPanel(); renderChat(); });
    bind('studio-error-reporting', 'change', event => { inkSettings.errorReporting = Boolean(event.target.checked); saveInkSettings(); syncSettingsPanel(); });
    bind('studio-chat-copy', 'click', () => { void copyPage(); });
    bind('studio-chat-read', 'click', readAloud);
    bind('studio-flashcards', 'click', () => { void generateFlashcards(); });
    bind('studio-flashcards-prev', 'click', () => { if (flashcards.length) { flashcardIndex = (flashcardIndex - 1 + flashcards.length) % flashcards.length; flashcardFlipped = false; renderFlashcard(); } });
    bind('studio-flashcards-next', 'click', () => { if (flashcards.length) { flashcardIndex = (flashcardIndex + 1) % flashcards.length; flashcardFlipped = false; renderFlashcard(); } });
    bind('studio-flashcards-again', 'click', () => rateCard('again'));
    bind('studio-flashcards-good', 'click', () => rateCard('good'));
    const fcDialog = $('studio-flashcards-dialog');
    if (fcDialog) fcDialog.addEventListener('keydown', (event) => {
      if (!flashcards.length) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); flashcardIndex = (flashcardIndex - 1 + flashcards.length) % flashcards.length; flashcardFlipped = false; renderFlashcard(); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); flashcardIndex = (flashcardIndex + 1) % flashcards.length; flashcardFlipped = false; renderFlashcard(); }
      else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); flashcardFlipped = !flashcardFlipped; renderFlashcard(); }
      else if (event.key === '1') { event.preventDefault(); rateCard('again'); }
      else if (event.key === '2') { event.preventDefault(); rateCard('good'); }
    });
    bind('studio-flashcards-due', 'click', () => jumpToDue());
    bind('studio-flashcards-close', 'click', () => $('studio-flashcards-dialog').close?.());
    bind('studio-flashcards-export', 'click', exportFlashcards);
    bind('studio-chat-export', 'click', exportPage);
    bind('studio-compare', 'click', openCompare);
    bind('studio-compare-run', 'click', () => { void runCompare(); });
    bind('studio-compare-close', 'click', () => { const d = $('studio-compare-dialog'); if (d && typeof d.close === 'function') d.close(); else if (d) d.hidden = true; });
    bind('studio-compare-save', 'click', () => {
      const result = $('studio-compare-result');
      if (!result || !result.textContent.trim()) { chatError('Run a comparison first.'); return; }
      const text = result.textContent.trim();
      try { if (navigator?.clipboard?.writeText) { navigator.clipboard.writeText(text); chatError('Comparison results copied to the clipboard.'); return; } } catch {}
      chatError('Clipboard is not available.');
    });
    function runSearch() {
      const input = $('studio-search-input');
      const results = $('studio-search-results');
      if (!input || !results) return;
      const query = String(input.value || '').toLowerCase().trim();
      results.replaceChildren();
      if (!query) return;
      const matches = (conversations || []).filter((conv) => {
        if (!conv) return false;
        const title = String(conv.title || '').toLowerCase();
        if (title.includes(query)) return true;
        return (conv.messages || []).some((m) => typeof m?.content === 'string' && m.content.toLowerCase().includes(query));
      }).slice(0, 20);
      for (const conv of matches) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'studio-button secondary small';
        btn.style.width = '100%';
        btn.style.textAlign = 'left';
        btn.textContent = conv.title || 'Untitled page';
        btn.addEventListener('click', () => { selectConversation(conv.id); const d = $('studio-search-dialog'); if (d && typeof d.close === 'function') d.close(); else if (d) d.hidden = true; });
        results.append(btn);
      }
      if (!matches.length) { const p = doc.createElement('p'); p.className = 'hub-muted'; p.textContent = 'No matches.'; results.append(p); }
    }
    bind('studio-search', 'click', () => { const d = $('studio-search-dialog'); if (d && typeof d.showModal === 'function') { if (!d.open) d.showModal(); } else if (d) d.hidden = false; const i = $('studio-search-input'); if (i) { i.value = ''; i.focus(); } const r = $('studio-search-results'); if (r) r.replaceChildren(); });
    const searchInput = $('studio-search-input');
    if (searchInput) searchInput.addEventListener('input', runSearch);
    bind('studio-search-close', 'click', () => { const d = $('studio-search-dialog'); if (d && typeof d.close === 'function') d.close(); else if (d) d.hidden = true; });
    bind('studio-pages-export', 'click', exportAllPages);
    bind('studio-pages-import', 'click', () => $('studio-pages-file').click());
    bind('studio-pages-file', 'change', () => {
      const input = $('studio-pages-file');
      const file = input.files?.[0] || null;
      input.value = '';
      void importAllPages(file);
    });
    bind('studio-page-search', 'input', renderConversations);
    bind('studio-chat-input', 'paste', event => {
      if (chatPending || guideOpen) return;
      const data = event.clipboardData;
      const files = [...(data?.files || [])];
      const items = [...(data?.items || [])].map(item => item?.kind === 'file' ? item.getAsFile?.() : null).filter(Boolean);
      const file = [...files, ...items].find(candidate => IMAGE_TYPES.test(candidate?.type || ''));
      if (!file) return;
      event.preventDefault?.();
      acceptImageFile(file);
    });
    const chatColumn = $('studio-chat-column');
    for (const type of ['dragover', 'dragenter']) chatColumn.addEventListener(type, event => {
      if (guideOpen || chatPending) return;
      event.preventDefault?.();
      chatColumn.classList.add('dragging');
    });
    chatColumn.addEventListener('dragleave', () => chatColumn.classList.remove('dragging'));
    chatColumn.addEventListener('drop', event => {
      event.preventDefault?.();
      chatColumn.classList.remove('dragging');
      if (guideOpen || chatPending) return;
      const file = event.dataTransfer?.files?.[0] || null;
      if (!file) return;
      if (/\.(pptx|md|txt|pdf)$/i.test(file.name || '')) handleSlidesFile(file);
      else acceptImageFile(file);
    });
    win.addEventListener('totn:ask-ink', event => askInInk(event.detail));
    win.addEventListener('pagehide', () => { stopChat(false); stopBackgroundPolling(); persistConversations(); });
    win.addEventListener('pageshow', event => {
      if (event.persisted) { startBackgroundPolling(); void refreshStatus({ quiet: true }); }
    });
    win.addEventListener('beforeunload', event => { if (chatPending || importController) { event.preventDefault(); event.returnValue = ''; } });
    renderAll();
    navigate('chat');
    startBackgroundPolling();
    void refreshStatus();
    void checkUpdateNotice();
  }

  async function checkUpdateNotice() {
    try {
      const response = await fetch('/api/update');
      if (!response.ok) return;
      const data = await response.json();
      const notice = $('studio-update-notice');
      if (!notice) return;
      if (data?.available && data?.version) {
        notice.hidden = false;
        notice.textContent = `Update available: ${data.version}${data.notes ? ' — ' + data.notes : ''}${data.url ? ' (open ' + data.url + ')' : ''}`;
      } else {
        notice.hidden = true;
      }
    } catch {
      // Update check is optional; ignore failures.
    }
  }

  function destroy() {
    destroyed = true;
    stopChat(false);
    stopBackgroundPolling();
    stopImageStudioDownloadPoll();
    if (toastTimer) clearTimeoutImpl(toastTimer);
    searchController?.abort();
    filesController?.abort();
    importController?.abort();
  }

  return {
    start, destroy, navigate, refreshStatus, newConversation, selectConversation, clearCurrent,
    sendCurrentMessage, stopChat, activateModel, removeModel, searchHub, showFiles,
    startDownload, cancelDownload, pollDownload, importFile, downloadDefaultModel,
    renameConversation, deleteConversation, copyPage, exportPage, exportAllPages, importAllPages,
    editLastMessage, retryLastMessage,
    openSettings, closeSettings, syncSettingsPanel, reportError,
    get status() { return status; }, get conversations() { return conversations; },
    get currentConversationId() { return currentId; }, get currentView() { return currentView; },
    get chatPending() { return chatPending; }, get hubBusy() { return hubBusy; },
    get settings() { return inkSettings; }, get generationSettings() { return currentGenerationSettings(); },
  };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && !window.__TOTN_STUDIO_FIXTURE__) {
  setupTheme(document, window);
  createStudioController({
    document, window, fetchImpl: globalThis.fetch.bind(globalThis),
    confirmImpl: (...args) => globalThis.confirm(...args),
  }).start();
}
