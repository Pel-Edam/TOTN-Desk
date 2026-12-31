import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import zlib from 'node:zlib';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { generateDeck, EXAMPLES } from './slides.mjs';
import { createPptx } from './pptx.mjs';
import { validateStudyGuide } from './study-data.mjs';
import { createStudyAi } from './study-ai.mjs';
import { DEFAULT_MODEL, STABLE_DIFFUSION_MODEL, ModelError } from './model-library.mjs';
import { createDefaultModelRuntime, hasVulkanRuntime } from './model-runtime.mjs';
import { DEFAULT_GPU_SETTINGS, applyGpuSettingsToEnv, readGpuSettings, validateGpuSettings, writeGpuSettings } from './gpu-settings.mjs';
import { checkForUpdate } from './update-check.mjs';
import { createErrorLog, ERROR_LOG_NAME } from './error-log.mjs';

const PORT = 4317;
const APP_VERSION = '1.0.0';
let updateInfo = null;
function getLanIp() {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}
const MAX_BODY = 1024 * 1024;
const MAX_MODEL_BYTES = 64 * 1024 ** 3;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => record(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const readable = value => typeof value === 'string' && /[\p{L}\p{N}]/u.test(value);
const shortText = (value, maximum, required = true) => typeof value === 'string' && value.length <= maximum
  && (!required || value.trim().length > 0);
const validPoint = (value, maximum) => shortText(value, maximum);
const validModel = value => shortText(value, 200);
const validCustomInstructions = value => value === undefined
  || (typeof value === 'string' && value.trim().length > 0 && value.length <= 1200
    && Buffer.byteLength(value, 'utf8') <= 2400 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));

// Keep the public boundary aligned with the adapter and the 100-section study-guide contract. In particular,
// configureGuide sends at most eight sampled slides but slideCount describes the complete imported deck.
const BODY_VALIDATORS = Object.freeze({
  explain: data => exactKeys(data, ['model', 'title', 'points', 'speakerNotes']) && validModel(data.model)
    && shortText(data.title, 3000) && Array.isArray(data.points) && data.points.length <= 400
    && data.points.every(point => validPoint(point, 12000)) && shortText(data.speakerNotes, 12000, false)
    && data.title.length + data.speakerNotes.length + data.points.reduce((sum, point) => sum + point.length, 0) <= 6000
    && [...data.points, data.speakerNotes].some(readable),
  quiz: data => exactKeys(data, ['model', 'title', 'points', 'speakerNotes']) && validModel(data.model)
    && shortText(data.title, 3000) && Array.isArray(data.points) && data.points.length <= 400
    && data.points.every(point => validPoint(point, 12000)) && shortText(data.speakerNotes, 12000, false)
    && data.title.length + data.speakerNotes.length + data.points.reduce((sum, point) => sum + point.length, 0) <= 6000
    && [...data.points, data.speakerNotes].some(readable),
  explainBatch: data => {
    if (!exactKeys(data, ['model', 'slides']) || !validModel(data.model)
      || !Array.isArray(data.slides) || data.slides.length < 1 || data.slides.length > 3) return false;
    let total = 0;
    const validSlides = data.slides.every(slide => {
      if (!exactKeys(slide, ['title', 'points', 'speakerNotes']) || !shortText(slide.title, 3000)
        || !Array.isArray(slide.points) || slide.points.length > 400
        || !slide.points.every(point => validPoint(point, 12000)) || !shortText(slide.speakerNotes, 12000, false)) return false;
      const length = slide.title.length + slide.speakerNotes.length
        + slide.points.reduce((sum, point) => sum + point.length, 0);
      total += length;
      return length <= 6000 && [...slide.points, slide.speakerNotes].some(readable);
    });
    return validSlides && (data.slides.length === 1 ? total <= 6000 : total <= 4500);
  },
  summarize: data => {
    if (!exactKeys(data, ['model', 'title', 'slides']) || !validModel(data.model) || !shortText(data.title, 3000)
      || !Array.isArray(data.slides) || data.slides.length < 1 || data.slides.length > 12) return false;
    const validSlides = data.slides.every(slide => exactKeys(slide, ['title', 'points']) && shortText(slide.title, 1000)
      && Array.isArray(slide.points) && slide.points.length <= 7 && slide.points.every(point => validPoint(point, 4000)));
    if (!validSlides) return false;
    const characters = data.title.length + data.slides.reduce((sum, slide) => sum + slide.title.length
      + slide.points.reduce((total, point) => total + point.length, 0), 0);
    return characters <= 9000 && data.slides.some(slide => [slide.title, ...slide.points].some(readable));
  },
  configureGuide: data => {
    if (!exactKeys(data, ['model', 'title', 'slideCount', 'slides']) || !validModel(data.model)
      || !shortText(data.title, 500) || !Number.isSafeInteger(data.slideCount) || data.slideCount < 1 || data.slideCount > 100
      || !Array.isArray(data.slides) || data.slides.length < 1 || data.slides.length > 8 || data.slides.length > data.slideCount) return false;
    const validSlides = data.slides.every(slide => exactKeys(slide, ['title', 'points', 'speakerNotes'])
      && shortText(slide.title, 200) && Array.isArray(slide.points) && slide.points.length <= 2
      && slide.points.every(point => validPoint(point, 200)) && shortText(slide.speakerNotes, 200, false));
    if (!validSlides) return false;
    const characters = data.title.length + data.slides.reduce((sum, slide) => sum + slide.title.length + slide.speakerNotes.length
      + slide.points.reduce((total, point) => total + point.length, 0), 0);
    return characters <= 9000 && data.slides.some(slide => [slide.title, slide.speakerNotes, ...slide.points].some(readable));
  },
  generalChat: data => {
    const keys = data && typeof data === 'object' && !Array.isArray(data) && Object.hasOwn(data, 'instructions')
      ? ['model', 'message', 'history', 'instructions'] : ['model', 'message', 'history'];
    if (!exactKeys(data, keys) || !validModel(data.model) || !readable(data.message)
      || data.message.length > 500 || Buffer.byteLength(data.message, 'utf8') > 1200
      || !validCustomInstructions(data.instructions)
      || !Array.isArray(data.history) || data.history.length > 4 || data.history.length % 2 !== 0) return false;
    return data.history.every((entry, index) => {
      if (!exactKeys(entry, ['role', 'content']) || entry.role !== (index % 2 === 0 ? 'user' : 'assistant')
        || typeof entry.content !== 'string' || !entry.content.trim()) return false;
      return entry.role === 'user'
        ? readable(entry.content) && entry.content.length <= 500 && Buffer.byteLength(entry.content, 'utf8') <= 1200
        : entry.content.length <= 2000;
    });
  },
  imageTool: data => {
    if (!exactKeys(data, ['model', 'task', 'question', 'image']) || !validModel(data.model)
      || !['ocr', 'describe', 'explain', 'summarise'].includes(data.task)
      || typeof data.question !== 'string' || data.question.length > 500
      || Buffer.byteLength(data.question, 'utf8') > 1200
      || (data.question.trim() && (!readable(data.question) || /[\0-\x1f]/.test(data.question)))) return false;
    return typeof data.image === 'string' && data.image.length <= 14 * 1024 * 1024
      && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data.image);
  },
  generalChatStream: data => BODY_VALIDATORS.generalChat(data),
  imageStream: data => BODY_VALIDATORS.imageTool(data),
});
// One guard path (origin, content type, body cap, cancellation) shared by every local model call.
const AI_ACTIONS = Object.freeze({
  '/api/study/ai/explain': 'explain',
  '/api/study/ai/quiz': 'quiz',
  '/api/study/ai/explain-batch': 'explainBatch',
  '/api/study/ai/summarize': 'summarize',
  '/api/study/ai/configure': 'configureGuide',
  '/api/study/ai/general-chat': 'generalChat',
  '/api/study/ai/general-chat/stream': 'generalChatStream',
  '/api/study/ai/image': 'imageTool',
  '/api/study/ai/image/stream': 'imageStream',
});
const files = new Map([
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/study', ['study.html', 'text/html; charset=utf-8']],
  ['/study.html', ['study.html', 'text/html; charset=utf-8']],
  ['/study.css', ['study.css', 'text/css; charset=utf-8']],
  ['/studio.css', ['studio.css', 'text/css; charset=utf-8']],
  ['/studio.mjs', ['studio.mjs', 'text/javascript; charset=utf-8']],
  ['/study.mjs', ['study.mjs', 'text/javascript; charset=utf-8']],
  ['/study-data.mjs', ['study-data.mjs', 'text/javascript; charset=utf-8']],
  ['/pptx-import.mjs', ['pptx-import.mjs', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
  ['/TOTN-logo.svg', ['TOTN-logo.svg', 'image/svg+xml']],
  ['/theme.css', ['theme.css', 'text/css; charset=utf-8']],
  ['/look.css', ['look.css', 'text/css; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
  ['/fonts/orbitron-latin-400-700.woff2', ['fonts/orbitron-latin-400-700.woff2', 'font/woff2']],
  ['/fonts/inter-latin.woff2', ['fonts/inter-latin.woff2', 'font/woff2']],
]);

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJson(request, maximum = 16 * 1024) {
  let length = 0;
  const chunks = [];
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > maximum) {
        request.resume();
        throw Object.assign(new Error('This request is too large. Please use a smaller file.'), { status: 413 });
      }
      chunks.push(chunk);
    }
  } finally {
    // Body receipt has a bounded inactivity window; long local inference/download responses do not.
    request.setTimeout(0);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('The request is not valid JSON.'), { status: 400 }); }
}

function errorStatus(error, fallback = 500) { return Number.isInteger(error?.status) ? error.status : fallback; }
function errorMessage(error, fallback) { return error?.status ? error.message : fallback; }

// Accept the exact JSON media type, optional valid parameters, and UTF-8 only. In particular, do not accept
// application/jsonp, application/json-seq, malformed parameters, or a charset that readJson cannot decode.
function jsonContentTypeAllowed(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split(';');
  if (parts.shift().trim().toLowerCase() !== 'application/json') return false;
  const token = "[A-Za-z0-9!#$%&'*+\\-.^_`|~]+";
  for (const part of parts) {
    const match = part.trim().match(new RegExp(`^(${token})\\s*=\\s*(?:"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"|(${token}))$`));
    if (!match) return false;
    if (match[1].toLowerCase() === 'charset') {
      const charset = (match[2] ?? match[3]).replace(/\\(.)/g, '$1');
      if (charset.toLowerCase() !== 'utf-8') return false;
    }
  }
  return true;
}

// Receipts are deliberately session-scoped and bounded. A restart or eviction fails closed and asks for a
// fresh explanation; it never silently turns an old attribution into proof of a new generation.
export function createGenerationReceiptStore({ limit = 5000, idFactory = randomUUID } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || typeof idFactory !== 'function') throw new TypeError('A positive receipt limit and ID factory are required.');
  const receipts = new Map();
  return {
    issue(model, runtimeVersion) {
      const generationId = idFactory();
      receipts.set(generationId, { model, runtimeVersion });
      if (receipts.size > limit) receipts.delete(receipts.keys().next().value);
      return generationId;
    },
    matches(generationId, model, runtimeVersion) {
      const receipt = receipts.get(generationId);
      return Boolean(receipt && receipt.model === model && receipt.runtimeVersion === runtimeVersion);
    },
    get size() { return receipts.size; },
  };
}

function readGenerationSettings(request) {
  const temperature = Number(request.headers['x-totn-temperature']);
  const maxTokens = Number(request.headers['x-totn-max-tokens']);
  const preset = String(request.headers['x-totn-preset'] || 'default');
  return {
    temperature: Number.isFinite(temperature) ? temperature : 0.3,
    maxTokens: Number.isFinite(maxTokens) ? maxTokens : 450,
    preset: ['default', 'custom', 'concise', 'detailed', 'exam', 'tutor'].includes(preset) ? preset : 'default',
  };
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try { return Buffer.from(value, 'base64'); } catch { return null; }
}

function normalizeExtractedText(text) {
  return String(text || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 200000);
}

function extractZipEntry(buffer, name) {
  let offset = 0;
  while (offset < buffer.length - 30) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) { offset += 1; continue; }
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const fileName = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    const dataStart = offset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + compressedSize;
    if (fileName === name) {
      const compressed = buffer.subarray(dataStart, dataEnd);
      if (method === 0) return compressed;
      if (method === 8) return zlib.inflateRawSync(compressed);
      return null;
    }
    offset = dataEnd;
  }
  return null;
}

function stripXml(value) {
  return value.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}

async function extractDocumentText(filename, buffer) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv') || lower.endsWith('.json')
    || lower.endsWith('.js') || lower.endsWith('.ts') || lower.endsWith('.py') || lower.endsWith('.html')
    || lower.endsWith('.xml') || lower.endsWith('.css')) {
    return normalizeExtractedText(buffer.toString('utf8'));
  }
  if (lower.endsWith('.docx')) {
    const xmlBuffer = extractZipEntry(buffer, 'word/document.xml');
    if (!xmlBuffer) throw new Error('This DOCX file could not be read.');
    return normalizeExtractedText(stripXml(xmlBuffer.toString('utf8')));
  }
  if (lower.endsWith('.pdf')) {
    // Try poppler's pdftotext when it is available.
    let directory;
    try {
      directory = await mkdtemp(join(tmpdir(), 'totn-extract-'));
      const pdfPath = join(directory, 'input.pdf');
      const txtPath = join(directory, 'output.txt');
      await writeFile(pdfPath, buffer);
      await new Promise((resolve, reject) => {
        const child = spawn('pdftotext', ['-layout', pdfPath, txtPath], { windowsHide: true, stdio: 'ignore' });
        child.on('error', reject);
        child.on('close', (code) => code === 0 ? resolve() : reject(new Error('pdftotext failed')));
      });
      const text = await readFile(txtPath, 'utf8');
      return normalizeExtractedText(text);
    } catch (error) {
      // Fall back to a very small best-effort text scan.
      const raw = buffer.toString('latin1');
      const matches = [...raw.matchAll(/\(([^)]{2,})\)/g)].map(match => match[1]);
      const text = matches.join(' ').replace(/\\([nrt])/g, ' ');
      if (text.trim().length < 20) throw new Error('This PDF could not be read. Install poppler (pdftotext) and try again.');
      return normalizeExtractedText(text);
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }
  throw new Error('Unsupported file type. Use PDF, DOCX, or a text file.');
}

export function createAppServer({ studyAi = createStudyAi(), visionStudyAi = null, modelRuntime = null, visionRuntime = null, modelLibrary = null, renderPdf = null, receiptStore = createGenerationReceiptStore(), spawnImpl = null, exitImpl = null, errorLog = null, appRoot = dirname(fileURLToPath(import.meta.url)) } = {}) {
  const gpuSettingsDir = resolve(appRoot, 'models');
  const gpuBackendAvailable = () => process.platform === 'win32' && existsSync(resolve(appRoot, 'llama.cpp-vulkan', 'llama-server.exe')) && hasVulkanRuntime();
  function findImageToolDir() {
    const envPath = process.env.TOTN_SD_DIR || '';
    const candidates = [envPath, join(appRoot, 'image-tool')].filter(Boolean);
    for (const dir of candidates) {
      if (existsSync(join(dir, imageToolBinary))) return dir;
    }
    return null;
  }
  // The Stable Diffusion 1.5 GGUF file is bundled in the full installer. Look in the image-tool folder, a few model folders,
  // and an optional TOTN_SD_MODEL path; the first Stable Diffusion named file wins.
  const SD_NAME = /(?:stable[-_ ]?diffusion|sd[-_ ]?1\.?5|sd15)/i;
  const imageToolBinary = process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli';
  const IMAGE_OUTPUT_DIR = join(appRoot, 'image-output');
  let imageToolBusy = false;
  function ggufFilesIn(dir) {
    try { return readdirSync(dir).filter(name => /\.gguf$/i.test(name)).sort().map(name => ({ name, path: join(dir, name) })); }
    catch { return []; }
  }
  function findImageModel() {
    const found = [];
    const envModel = process.env.TOTN_SD_MODEL || '';
    if (envModel) found.push({ name: envModel.split(/[\\/]/).pop(), path: envModel });
    for (const dir of [join(appRoot, 'image-tool'), join(appRoot, 'models', 'hub', 'second-state', 'stable-diffusion-v1-5-GGUF')]) {
      for (const file of ggufFilesIn(dir)) if (SD_NAME.test(file.name) || dir.includes('stable-diffusion-v1-5-GGUF')) found.push(file);
    }
    for (const file of ggufFilesIn(join(appRoot, 'models'))) if (SD_NAME.test(file.name)) found.push(file);
    try {
      const hub = join(appRoot, 'models', 'hub');
      for (const owner of readdirSync(hub, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
        const ownerDir = join(hub, owner.name);
        for (const repo of readdirSync(ownerDir, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
          for (const file of ggufFilesIn(join(ownerDir, repo.name))) if (SD_NAME.test(file.name) || SD_NAME.test(repo.name)) found.push(file);
        }
      }
    } catch { /* No downloaded model folders yet. */ }
    return found.find(file => existsSync(file.path)) || null;
  }
  // Only real problems (server errors and failed model starts) go to the local log file. User mistakes stay on screen only.
  const logProblem = (title, error, details = '') => {
    if (errorLog && typeof errorLog.write === 'function') void errorLog.write(title, error, details);
  };
  let aiActive = 0;
  let activeAiController = null;
  const attachments = new Map();
  function storeAttachment(text) {
    const id = randomUUID();
    attachments.set(id, { text, expires: Date.now() + 30 * 60 * 1000 });
    // Keep the store small.
    if (attachments.size > 20) {
      const oldest = attachments.keys().next().value;
      attachments.delete(oldest);
    }
    return id;
  }
  function readAttachment(id) {
    const entry = attachments.get(id);
    if (!entry || entry.expires < Date.now()) { attachments.delete(id); return ''; }
    return entry.text;
  }
  let pdfActive = false;
  let modelTransition = false;
  let runtimeTick = 0;

  function transitionVersion() {
    if (modelRuntime) {
      const status = modelRuntime.status();
      return `${status.activeId}:${status.state}:${status.transitioning}:${runtimeTick}`;
    }
    return 'legacy-bundled-default';
  }

  async function combinedStatus() {
    const ai = await studyAi.status();
    if (!modelRuntime) return ai;
    const runtime = modelRuntime.status();
    const activeModel = runtime.activeModel;
    const served = (Array.isArray(ai.models) ? ai.models : []).some(model => model?.name === activeModel);
    const available = Boolean(ai.available && runtime.state === 'ready' && !runtime.transitioning && activeModel && served);
    let message = runtime.message;
    if (runtime.state === 'ready' && ai.available && !served) message = 'The active model alias is not being served. Retry loading it from Library.';
    else if (runtime.state === 'ready' && !ai.available) message = 'The model process started, but its local API is not ready yet. Check again in a moment.';
    else if (available) message = `${activeModel} is ready. Chat and study inference stay on this computer.`;
    return {
      ...ai, available, message, activeModel, activeId: runtime.activeId,
      runtime, library: modelLibrary ? await modelLibrary.list() : [],
      downloads: modelLibrary ? modelLibrary.listDownloads() : [],
      partials: modelLibrary && typeof modelLibrary.listPartials === 'function' ? await modelLibrary.listPartials() : [],
      cloudInference: false,
    };
  }

  async function authorizeAiModel(model) {
    if (modelRuntime) return modelRuntime.assertActive(model);
    // Legacy embedded servers retain their original bundled-default contract. The real app always supplies a manager.
    if (model !== DEFAULT_MODEL.alias) {
      throw new ModelError(400, `TOTN requires the local ${DEFAULT_MODEL.alias} model in this embedded configuration.`, 'MODEL_NOT_ACTIVE');
    }
    // The adapter performs the existing loopback /props verification before every generation.
    return null;
  }

  const server = http.createServer(async (request, response) => {
    request.setTimeout(30000);
    request.once('timeout', () => request.destroy());
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const disconnected = new AbortController();
    response.once('close', () => { if (!response.writableEnded) disconnected.abort(); });
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    const port = server.address()?.port;
    const lanMode = process.env.TOTN_LAN === '1';
    const allowedHosts = lanMode ? null : [`127.0.0.1:${port}`, `localhost:${port}`];
    if (allowedHosts && !allowedHosts.includes(request.headers.host)) return json(response, 403, { error: 'Only local access is allowed.' });
    let url;
    try { url = new URL(request.url, `http://${request.headers.host}`); }
    catch { return json(response, 400, { error: 'Invalid request path.' }); }
    const pathname = url.pathname;
    if (request.method === 'GET' || request.method === 'HEAD') request.setTimeout(0);

    function managementAllowed() {
      if (!modelRuntime || !modelLibrary) {
        json(response, 503, { error: 'Model management is not configured in this embedded server.' });
        return false;
      }
      // A custom header prevents a foreign site from triggering catalog/downloads with a simple request.
      if (request.headers['x-totn-local'] !== '1') {
        json(response, 403, { error: 'Open TOTN locally to manage models.' });
        return false;
      }
      if (request.method === 'POST' && request.headers.origin !== `http://${request.headers.host}`) {
        json(response, 403, { error: 'Open TOTN locally to manage models.' });
        return false;
      }
      return true;
    }

    function jsonBodyAllowed() {
      if (!jsonContentTypeAllowed(request.headers['content-type'])) {
        json(response, 415, { error: 'Use JSON text.' });
        return false;
      }
      return true;
    }

    try {
      if (request.method === 'GET' && pathname === '/v1/models') {
        const active = modelRuntime ? modelRuntime.status().activeModel : null;
        return json(response, 200, { object: 'list', data: active ? [{ id: active, object: 'model', owned_by: 'totn' }] : [] });
      }
      if (request.method === 'GET' && pathname === '/api/models/vision-status') {
        return json(response, 200, visionRuntime ? visionRuntime.status() : { available: false, state: 'stopped', activeModel: '', vision: false });
      }
      if (request.method === 'POST' && pathname === '/api/models/vision-activate') {
        if (!visionRuntime) return json(response, 503, { error: 'Vision runtime is not available.' });
        if (!jsonContentTypeAllowed(request.headers['content-type'])) return json(response, 415, { error: 'Use JSON text.' });
        const body = await readJson(request, 64 * 1024);
        if (typeof body?.id !== 'string' || !body.id.trim()) return json(response, 400, { error: 'Choose a model.' });
        try { const status = await visionRuntime.activate(body.id.trim()); return json(response, 200, status); }
        catch (error) {
          if (errorStatus(error, 400) >= 500) logProblem('Vision model failed to load', error, `Model id: ${body.id.trim()}`);
          return json(response, errorStatus(error, 400), { error: errorMessage(error, 'Could not load the vision model.') });
        }
      }
      if (request.method === 'POST' && pathname === '/v1/chat/completions') {
        if (!jsonContentTypeAllowed(request.headers['content-type'])) return json(response, 415, { error: 'Use JSON text.' });
        const body = await readJson(request, 2 * 1024 * 1024);
        const active = modelRuntime ? modelRuntime.status().activeModel : null;
        if (!active) return json(response, 503, { error: 'No active local model.' });
        if (typeof body?.model === 'string' && body.model !== active) return json(response, 400, { error: 'Use the active local model.' });
        body.model = active;
        try {
          const upstream = await fetch('http://127.0.0.1:4318/v1/chat/completions', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          });
          response.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8' });
          if (upstream.body) {
            const reader = upstream.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              response.write(value);
            }
          }
          response.end();
          return;
        } catch (error) {
          logProblem('The local model server did not answer', error);
          return json(response, 502, { error: 'The local model server is unavailable.' });
        }
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && (pathname === '/' || pathname === '/index.html')) {
        response.writeHead(302, { Location: '/study' });
        return response.end();
      }
      if (request.method === 'GET' && pathname === '/api/health') {
        return json(response, 200, {
          app: 'totn-slides', version: 5, mode: 'ai-study-guide', experience: 'local-study-studio',
          aiRequired: true, studyAi: 'local-llama-cpp', modelManagement: Boolean(modelRuntime), cloudInference: false,
        });
      }
      if (request.method === 'GET' && pathname === '/api/update') {
        return json(response, 200, { available: Boolean(updateInfo), version: updateInfo?.version || null, notes: updateInfo?.notes || null, url: updateInfo?.url || null, currentVersion: APP_VERSION });
      }
      if (request.method === 'POST' && pathname === '/api/error-report') {
        // Privacy-respecting: accept a minimal, opt-in report. No content, no identifiers.
        let payload = {};
        try { payload = await readJson(request); } catch {}
        const minimal = { title: String(payload?.title || 'TOTN Desk error'), name: String(payload?.name || 'Error') };
        const target = process.env.TOTN_ERROR_REPORT_URL;
        if (target) {
          void fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(minimal) }).catch(() => {});
        }
        return json(response, 204, {});
      }
      if (request.method === 'GET' && pathname === '/api/lan-info') {
        const lanMode = process.env.TOTN_LAN === '1';
        const ip = lanMode ? getLanIp() : null;
        return json(response, 200, { lanMode, ip, port: PORT, url: ip ? `http://${ip}:${PORT}/study` : null, enableCommand: 'TOTN_LAN=1 node server.mjs' });
      }
      if (request.method === 'POST' && pathname === '/api/lan-mode') {
        if (request.headers['x-totn-local'] !== '1') return json(response, 403, { error: 'Open TOTN locally to manage settings.' });
        if (request.headers.origin !== `http://${request.headers.host}`) return json(response, 403, { error: 'Open TOTN locally to manage settings.' });
        const body = await readJson(request);
        const enabled = Boolean(body?.enabled);
        const current = process.env.TOTN_LAN === '1';
        if (enabled === current) return json(response, 200, { lanMode: current, restarted: false });
        const path = await import('node:path');
        const serverDir = dirname(fileURLToPath(import.meta.url));
        const spawn = spawnImpl || (await import('node:child_process')).spawn;
        const child = spawn(process.execPath, [path.resolve(serverDir, 'lan-restart.cjs'), '2000', enabled ? '1' : '0'], { detached: true, stdio: 'ignore' });
        const spawned = await new Promise(resolve => {
          child.once('spawn', () => resolve(true));
          child.once('error', () => resolve(false));
        });
        if (!spawned) {
          try { child.kill(); } catch {}
          return json(response, 500, { error: 'Could not start the network sharing process. TOTN is still running.', lanMode: process.env.TOTN_LAN === '1', restarted: false });
        }
        if (typeof child.unref === 'function') child.unref();
        json(response, 200, { lanMode: enabled, restarted: true });
        setTimeout(() => (exitImpl || process.exit)(0), 500);
        return;
      }
      if (request.method === 'GET' && pathname === '/api/runtime/gpu-settings') {
        if (!managementAllowed()) return;
        const saved = await readGpuSettings(gpuSettingsDir);
        return json(response, 200, { settings: saved || { ...DEFAULT_GPU_SETTINGS }, gpuAvailable: gpuBackendAvailable(), platform: process.platform });
      }
      if (request.method === 'POST' && pathname === '/api/runtime/gpu-settings') {
        if (!managementAllowed()) return;
        if (!jsonBodyAllowed()) return;
        const body = await readJson(request);
        let settings;
        try { settings = validateGpuSettings(body); }
        catch (error) { return json(response, 400, { error: errorMessage(error, 'Choose GPU acceleration and GPU layers.') }); }
        try { await writeGpuSettings(gpuSettingsDir, settings); }
        catch { return json(response, 500, { error: 'The GPU settings could not be saved.' }); }
        return json(response, 200, { settings, gpuAvailable: gpuBackendAvailable(), platform: process.platform, restartRequired: true });
      }
      if (request.method === 'POST' && pathname === '/api/runtime/restart') {
        if (!managementAllowed()) return;
        const serverDir = dirname(fileURLToPath(import.meta.url));
        const spawn = spawnImpl || (await import('node:child_process')).spawn;
        const child = spawn(process.execPath, [resolve(serverDir, 'lan-restart.cjs'), '2000', process.env.TOTN_LAN === '1' ? '1' : '0'], { detached: true, stdio: 'ignore' });
        const spawned = await new Promise(done => {
          child.once('spawn', () => done(true));
          child.once('error', () => done(false));
        });
        if (!spawned) {
          try { child.kill(); } catch {}
          return json(response, 500, { error: 'Could not restart TOTN. Close and open TOTN to apply the settings.', restarted: false });
        }
        if (typeof child.unref === 'function') child.unref();
        json(response, 200, { restarted: true });
        setTimeout(() => (exitImpl || process.exit)(0), 500);
        return;
      }
      if (request.method === 'GET' && (pathname === '/api/study/ai/status' || pathname === '/api/models/status')) {
        if (pathname === '/api/models/status' && !managementAllowed()) return;
        return json(response, 200, await combinedStatus());
      }

      if (pathname.startsWith('/api/models/')) {
        if (!managementAllowed()) return;
        if (request.method === 'GET' && pathname === '/api/models/hub') {
          const controller = new AbortController();
          const cancel = () => { if (!response.writableEnded) controller.abort(); };
          response.once('close', cancel);
          try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]);
            const query = url.searchParams.get('query') || '';
            return json(response, 200, await modelLibrary.searchHubResult(query, { signal }));
          } catch (error) {
            if (!response.destroyed) return json(response, errorStatus(error, 503), { error: errorMessage(error, 'The model catalog could not be loaded.') });
          } finally { response.off('close', cancel); }
          return;
        }
        if (request.method === 'GET' && pathname === '/api/models/hub/files') {
          const controller = new AbortController();
          const cancel = () => { if (!response.writableEnded) controller.abort(); };
          response.once('close', cancel);
          try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]);
            const repo = url.searchParams.get('repo') || '';
            const revision = url.searchParams.get('revision') || 'main';
            return json(response, 200, await modelLibrary.hubFilesResult(repo, revision, { signal }));
          } catch (error) {
            if (!response.destroyed) return json(response, errorStatus(error, 503), { error: errorMessage(error, 'The repository files could not be loaded.') });
          } finally { response.off('close', cancel); }
          return;
        }
        if (request.method === 'GET' && pathname === '/api/models/downloads') return json(response, 200, { downloads: modelLibrary.listDownloads() });
        const downloadMatch = pathname.match(/^\/api\/models\/downloads\/([a-z0-9-]+)$/i);
        if (request.method === 'GET' && downloadMatch) return json(response, 200, { download: modelLibrary.getDownload(downloadMatch[1]) });
        if (request.method === 'POST' && pathname === '/api/models/downloads') {
          if (!jsonBodyAllowed()) return;
          const body = await readJson(request);
          return json(response, 202, { download: modelLibrary.startDownload(body) });
        }
        if (request.method === 'POST' && pathname === '/api/models/downloads/cancel') {
          if (!jsonBodyAllowed()) return;
          const body = await readJson(request);
          return json(response, 200, { download: modelLibrary.cancelDownload(body?.id) });
        }
        if (request.method === 'POST' && pathname === '/api/models/active') {
          if (!jsonBodyAllowed()) return;
          const body = await readJson(request);
          if (aiActive || pdfActive || modelTransition || modelRuntime.transitioning) return json(response, 409, { error: 'Wait for AI, PDF export, and model changes to finish before switching models.' });
          modelTransition = true;
          const beforeActivation = transitionVersion();
          let activationCompleted = false;
          try {
            await modelRuntime.activate(body?.id);
            activationCompleted = true;
            runtimeTick++;
            return json(response, 200, await combinedStatus());
          } catch (error) {
            // Unknown ids and preflight failures leave the current runtime and its receipts untouched. A
            // transition that actually changed runtime state still invalidates older generation receipts.
            if (!activationCompleted && transitionVersion() !== beforeActivation) runtimeTick++;
            if (errorStatus(error, 503) >= 500) logProblem('Model failed to load', error, `Model id: ${String(body?.id ?? '')}`);
            return json(response, errorStatus(error, 503), { error: errorMessage(error, 'The local model could not be loaded.'), status: await combinedStatus() });
          } finally { modelTransition = false; }
        }
        if (request.method === 'POST' && pathname === '/api/models/remove') {
          if (!jsonBodyAllowed()) return;
          const body = await readJson(request);
          if (body?.confirm !== true) return json(response, 400, { error: 'Confirm removal of this non-default local model.' });
          if (aiActive || pdfActive || modelTransition || modelRuntime.transitioning) return json(response, 409, { error: 'Wait for AI, PDF export, and model changes to finish before removing a model.' });
          modelTransition = true;
          try {
            const result = await modelLibrary.remove(body?.id, { activeId: modelRuntime.activeId });
            return json(response, 200, { ...result, status: await combinedStatus() });
          } catch (error) {
            return json(response, errorStatus(error, 409), { error: errorMessage(error, 'The model could not be removed.') });
          } finally { modelTransition = false; }
        }
        if (request.method === 'POST' && pathname === '/api/models/import') {
          if (!/^application\/octet-stream(?:\s*;|$)/i.test(request.headers['content-type'] || '')) return json(response, 415, { error: 'Upload the GGUF as application/octet-stream.' });
          const length = request.headers['content-length'];
          if (!length || !/^\d+$/.test(length)) return json(response, 411, { error: 'A valid Content-Length is required for local GGUF import.' });
          const expectedSize = Number(length);
          if (!Number.isSafeInteger(expectedSize) || expectedSize < 8 || expectedSize > MAX_MODEL_BYTES) return json(response, 413, { error: 'The GGUF file is empty or too large.' });
          request.setTimeout(0);
          const controller = new AbortController();
          const cancel = () => { if (!response.writableEnded) controller.abort(); };
          response.once('close', cancel);
          try {
            const result = await modelLibrary.importStream({
              name: url.searchParams.get('name') || '', expectedSize, chunks: request, signal: controller.signal,
            });
            if (!response.destroyed) return json(response, result.duplicate ? 200 : 201, { model: result });
          } catch (error) {
            if (!response.destroyed) return json(response, errorStatus(error, 400), { error: errorMessage(error, 'The local GGUF import could not be completed.') });
          } finally { response.off('close', cancel); }
          return;
        }
        return json(response, 404, { error: 'Not found.' });
      }

      if (request.method === 'POST' && pathname === '/api/study/attach') {
        if (request.headers.origin !== `http://${request.headers.host}`) return json(response, 403, { error: 'Open TOTN locally to attach files.' });
        if (!jsonContentTypeAllowed(request.headers['content-type'])) return json(response, 415, { error: 'Use JSON text.' });
        const body = await readJson(request, 8 * 1024 * 1024);
        if (typeof body?.filename !== 'string' || !body.filename.trim() || typeof body?.data !== 'string') {
          return json(response, 400, { error: 'Provide a file name and base64 data.' });
        }
        const buffer = decodeBase64(body.data);
        if (!buffer || !buffer.length) return json(response, 400, { error: 'The attached file is empty or invalid.' });
        if (buffer.length > 25 * 1024 * 1024) return json(response, 413, { error: 'The attached file is too large.' });
        try {
          const text = await extractDocumentText(body.filename, buffer);
          const id = storeAttachment(text);
          return json(response, 200, { id, name: body.filename, chars: text.length });
        } catch (error) {
          return json(response, 400, { error: error.message || 'The file could not be read.' });
        }
      }

      if (request.method === 'POST' && pathname === '/api/study/ai/cancel') {
        if (activeAiController && !activeAiController.signal.aborted) activeAiController.abort();
        return json(response, 204, {});
      }

      if (request.method === 'POST' && AI_ACTIONS[pathname]) {
        const action = AI_ACTIONS[pathname];
        if (request.headers.origin !== `http://${request.headers.host}`) return json(response, 403, { error: 'Open TOTN locally to use AI.' });
        if (!jsonContentTypeAllowed(request.headers['content-type'])) return json(response, 415, { error: 'Use JSON text.' });
        // Validate the public request boundary before any status probe or local-model traffic.
        const body = await readJson(request, (action === 'imageTool' || action === 'imageStream') ? 15 * 1024 * 1024 : 128 * 1024);
        if (typeof body?.model !== 'string' || !body.model.trim()) return json(response, 400, { error: 'Choose a local GGUF model.' });
        if (modelTransition || pdfActive) return json(response, 409, { error: 'Wait for the local model change or PDF export to finish before starting AI.' });
        const textHasVision = Boolean(modelRuntime && modelRuntime.status().vision);
        const visionHasVision = Boolean(visionRuntime && visionRuntime.status().vision);
        let activeStudyAi = studyAi;
        let activeAiRuntime = modelRuntime;
        if ((action === 'imageTool' || action === 'imageStream') && !textHasVision && visionHasVision && visionRuntime && visionStudyAi) {
          activeStudyAi = visionStudyAi;
          activeAiRuntime = visionRuntime;
          body.model = visionRuntime.status().activeModel;
        }
        try {
          if (activeAiRuntime === visionRuntime && visionRuntime) await visionRuntime.assertActive(body.model);
          else await authorizeAiModel(body.model);
        }
        catch (error) { return json(response, errorStatus(error, 400), { error: errorMessage(error, 'Choose an active local GGUF model.') }); }
        if ((action === 'imageTool' || action === 'imageStream') && !textHasVision && !visionHasVision) {
          return json(response, 409, { error: 'The active model cannot read images. Open Library and load a vision or OCR model with its projector (mmproj) file.' });
        }
        if (!BODY_VALIDATORS[action](body)) return json(response, 400, { error: action === 'imageTool' ? 'Choose a PNG, JPEG, or WebP image up to 10 MB and one image option.' : 'Check the study or chat request and try again.' });
        // Check and increment synchronously after authorization so a switch cannot slip between the check and AI start.
        if (modelTransition || aiActive || pdfActive) return json(response, 429, { error: 'Another local AI, PDF, or model operation is in progress. Please wait and try again.' });
        aiActive++;
        const provenanceVersion = transitionVersion();
        const provenanceModel = body.model;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        activeAiController = controller;
        disconnected.signal.addEventListener('abort', cancel, { once: true });
        const streaming = action === 'generalChatStream' || action === 'imageStream';
        try {
          if (disconnected.signal.aborted) return;
          if (streaming) {
            if (typeof activeStudyAi[action] !== 'function') throw new ModelError(503, 'Streaming is not available in this configuration.');
            response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
            const send = (event) => { if (!response.destroyed && !response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`); };
            try {
              const result = await activeStudyAi[action](body, {
                signal: AbortSignal.any([controller.signal, disconnected.signal]),
                onDelta: text => send({ text }),
                settings: readGenerationSettings(request),
                attachment: readAttachment(String(request.headers['x-totn-attachment'] || '')),
              });
              if (modelRuntime && transitionVersion() !== provenanceVersion) {
                throw new ModelError(409, 'The model changed during generation. Please try again with the active model.', 'MODEL_CHANGED');
              }
              if (!record(result) || result.model !== provenanceModel) {
                throw new ModelError(502, 'The local runtime returned a different or missing model identity. No answer was accepted.', 'MODEL_IDENTITY_MISMATCH');
              }
              send({ done: true, result });
            } catch (cause) {
              if (errorStatus(cause, 503) >= 500) logProblem('Local AI stream failed', cause, `Action: ${action}, model: ${body?.model ?? ''}`);
              if (!disconnected.signal.aborted) send({ error: errorMessage(cause, 'Local AI could not finish. Check the connection and try again.') });
            } finally {
              if (!response.writableEnded) response.end();
            }
            return;
          }
          let result = await activeStudyAi[action](body, { signal: AbortSignal.any([controller.signal, disconnected.signal]), settings: readGenerationSettings(request), attachment: readAttachment(String(request.headers['x-totn-attachment'] || '')) });
          if (modelRuntime) {
            // All requests are serialized by aiActive; the version cannot change during this local operation.
            if (transitionVersion() !== provenanceVersion) throw new ModelError(409, 'The model changed during generation. Please try again with the active model.', 'MODEL_CHANGED');
          }
          if (!record(result) || result.model !== provenanceModel) {
            throw new ModelError(502, 'The local runtime returned a different or missing model identity. No answer was accepted.', 'MODEL_IDENTITY_MISMATCH');
          }
          if (modelRuntime && action === 'explain' && typeof result.explanation === 'string') {
            // A random receipt survives the browser JSON round trip; object identity cannot.
            const generationId = receiptStore.issue(provenanceModel, provenanceVersion);
            result = { ...result, generationId };
          }
          if (modelRuntime && action === 'explainBatch' && Array.isArray(result.explanations)) {
            // Each slide in the batch gets its own receipt, checked per section on PDF export.
            result = {
              ...result,
              explanations: result.explanations.map(item => ({ ...item, generationId: receiptStore.issue(provenanceModel, provenanceVersion) })),
            };
          }
          if (!response.destroyed) return json(response, 200, result);
        } catch (cause) {
          if (errorStatus(cause, 503) >= 500) logProblem('Local AI request failed', cause, `Action: ${action}, model: ${body?.model ?? ''}`);
          if (!response.destroyed) return json(response, errorStatus(cause, 503), { error: errorMessage(cause, 'Local AI could not finish. Check the connection and try again.') });
        } finally {
          aiActive--;
          activeAiController = null;
          disconnected.signal.removeEventListener('abort', cancel);
        }
        return;
      }
      if (request.method === 'GET' && pathname === '/api/study/sample') {
        const sample = createPptx(generateDeck(EXAMPLES.biology));
        response.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Content-Length': sample.length });
        return response.end(sample);
      }
      if (request.method === 'POST' && pathname === '/api/study/pdf') {
        if (request.headers.origin !== `http://${request.headers.host}`) return json(response, 403, { error: 'Open TOTN locally to create a study PDF.' });
        if (!jsonContentTypeAllowed(request.headers['content-type'])) return json(response, 415, { error: 'Use JSON study-guide data.' });
        const body = await readJson(request, 2 * MAX_BODY);
        let guide;
        try { guide = validateStudyGuide(body); }
        catch (error) { return json(response, 400, { error: error.message }); }
        const missingAi = guide.sections.filter(section => !section.explanation.trim() || !section.explanationAi?.model);
        if (missingAi.length) {
          return json(response, 409, { error: `Local AI explanations are required for every slide before PDF export. Missing: ${missingAi.map(section => section.slideNumber).join(', ')}.` });
        }
        if (modelTransition || aiActive || pdfActive) return json(response, 429, { error: 'Wait for the current local AI or model operation to finish before exporting.' });
        pdfActive = true;
        try {
        if (modelRuntime) {
          const currentVersion = transitionVersion();
          const staleProvenance = guide.sections.some(section => !receiptStore.matches(
            section.explanationAi.generationId, section.explanationAi.model, currentVersion,
          ));
          if (staleProvenance) return json(response, 409, { error: 'An explanation receipt is missing, expired, forged, or stale after a restart, receipt eviction, or model change. Generate fresh explanations with the active model before PDF export.' });
          // Freshness is captured when each AI explanation is generated and checked atomically at PDF receipt.
          try { modelRuntime.assertActive(guide.sections[0].explanationAi.model); }
          catch (error) {
            return json(response, errorStatus(error, 409), { error: errorMessage(error, 'Generate fresh explanations with the active local model before PDF export.') });
          }
          const staleModel = guide.sections.some(section => section.explanationAi.model !== guide.sections[0].explanationAi.model);
          if (staleModel) return json(response, 409, { error: 'Every explanation in one PDF must come from the same active local GGUF model. Generate fresh explanations and try again.' });
        } else {
          const aiStatus = await combinedStatus();
          const currentModel = DEFAULT_MODEL.alias;
          const availableModels = new Set((Array.isArray(aiStatus?.models) ? aiStatus.models : []).map(model => model?.name).filter(Boolean));
          if (!aiStatus?.available || !availableModels.has(currentModel)) {
            return json(response, 503, { error: `The bundled local ${DEFAULT_MODEL.alias} model is required for PDF export. Load it and try again.` });
          }
          const staleModel = guide.sections.some(section => section.explanationAi.model !== currentModel);
          if (staleModel) {
            return json(response, 409, { error: `Every explanation must come from the currently connected local model (${currentModel}). Generate fresh explanations before exporting.` });
          }
        }
        const render = renderPdf || (await import('./study-pdf.mjs')).renderStudyPdf;
        let pdf;
        try { pdf = await render(guide); }
        catch (error) { return json(response, 503, { error: error.message || 'The study PDF could not be created. Please try again.' }); }
        const filename = guide.title.replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 80) || 'Study guide';
        response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename} - study guide.pdf"`, 'Content-Length': pdf.length });
        return response.end(pdf);
        } finally { pdfActive = false; }
      }
      // Image tool: stable-diffusion.cpp (sd-cli.exe) is bundled in image-tool/. The full installer also bundles the model GGUF.
      const SD_MODEL_URL = 'https://huggingface.co/second-state/stable-diffusion-v1-5-GGUF';
      if (pathname === '/api/image-tool/status' && request.method === 'GET') {
        if (request.headers['x-totn-local'] !== '1') return json(response, 403, { error: 'Open TOTN locally to use this.' });
        const tool = Boolean(findImageToolDir());
        const model = findImageModel();
        const download = modelLibrary
          ? modelLibrary.listDownloads().find(job => job.repo === STABLE_DIFFUSION_MODEL.repo && job.path === STABLE_DIFFUSION_MODEL.path) || null
          : null;
        return json(response, 200, {
          available: Boolean(tool && model), tool, model: model ? model.name : null, busy: imageToolBusy, modelUrl: SD_MODEL_URL,
          needsModel: Boolean(tool && !model), modelSize: STABLE_DIFFUSION_MODEL.size, modelSha256: STABLE_DIFFUSION_MODEL.sha256, download,
        });
      }
      if (pathname === '/api/image-tool/download-model' && request.method === 'POST') {
        if (request.headers['x-totn-local'] !== '1' || request.headers.origin !== `http://${request.headers.host}`) return json(response, 403, { error: 'Open TOTN locally to use this.' });
        if (!modelLibrary) return json(response, 503, { error: 'Model downloads are not configured in this embedded server.' });
        try { return json(response, 202, { download: modelLibrary.startImageModelDownload() }); }
        catch (error) { return json(response, errorStatus(error, 503), { error: errorMessage(error, 'The image model download could not start.') }); }
      }
      if (pathname === '/api/image-tool/generate' && request.method === 'POST') {
        if (request.headers['x-totn-local'] !== '1' || request.headers.origin !== `http://${request.headers.host}`) return json(response, 403, { error: 'Open TOTN locally to use this.' });
        if (!jsonBodyAllowed()) return response;
        const body = await readJson(request, 16 * 1024);
        const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().replace(/[\t\r\n]+/g, ' ') : '';
        if (!readable(prompt) || prompt.length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(prompt)) return json(response, 400, { error: 'Write a short prompt first (up to 500 characters).' });
        const negative = typeof body?.negative === 'string' ? body.negative.trim().replace(/[\t\r\n]+/g, ' ').slice(0, 300) : '';
        const size = Number.isInteger(body?.size) && [256, 384, 512, 640, 768].includes(body.size) ? body.size : 512;
        const steps = Number.isInteger(body?.steps) ? body.steps : 8;
        if (steps < 1 || steps > 30) return json(response, 400, { error: 'Steps must be between 1 and 30.' });
        const seed = Number.isInteger(body?.seed) && body.seed >= 0 && body.seed <= 2147483647 ? body.seed : -1;
        const toolDir = findImageToolDir();
        if (!toolDir) return json(response, 503, { error: 'The image tool is missing from the image-tool folder. Reinstall TOTN Desk to restore the image tool.' });
        const model = findImageModel();
        if (!model) return json(response, 503, { error: 'Add a Stable Diffusion 1.5 GGUF model file, then try again.', needsModel: true, modelUrl: SD_MODEL_URL });
        if (imageToolBusy) return json(response, 409, { error: 'An image is already being made. Wait for it to finish.' });
        imageToolBusy = true;
        try {
          mkdirSync(IMAGE_OUTPUT_DIR, { recursive: true });
          const file = `totn-image-${Date.now()}-${randomUUID().slice(0, 8)}.png`;
          const output = join(IMAGE_OUTPUT_DIR, file);
          const args = ['-m', model.path, '-p', prompt, '-n', negative, '-o', output, '--steps', String(steps), '-W', String(size), '-H', String(size), '-s', String(seed), '--vae-tiling', '--max-ram', '8', '--mmap'];
          const started = Date.now();
          const runner = spawnImpl || spawn;
          const outcome = await new Promise(resolvePromise => {
            let tail = '';
            let child;
            try { child = runner(join(toolDir, imageToolBinary), args, { cwd: toolDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
            catch (error) { resolvePromise({ error: `The image tool could not start: ${error.message}` }); return; }
            const collect = chunk => { tail = (tail + String(chunk)).slice(-1500); };
            child.stdout?.on?.('data', collect);
            child.stderr?.on?.('data', collect);
            const timer = setTimeout(() => { try { child.kill?.(); } catch { /* Already gone. */ } resolvePromise({ error: 'The image took too long and was stopped. Try fewer steps or a smaller size.' }); }, 10 * 60 * 1000);
            child.once?.('error', error => { clearTimeout(timer); resolvePromise({ error: `The image tool could not start: ${error.message}` }); });
            child.once?.('close', code => {
              clearTimeout(timer);
              if (code === 0) resolvePromise({ code });
              else resolvePromise({ error: 'The image tool could not make this image. Close other apps to free memory, then try again with fewer steps or a smaller size.', tail });
            });
          });
          if (outcome.error) {
            logProblem('Image generation failed', new Error(outcome.error), outcome.tail || '');
            return json(response, 500, { error: outcome.error });
          }
          if (!existsSync(output) || statSync(output).size < 100) return json(response, 500, { error: 'The image tool finished without a picture. Try again.' });
          return json(response, 200, { image: `/api/image-tool/output/${file}`, file, seconds: Math.round((Date.now() - started) / 100) / 10, model: model.name });
        } catch (error) {
          logProblem('Image generation failed', error);
          return json(response, 500, { error: 'The image could not be made. Try again.' });
        } finally { imageToolBusy = false; }
      }
      if (request.method === 'GET' && /^\/api\/image-tool\/output\/[a-z0-9-]+\.png$/.test(pathname)) {
        const file = pathname.split('/').pop();
        const target = join(IMAGE_OUTPUT_DIR, file);
        if (!existsSync(target)) return json(response, 404, { error: 'Not found.' });
        const content = await readFile(target);
        response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': content.length, 'Cache-Control': 'no-store' });
        return response.end(content);
      }
      const asset = files.get(pathname);
      if ((request.method === 'GET' || request.method === 'HEAD') && asset) {
        const content = await readFile(new URL(asset[0], import.meta.url));
        response.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': content.length });
        return response.end(request.method === 'HEAD' ? undefined : content);
      }
      return json(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (errorStatus(error) >= 500) logProblem('Server request failed', error, `${request.method} ${pathname}`);
      if (!response.headersSent) json(response, errorStatus(error), { error: errorMessage(error, 'The local request could not finish. Please try again.') });
      else response.end();
    }
  });
  // Import streams can be many GB. JSON/body routes use the per-request inactivity timeout above instead.
  server.requestTimeout = 0;
  server.headersTimeout = 60000;
  return server;
}

// Browsers that can open TOTN in its own app window without tabs or an address bar. Chrome is
// tried first, then Edge. Each browser keeps its own profile folder so window size, zoom, and
// app storage stay with TOTN only and never mix with the user's normal browser profile.
const APP_WINDOW_BROWSERS = [
  { executable: 'chrome.exe', folder: ['Google', 'Chrome', 'Application'], profile: '.chrome-app-profile' },
  { executable: 'msedge.exe', folder: ['Microsoft', 'Edge', 'Application'], profile: '.edge-app-profile' },
];
const DARWIN_APP_BROWSERS = [
  { executable: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', profile: '.chrome-app-profile' },
  { executable: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', profile: '.edge-app-profile' },
  { executable: '/Applications/Chromium.app/Contents/MacOS/Chromium', profile: '.chrome-app-profile' },
];
const LINUX_APP_BROWSERS = [
  { executable: '/usr/bin/google-chrome', profile: '.chrome-app-profile' },
  { executable: '/usr/bin/google-chrome-stable', profile: '.chrome-app-profile' },
  { executable: '/usr/bin/chromium', profile: '.chrome-app-profile' },
  { executable: '/usr/bin/chromium-browser', profile: '.chrome-app-profile' },
  { executable: '/usr/bin/microsoft-edge', profile: '.edge-app-profile' },
  { executable: '/usr/bin/microsoft-edge-stable', profile: '.edge-app-profile' },
];

export function findAppBrowsers({ platform = process.platform, env = process.env } = {}) {
  const custom = env.TOTN_APP_BROWSER;
  if (custom && existsSync(custom)) return [{ executable: custom, profile: '.custom-app-profile' }];
  if (platform === 'win32') {
    const roots = [
      env['ProgramFiles(x86)'],
      env.ProgramFiles,
      env.ProgramW6432,
      env.LOCALAPPDATA,
      'C:\\Program Files (x86)',
      'C:\\Program Files',
    ].filter(Boolean);
    const found = [];
    for (const browser of APP_WINDOW_BROWSERS) {
      for (const root of roots) {
        const executable = join(root, ...browser.folder, browser.executable);
        if (existsSync(executable)) { found.push({ executable, profile: browser.profile }); break; }
      }
    }
    return found;
  }
  const list = platform === 'darwin' ? DARWIN_APP_BROWSERS : platform === 'linux' ? LINUX_APP_BROWSERS : [];
  return list.filter(browser => existsSync(browser.executable)).map(browser => ({ ...browser }));
}

// Chromium derives an installed web app's 32-character id from the manifest id URL:
// SHA-256 twice, then the first 16 bytes mapped to the letters a to p.
export function chromiumWebAppId(manifestId) {
  const id = new URL(manifestId);
  id.hash = '';
  const inner = createHash('sha256').update(id.href, 'utf8').digest();
  const outer = createHash('sha256').update(inner).digest();
  return [...outer.subarray(0, 16).toString('hex')]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
}

// Open TOTN in its own app window. A browser that cannot start is skipped for the next one.
// Once TOTN is installed as a web app in that browser profile, the window opens with the web app's
// own identity (--app-id), so Windows pins it with the TOTN icon instead of the browser icon.
// The default browser tab is used only when no app-window browser can start.
export function openBrowser({ spawnImpl = spawn, port = PORT, appRoot = dirname(fileURLToPath(import.meta.url)), platform = process.platform, browsers = findAppBrowsers({ platform }) } = {}) {
  const url = `http://127.0.0.1:${port}/study`;
  const appId = chromiumWebAppId(url);
  const openDefault = () => {
    // The launcher always prints the manual URL as a fallback.
    const [command, args] = platform === 'darwin' ? ['open', [url]]
      : platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'start', '', url]]
        : ['xdg-open', [url]];
    const child = spawnImpl(command, args, { windowsHide: platform === 'win32', stdio: 'ignore' });
    if (child && typeof child.on === 'function') child.on('error', () => {});
    return child;
  };
  const tryOpen = (index) => {
    const browser = browsers[index];
    if (!browser) return openDefault();
    const userDataDir = join(appRoot, browser.profile);
    const installed = existsSync(join(userDataDir, 'Default', 'Web Applications', `_crx_${appId}`));
    const args = installed
      ? [`--app-id=${appId}`, `--user-data-dir=${userDataDir}`, '--profile-directory=Default', '--no-first-run', '--no-default-browser-check']
      : [`--app=${url}`, `--user-data-dir=${userDataDir}`, '--no-first-run', '--no-default-browser-check'];
    let child;
    try {
      child = spawnImpl(browser.executable, args, { windowsHide: false, stdio: 'ignore', detached: true });
    } catch {
      return tryOpen(index + 1);
    }
    if (child && typeof child.once === 'function') child.once('error', () => { tryOpen(index + 1); });
    if (child && typeof child.unref === 'function') child.unref();
    return child;
  };
  return tryOpen(0);
}

export async function main() {
  const appRoot = dirname(fileURLToPath(import.meta.url));
  const errorLog = createErrorLog({ filePath: join(appRoot, ERROR_LOG_NAME) });
  const logFailure = (title, error) => { void errorLog.write(title, error); };
  process.on('uncaughtException', error => {
    console.error(`TOTN stopped after an unexpected error: ${error.message}`);
    console.error(`Details are in ${errorLog.filePath}`);
    void errorLog.write('TOTN stopped after an unexpected error', error).finally(() => process.exit(1));
  });
  process.on('unhandledRejection', reason => {
    console.error(`TOTN had an unexpected failed task: ${reason?.message ?? reason}`);
    logFailure('TOTN had an unexpected failed task', reason);
  });
  let savedGpuSettings = null;
  try { savedGpuSettings = await readGpuSettings(resolve(appRoot, 'models')); }
  catch (error) { console.error(`TOTN could not read GPU settings: ${error.message}`); }
  const runtimeEnv = applyGpuSettingsToEnv(savedGpuSettings, process.env);
  let library;
  let runtime;
  let visionLibrary = null;
  let visionRuntime = null;
  try {
    ({ library, runtime } = await createDefaultModelRuntime({ appRoot, env: runtimeEnv }));
  } catch (error) {
    console.error(`TOTN could not open its local model library: ${error.message}`);
    logFailure('TOTN could not open its local model library', error);
    console.error(`Details are in ${errorLog.filePath}`);
    process.exitCode = 1;
    return;
  }
  try {
    const visionResult = await createDefaultModelRuntime({ appRoot, env: runtimeEnv, port: 4319, statePath: resolve(appRoot, 'models', 'vision-runtime.json') });
    visionLibrary = visionResult.library;
    visionRuntime = visionResult.runtime;
  } catch (error) {
    console.error(`TOTN could not open its vision model runtime: ${error.message}`);
    logFailure('TOTN could not open its vision model runtime', error);
  }
  const visionStudyAi = visionRuntime ? createStudyAi({ fetchImpl: (url, options) => {
    const target = url.replace('http://127.0.0.1:4318', 'http://127.0.0.1:4319');
    return fetch(target, options);
  } }) : null;
  const server = createAppServer({ studyAi: createStudyAi(), visionStudyAi, modelRuntime: runtime, visionRuntime, modelLibrary: library, errorLog });
  let shutdownPromise = null;
  const shutdownRuntime = () => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        try { await runtime.shutdown(); } catch (error) { console.error(`TOTN could not stop its local model cleanly: ${error.message}`); logFailure('TOTN could not stop its local model cleanly', error); process.exitCode = 1; }
        if (visionRuntime) { try { await visionRuntime.shutdown(); } catch (error) { console.error(`TOTN could not stop its vision model cleanly: ${error.message}`); logFailure('TOTN could not stop its vision model cleanly', error); process.exitCode = 1; } }
      })();
    }
    return shutdownPromise;
  };
  server.on('close', () => { void shutdownRuntime(); });
  server.on('error', error => {
    void (async () => {
      if (error.code === 'EADDRINUSE') {
        try {
          const response = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(2000) });
          const health = await response.json();
          const currentStudio = response.ok && health.app === 'totn-slides' && health.experience === 'local-study-studio'
            && health.modelManagement === true && health.cloudInference === false && Number.isInteger(health.version) && health.version >= 5;
          if (currentStudio) {
            console.log(`TOTN Desk is already running at http://127.0.0.1:${PORT}`);
            if (process.argv.includes('--open')) openBrowser();
            await shutdownRuntime();
            return;
          }
        } catch {}
        console.error(`Port ${PORT} is in use by another application or an older TOTN. Close it and try again.`);
        logFailure(`TOTN could not start: port ${PORT} is in use`, error);
      } else { console.error(`TOTN could not start: ${error.message}`); logFailure('TOTN could not start', error); }
      process.exitCode = 1;
    })().catch(cause => { console.error(`TOTN startup cleanup failed: ${cause.message}`); logFailure('TOTN startup cleanup failed', cause); process.exitCode = 1; });
  });
  server.listen(PORT, process.env.TOTN_LAN === '1' ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`TOTN Desk is ready at http://127.0.0.1:${PORT}/study`);
    if (process.env.TOTN_LAN === '1') console.log('LAN mode: reachable from other devices on this network.');
    console.log('Local inference only. Internet is used only for explicit model catalog browsing and GGUF downloads.');
    console.log(`Loading ${runtime.activeAlias || 'the saved local model'}; open Library to choose another GGUF.`);
    void runtime.activate(runtime.activeId).catch(error => {
      console.error(`Local model loading: ${error.message}`);
      logFailure('Local model failed to load', error);
    });
    if (process.env.TOTN_UPDATE_URL) {
      void checkForUpdate({ manifestUrl: process.env.TOTN_UPDATE_URL, currentVersion: APP_VERSION }).then(result => { if (result) updateInfo = result; });
    }
    if (process.argv.includes('--open')) openBrowser();
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.closeAllConnections();
      server.close(() => {
        void shutdownRuntime().finally(() => { if (!process.exitCode) process.exitCode = 0; });
      });
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
