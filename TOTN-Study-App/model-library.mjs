import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const MAX_JSON_BYTES = 8 * MiB;
const MAX_REPOSITORIES = 8;
const MAX_FILES = 200;
const DEFAULT_MAX_MODEL_BYTES = 64 * GiB;
const CATALOG_CACHE_FORMAT = 'totn-catalog-cache';
const CATALOG_CACHE_VERSION = 1;
const CATALOG_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const DEFAULT_MODEL = Object.freeze({
  id: 'bundled-qwen3-4b-instruct-2507',
  alias: 'Qwen3-4B-Instruct-2507',
  name: 'Qwen3 4B Instruct · TOTN default',
  relativePath: 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  size: 2497280736,
  sha256: '2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e',
  source: 'bundled',
  default: true,
  origin: null,
  addedAt: '2026-12-18T00:00:00.000Z',
});

export const CURATED_REPOSITORIES = Object.freeze([
  { repo: 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF', name: 'Qwen3 4B Instruct GGUF', description: 'The TOTN default model family, with several quantization choices.', tags: ['qwen', 'gguf', '4B'] },
  { repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF', name: 'Qwen2.5 1.5B Instruct GGUF', description: 'A smaller instruction-tuned option for local study and chat.', tags: ['qwen', 'gguf', '1.5B'] },
  { repo: 'ggml-org/gemma-3-1b-it-GGUF', name: 'Gemma 3 1B IT GGUF', description: 'A compact instruction-tuned model for lighter local workloads.', tags: ['gemma', 'gguf', '1B'] },
  { repo: 'Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF', name: 'Qwen2.5 Coder 1.5B GGUF', description: 'A smaller local option for programming practice and explanations.', tags: ['qwen', 'code', 'gguf', '1.5B'] },
]);

export class ModelError extends Error {
  constructor(status, message, code = 'MODEL_ERROR') {
    super(message);
    this.name = 'ModelError';
    this.status = status;
    this.code = code;
  }
}

const fail = (status, message, code) => { throw new ModelError(status, message, code); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeInteger = (value, maximum = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value > 0 && value <= maximum;
const safeCount = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const safeTags = value => Array.isArray(value) ? value.filter(tag => typeof tag === 'string').slice(0, 8).map(tag => tag.slice(0, 80)) : [];
const fileIdentity = info => `${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino ?? ''}`;

export function safeModelAlias(value) {
  return typeof value === 'string' && value.length <= 200
    && /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*(?::[a-z0-9][a-z0-9._-]*)?$/i.test(value)
    && !/(?:^|[/:._-])cloud(?:$|[/:._-])/i.test(value);
}

export function safeRepository(value) {
  if (typeof value !== 'string' || value.length > 240) return false;
  const parts = value.split('/');
  return parts.length === 2 && parts.every(part => /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(part) && !part.includes('..'));
}

export function safeRevision(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(value) && !value.includes('..');
}

export function safeRemotePath(value) {
  if (typeof value !== 'string' || !value || value.length > 500 || value.includes('\\') || value.includes('\0')) return false;
  const parts = value.split('/');
  return !value.startsWith('/') && parts.every(part => part && part !== '.' && part !== '..') && /\.gguf$/i.test(value);
}

function safeRelativePath(value) {
  return safeRemotePath(value) && !isAbsolute(value);
}

function confinedPath(root, relativePath) {
  if (!safeRelativePath(relativePath)) fail(400, 'The model path is not valid.', 'UNSAFE_PATH');
  const rootPath = resolve(root);
  const candidate = resolve(rootPath, relativePath);
  const rel = relative(rootPath, candidate);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail(400, 'The model path escapes the model folder.', 'UNSAFE_PATH');
  return candidate;
}

function safeFileName(value) {
  if (typeof value !== 'string' || !value || value.length > 180 || /[\\/\0-\x1f]/.test(value) || !/\.gguf$/i.test(value)) {
    fail(400, 'Choose a valid .gguf filename.', 'INVALID_FILENAME');
  }
  const cleaned = value.replace(/\.gguf$/i, '').replace(/[^a-z0-9._-]+/gi, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 150);
  return `${cleaned || 'local-model'}.gguf`;
}

function aliasStem(fileName) {
  const stem = fileName.replace(/\.gguf$/i, '').replace(/[^a-z0-9._-]+/gi, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 170);
  return /^[a-z0-9]/i.test(stem) ? stem : `model-${stem}`;
}

// Exact download hosts reviewed against https://huggingface.co/.well-known/meta.json and the official
// Xet migration guide on 2026-12-18. Endpoint metadata can change: fail closed rather than trusting every
// subdomain indefinitely. No credentials are sent to these hosts, and every byte still faces size/GGUF/SHA checks.
const HUB_API_HOSTS = new Set(['huggingface.co']);
const APPROVED_DOWNLOAD_HOSTS = new Set([
  'huggingface.co', 'hf.co', 'cas-bridge.xethub.hf.co',
  'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co',
  'transfer.xethub.hf.co', 'transfer.xethub-eu.hf.co',
  'aws.cdn.hf.co', 'us.aws.cdn.hf.co', 'us-east-1.aws.cdn.hf.co', 'us-west-2.aws.cdn.hf.co',
  'eu-west-3.aws.cdn.hf.co', 'ap-southeast-1.aws.cdn.hf.co',
  'us.gcp.cdn.hf.co', 'us-east1.us.gcp.cdn.hf.co', 'us-central1.us.gcp.cdn.hf.co',
  'us-west4.us.gcp.cdn.hf.co', 'europe-west4.us.gcp.cdn.hf.co', 'asia-southeast1.us.gcp.cdn.hf.co',
  's3.us-east-1.amazonaws.com', 's3.eu-west-3.amazonaws.com',
]);

// ModelScope (Alibaba's Qwen model hub) mirrors many GGUF repositories. It only supplies file bytes:
// the expected size and SHA-256 still come from the Hugging Face catalog entry, and every mirror
// download faces the same header, complete-write, size, and final SHA-256 checks. Reviewed redirect
// hosts on 2026-12-26. Unknown hosts fail closed for review, as with the Hugging Face endpoints.
const MODELSCOPE_DOWNLOAD_HOSTS = new Set(['modelscope.cn', 'cdn-lfs-cn-1.modelscope.cn']);
export const DOWNLOAD_SOURCES = Object.freeze(['huggingface', 'modelscope']);
export const STABLE_DIFFUSION_MODEL = Object.freeze({
  repo: 'second-state/stable-diffusion-v1-5-GGUF',
  path: 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf',
  fileName: 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf',
  revision: 'main',
  size: 1763578176,
  sha256: 'd0555243938c62faeefb4ac93f6c7a053ad373a4290c5256bce229aeb193bf94',
});
const STABLE_DIFFUSION_EXPECTED = Object.freeze({ size: STABLE_DIFFUSION_MODEL.size, sha256: STABLE_DIFFUSION_MODEL.sha256, fileName: STABLE_DIFFUSION_MODEL.fileName });

function normalizeDownloadSource(value) {
  if (value === undefined || value === null || value === '') return 'huggingface';
  if (!DOWNLOAD_SOURCES.includes(value)) fail(400, 'Choose Hugging Face or the ModelScope mirror as the download source.', 'INVALID_DOWNLOAD');
  return value;
}

function assertHttpsHost(value, approvedHosts) {
  let url;
  try { url = new URL(value); } catch { fail(400, 'The model URL is not valid.', 'UNSAFE_URL'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !['', '443'].includes(url.port) || url.username || url.password || !approvedHosts.has(host)) {
    fail(400, 'Only approved Hugging Face HTTPS endpoints are allowed.', 'UNSAFE_URL');
  }
  return url;
}

function assertHuggingFaceUrl(value) {
  return assertHttpsHost(value, HUB_API_HOSTS);
}

function assertDownloadUrl(value) {
  return assertHttpsHost(value, APPROVED_DOWNLOAD_HOSTS);
}

const repoPath = repo => repo.split('/').map(encodeURIComponent).join('/');
const remotePath = path => path.split('/').map(encodeURIComponent).join('/');

async function readLimitedJson(response, signal, maximum = MAX_JSON_BYTES) {
  if (!response?.ok || !response.body) fail(502, 'Hugging Face returned an unusable catalog response.', 'CATALOG_ERROR');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximum) fail(502, 'The model catalog response is too large.', 'CATALOG_ERROR');
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof ModelError) throw error;
    if (signal?.aborted) throw signal.reason;
    fail(502, 'Hugging Face returned invalid catalog JSON.', 'CATALOG_ERROR');
  } finally {
    reader.releaseLock();
  }
}

export function estimateModelFit(size, memory = { total: totalmem(), free: freemem() }) {
  if (!safeInteger(size)) return { label: 'Fit unknown', tone: 'unknown', estimatedBytes: null };
  const overhead = Math.max(1.5 * GiB, size * 0.35);
  const estimatedBytes = Math.ceil(size + overhead + 2 * GiB);
  const total = Number(memory?.total);
  const free = Number(memory?.free);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free) || free < 0) {
    return { label: 'Fit unknown', tone: 'unknown', estimatedBytes };
  }
  if (estimatedBytes > total * 0.85) return { label: 'Likely too large', tone: 'bad', estimatedBytes };
  if (estimatedBytes > Math.max(free, 0) * 0.85 || estimatedBytes > total * 0.60 || size > 8 * GiB) {
    return { label: 'May be slow', tone: 'warn', estimatedBytes };
  }
  return { label: 'Likely fits', tone: 'ok', estimatedBytes };
}

function normalizeRepository(value) {
  if (!record(value)) return null;
  const repo = value.id || value.modelId;
  if (!safeRepository(repo) || value.private || value.disabled) return null;
  return {
    repo,
    name: typeof value.id === 'string' ? value.id.split('/')[1] : repo.split('/')[1],
    author: typeof value.author === 'string' ? value.author.slice(0, 120) : repo.split('/')[0],
    description: 'GGUF model repository on Hugging Face.',
    downloads: safeCount(value.downloads),
    likes: safeCount(value.likes),
    tags: safeTags(value.tags),
    gated: Boolean(value.gated),
  };
}

// Cache file contents are local data, but still treated as untrusted: keep only known safe fields.
function normalizeCachedRepository(value) {
  if (!record(value) || !safeRepository(value.repo)) return null;
  return {
    repo: value.repo,
    name: typeof value.name === 'string' && value.name.trim() ? value.name.slice(0, 200) : value.repo.split('/')[1],
    author: typeof value.author === 'string' ? value.author.slice(0, 120) : value.repo.split('/')[0],
    description: 'GGUF model repository on Hugging Face.',
    downloads: safeCount(value.downloads),
    likes: safeCount(value.likes),
    tags: safeTags(value.tags),
    gated: Boolean(value.gated),
    curated: Boolean(value.curated),
  };
}

function validateStoredRecord(value) {
  if (!record(value) || typeof value.id !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(value.id)
    || !safeModelAlias(value.alias) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 200
    || !safeRelativePath(value.relativePath) || !safeInteger(value.size, DEFAULT_MAX_MODEL_BYTES)
    || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)
    || !['bundled', 'download', 'import'].includes(value.source) || typeof value.default !== 'boolean'
    || (value.default && value.source !== 'bundled')) {
    fail(500, 'The local model library metadata is invalid.', 'INVALID_LIBRARY');
  }
  if (value.origin !== null) {
    if (!record(value.origin) || !safeRepository(value.origin.repo) || !safeRemotePath(value.origin.path)
      || !safeRevision(value.origin.revision)) fail(500, 'The model origin metadata is invalid.', 'INVALID_LIBRARY');
  }
  return {
    id: value.id, alias: value.alias, name: value.name.trim(), relativePath: value.relativePath,
    size: value.size, sha256: value.sha256.toLowerCase(), source: value.source, default: value.default,
    origin: value.origin ? { repo: value.origin.repo, path: value.origin.path, revision: value.origin.revision } : null,
    addedAt: typeof value.addedAt === 'string' ? value.addedAt.slice(0, 40) : new Date(0).toISOString(),
  };
}

async function exists(path) {
  try { return (await stat(path)).isFile(); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function hashFile(path) {
  const handle = await open(path, 'r');
  const hash = createHash('sha256');
  try {
    while (true) {
      const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(8 * MiB), 0, 8 * MiB, null);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally { await handle.close(); }
  return hash.digest('hex');
}

// FileHandle.write() may accept only part of a chunk. Counting the source chunk before every byte was
// written could otherwise register a truncated file with the source's size and hash.
async function writeChunkFully(handle, value, signal) {
  let offset = 0;
  while (offset < value.length) {
    signal?.throwIfAborted();
    const { bytesWritten } = await handle.write(value, offset, value.length - offset, null);
    if (!Number.isSafeInteger(bytesWritten) || bytesWritten <= 0 || bytesWritten > value.length - offset) {
      fail(507, 'The model file could not be written completely. Free space and retry.', 'WRITE_INCOMPLETE');
    }
    offset += bytesWritten;
  }
  signal?.throwIfAborted();
}

export function createModelLibrary({
  modelsDir,
  fetchImpl = globalThis.fetch,
  memoryInfo = () => ({ total: totalmem(), free: freemem() }),
  statfsImpl = statfs,
  now = () => new Date(),
  idFactory = randomUUID,
  maxModelBytes = DEFAULT_MAX_MODEL_BYTES,
  renameImpl = rename,
  linkImpl = link,
  openImpl = open,
  hashFileImpl = hashFile,
  imageModelPreset = STABLE_DIFFUSION_EXPECTED,
} = {}) {
  if (!modelsDir) throw new TypeError('modelsDir is required.');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function.');
  if (typeof renameImpl !== 'function') throw new TypeError('renameImpl must be a function.');
  if (typeof linkImpl !== 'function') throw new TypeError('linkImpl must be a function.');
  if (typeof openImpl !== 'function') throw new TypeError('openImpl must be a function.');
  if (typeof hashFileImpl !== 'function') throw new TypeError('hashFileImpl must be a function.');
  if (!safeInteger(maxModelBytes)) throw new TypeError('maxModelBytes must be a positive safe integer.');
  const root = resolve(modelsDir);
  const metadataPath = resolve(root, 'library.json');
  const catalogCachePath = resolve(root, 'catalog-cache.json');
  let records = [];
  let initialized = false;
  let catalogCache = null;
  const verifiedHashes = new Map();
  const jobs = new Map();
  let fileOperation = null;
  const PARTIALS_CACHE_TTL_MS = 4000;
  let partialsCache = { value: null, time: 0 };

  function publicRecord(value) {
    let fit;
    try { fit = estimateModelFit(value.size, memoryInfo()); }
    catch { fit = { label: 'Fit unknown', tone: 'unknown', estimatedBytes: null }; }
    return {
      id: value.id, alias: value.alias, name: value.name, fileName: value.relativePath.split('/').pop(),
      relativePath: value.relativePath, size: value.size, sha256: value.sha256, source: value.source,
      default: value.default, origin: value.origin, addedAt: value.addedAt, fit,
      projector: /mmproj/i.test(value.relativePath.split('/').pop()),
    };
  }

  async function save() {
    const temporary = `${metadataPath}.${idFactory()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify({ format: 'totn-model-library', version: 1, models: records }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await renameImpl(temporary, metadataPath);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async function initialize() {
    if (initialized) return;
    await mkdir(root, { recursive: true });
    let stored = [];
    try {
      const data = JSON.parse(await readFile(metadataPath, 'utf8'));
      if (!record(data) || data.format !== 'totn-model-library' || data.version !== 1 || !Array.isArray(data.models) || data.models.length > 500) {
        fail(500, 'The local model library metadata is invalid.', 'INVALID_LIBRARY');
      }
      stored = data.models.map(validateStoredRecord);
    } catch (error) {
      if (error.code === 'ENOENT') stored = [];
      else throw error;
    }
    const ids = new Set();
    const aliases = new Set();
    for (const value of stored) {
      if (ids.has(value.id) || aliases.has(value.alias)) fail(500, 'The local model library contains duplicate identities.', 'INVALID_LIBRARY');
      confinedPath(root, value.relativePath);
      ids.add(value.id); aliases.add(value.alias);
    }
    records = stored.filter(value => !value.default);
    const bundledPath = confinedPath(root, DEFAULT_MODEL.relativePath);
    records.unshift({ ...DEFAULT_MODEL, origin: null });
    if (new Set(records.map(value => value.id)).size !== records.length
      || new Set(records.map(value => value.alias.toLowerCase())).size !== records.length) {
      fail(500, 'The local model library duplicates the protected default identity.', 'INVALID_LIBRARY');
    }
    // A metadata file cannot redefine the protected bundled identity or its expected integrity values.
    if (stored.some(value => value.default && (value.id !== DEFAULT_MODEL.id || value.alias !== DEFAULT_MODEL.alias
      || value.relativePath !== DEFAULT_MODEL.relativePath || value.size !== DEFAULT_MODEL.size || value.sha256 !== DEFAULT_MODEL.sha256))) {
      fail(500, 'The protected default model metadata does not match.', 'INVALID_LIBRARY');
    }
    initialized = true;
    await save();
    // Keep this stat explicit: a missing default is shown in the UI but never prevents other local models loading.
    await exists(bundledPath);
  }

  function assertInitialized() { if (!initialized) fail(409, 'The model library is still opening. Try again.', 'LIBRARY_NOT_READY'); }
  function get(id) {
    assertInitialized();
    const value = records.find(item => item.id === id);
    if (!value) fail(404, 'That model is not in the local library.', 'MODEL_NOT_FOUND');
    return value;
  }
  function getByAlias(alias) {
    assertInitialized();
    return records.find(item => item.alias === alias) || null;
  }

  async function absolutePath(id, { requireFile = true } = {}) {
    const value = get(id);
    const path = confinedPath(root, value.relativePath);
    if (requireFile) {
      let info;
      try { info = await stat(path); } catch { fail(409, `${value.name} is missing. Import or download it again.`, 'MODEL_MISSING'); }
      if (!info.isFile() || info.size !== value.size) fail(409, `${value.name} failed its file-size check. Import or download it again.`, 'MODEL_CHANGED');
      // Hash only on explicit load. Reuse the result in this session only while file identity is the same.
      const identity = fileIdentity(info);
      const cached = verifiedHashes.get(path);
      if (!cached || cached.identity !== identity || cached.sha256 !== value.sha256) {
        const digest = await hashFileImpl(path);
        const after = await stat(path).catch(() => null);
        const afterIdentity = after && after.isFile() && after.size === value.size ? fileIdentity(after) : '';
        if (afterIdentity !== identity || digest !== value.sha256) {
          verifiedHashes.delete(path);
          fail(409, `${value.name} no longer matches its recorded SHA-256. Restore the original file or import/download it again.`, 'MODEL_CHANGED');
        }
        verifiedHashes.set(path, { identity, sha256: digest });
      }
    }
    return path;
  }

  async function installNewFile(partial, destination) {
    // A same-directory hard link atomically fails with EEXIST instead of replacing an existing model.
    // The partial and destination are on the same filesystem; removing the partial leaves one complete file.
    try { await linkImpl(partial, destination); }
    catch (error) {
      if (error?.code === 'EEXIST') fail(409, 'A different file already uses that model filename. It was not overwritten.', 'FILE_CONFLICT');
      throw error;
    }
  }

  async function list() {
    assertInitialized();
    const entries = await Promise.all(records.map(async value => ({
      value, available: await exists(confinedPath(root, value.relativePath)),
    })));
    const folder = value => {
      const path = value.relativePath;
      return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    };
    const isProjector = value => /mmproj/i.test(value.relativePath.split('/').pop());
    const projectorFolders = new Set(entries
      .filter(entry => isProjector(entry.value) && entry.available)
      .map(entry => folder(entry.value)));
    const benchmarks = await readBenchmarks();
    return entries.map(({ value, available }) => ({
      ...publicRecord(value), available,
      vision: !isProjector(value) && available && projectorFolders.has(folder(value)),
      benchmark: publicBenchmark(benchmarks[value.id], value),
    }));
  }

  async function readBenchmarks() {
    try {
      const data = JSON.parse(await readFile(resolve(root, 'benchmarks.json'), 'utf8'));
      if (!record(data) || data.format !== 'totn-model-benchmarks' || data.version !== 1 || !record(data.results)) return {};
      return data.results;
    } catch { return {}; }
  }

  function publicBenchmark(value, model) {
    if (!record(value)) return null;
    if (value.sha256 !== model.sha256 || value.size !== model.size) return null;
    const tokensPerSecond = Number(value.tokensPerSecond);
    const timeToFirstTokenMs = Number(value.timeToFirstTokenMs);
    const peakRamMb = Number(value.peakRamMb);
    if (![tokensPerSecond, timeToFirstTokenMs, peakRamMb].every(number => Number.isFinite(number) && number >= 0)) return null;
    return {
      tokensPerSecond: Math.round(tokensPerSecond * 10) / 10,
      timeToFirstTokenMs: Math.round(timeToFirstTokenMs),
      peakRamMb: Math.round(peakRamMb),
      measuredAt: typeof value.measuredAt === 'string' ? value.measuredAt : null,
    };
  }

  function uniqueAlias(fileName) {
    const stem = aliasStem(fileName);
    const base = safeModelAlias(stem) ? stem : 'local-model';
    const aliases = new Set(records.map(value => value.alias.toLowerCase()));
    if (!aliases.has(base.toLowerCase())) return base;
    for (let index = 0; index < 100; index++) {
      const suffix = idFactory().replace(/[^a-z0-9]/gi, '').slice(0, 8) || String(index);
      const alias = `${base.slice(0, 180)}-${suffix}`;
      if (!aliases.has(alias.toLowerCase())) return alias;
    }
    fail(409, 'A unique local model name could not be created.', 'ALIAS_CONFLICT');
  }

  async function assertDisk(requiredBytes) {
    let info;
    try { info = await statfsImpl(root); } catch { fail(507, 'Free disk space could not be checked. Free space and try again.', 'DISK_UNKNOWN'); }
    const available = Number(info.bavail) * Number(info.bsize);
    const required = Math.ceil(requiredBytes + Math.max(512 * MiB, requiredBytes * 0.10));
    if (!Number.isFinite(available) || available < required) {
      fail(507, `This model needs about ${Math.ceil(required / GiB * 10) / 10} GB of free space including a safety margin.`, 'DISK_FULL');
    }
  }

  async function apiJson(url, signal) {
    const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
    const MAX_ATTEMPTS = 4;
    const approved = assertHuggingFaceUrl(url);
    let lastFailure = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        signal?.throwIfAborted();
        const delay = Math.min(500 * 2 ** (attempt - 1), 4000);
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          const onAbort = () => { clearTimeout(timer); reject(signal?.reason || new Error('Aborted')); };
          signal?.addEventListener('abort', onAbort, { once: true });
        });
        signal?.throwIfAborted();
      }
      let response;
      try {
        response = await fetchImpl(approved, { redirect: 'error', signal, headers: { Accept: 'application/json', 'User-Agent': 'TOTN-Local-Study/1' } });
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        lastFailure = 'network';
        if (attempt >= MAX_ATTEMPTS - 1) fail(503, 'The Hugging Face catalog could not be reached. Check internet access and try again.', 'CATALOG_OFFLINE');
        continue;
      }
      if (!response.ok) {
        if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_ATTEMPTS - 1) {
          lastFailure = `http-${response.status}`;
          await response.body?.cancel().catch(() => {});
          continue;
        }
        await response.body?.cancel().catch(() => {});
        fail(502, 'Hugging Face returned an unusable catalog response.', 'CATALOG_ERROR');
      }
      return readLimitedJson(response, signal);
    }
    if (lastFailure === 'network') fail(503, 'The Hugging Face catalog could not be reached. Check internet access and try again.', 'CATALOG_OFFLINE');
    fail(502, 'Hugging Face returned an unusable catalog response.', 'CATALOG_ERROR');
  }

  async function readCatalogCache() {
    if (catalogCache) return catalogCache;
    try {
      const data = JSON.parse(await readFile(catalogCachePath, 'utf8'));
      const cutoff = now().getTime() - CATALOG_CACHE_MAX_AGE_MS;
      catalogCache = record(data) && data.format === CATALOG_CACHE_FORMAT && data.version === CATALOG_CACHE_VERSION && record(data.entries)
        ? Object.fromEntries(Object.entries(data.entries).filter(([, value]) => record(value) && typeof value.cachedAt === 'string' && Date.parse(value.cachedAt) >= cutoff))
        : {};
    } catch { catalogCache = {}; }
    return catalogCache;
  }

  async function saveCatalogCache() {
    const entries = catalogCache || {};
    const temporary = `${catalogCachePath}.${idFactory()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify({ format: CATALOG_CACHE_FORMAT, version: CATALOG_CACHE_VERSION, entries }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await renameImpl(temporary, catalogCachePath);
    } catch { /* The catalog cache is optional; search still works without it. */ }
    finally { await rm(temporary, { force: true }).catch(() => {}); }
  }

  async function rememberCatalog(key, value) {
    const entries = await readCatalogCache();
    const cachedAt = now().toISOString();
    entries[key] = { ...value, cachedAt };
    await saveCatalogCache();
    return cachedAt;
  }

  async function searchHubData(query = '', { signal } = {}) {
    assertInitialized();
    if (typeof query !== 'string' || query.length > 100 || /[\0-\x1f]/.test(query)) fail(400, 'Enter a shorter model search.', 'INVALID_QUERY');
    const trimmed = query.trim();
    if (!trimmed) return { repositories: CURATED_REPOSITORIES.map(value => ({ ...value, author: value.repo.split('/')[0], downloads: 0, likes: 0, gated: false, curated: true })), cached: false, cachedAt: null };
    const cacheKey = `search:${trimmed.toLowerCase()}`;
    try {
      let data;
      if (safeRepository(trimmed)) {
        data = [await apiJson(`https://huggingface.co/api/models/${repoPath(trimmed)}`, signal)];
      } else {
        data = await apiJson(`https://huggingface.co/api/models?search=${encodeURIComponent(trimmed)}&limit=${MAX_REPOSITORIES}&full=true`, signal);
        if (!Array.isArray(data)) fail(502, 'The model catalog response was not a list.', 'CATALOG_ERROR');
      }
      const repositories = data.map(normalizeRepository).filter(Boolean).filter(value => value.tags.length === 0 || value.tags.some(tag => /gguf/i.test(tag)) || /gguf/i.test(value.repo)).slice(0, MAX_REPOSITORIES);
      const cachedAt = await rememberCatalog(cacheKey, { query: trimmed, repositories });
      return { repositories, cached: false, cachedAt };
    } catch (error) {
      if (error?.code !== 'CATALOG_OFFLINE' && error?.code !== 'CATALOG_ERROR') throw error;
      const entry = (await readCatalogCache())[cacheKey];
      if (!record(entry) || !Array.isArray(entry.repositories)) throw error;
      const repositories = entry.repositories.map(normalizeCachedRepository).filter(Boolean).slice(0, MAX_REPOSITORIES);
      return { repositories, cached: true, cachedAt: entry.cachedAt };
    }
  }

  async function searchHub(query = '', options = {}) {
    return (await searchHubData(query, options)).repositories;
  }

  async function hubFilesData(repo, revision = 'main', { signal } = {}) {
    assertInitialized();
    if (!safeRepository(repo) || !safeRevision(revision)) fail(400, 'Enter a valid Hugging Face repository and revision.', 'INVALID_REPOSITORY');
    const cacheKey = `files:${repo.toLowerCase()}@${revision.toLowerCase()}`;
    try {
      const data = await apiJson(`https://huggingface.co/api/models/${repoPath(repo)}/tree/${encodeURIComponent(revision)}?recursive=true&expand=false`, signal);
      if (!Array.isArray(data)) fail(502, 'The repository file list was not valid.', 'CATALOG_ERROR');
      const files = data.filter(item => record(item) && item.type === 'file' && safeRemotePath(item.path) && safeInteger(item.size, maxModelBytes))
        .slice(0, MAX_FILES).map(item => ({
          repo, revision, path: item.path, fileName: item.path.split('/').pop(), size: item.size,
          sha256: typeof item.lfs?.oid === 'string' && /^[a-f0-9]{64}$/i.test(item.lfs.oid) ? item.lfs.oid.toLowerCase() : null,
          fit: estimateModelFit(item.size, memoryInfo()),
          projector: /mmproj/i.test(item.path.split('/').pop()),
        }));
      const cachedAt = await rememberCatalog(cacheKey, { repo, revision, files });
      return { files, cached: false, cachedAt };
    } catch (error) {
      if (error?.code !== 'CATALOG_OFFLINE' && error?.code !== 'CATALOG_ERROR') throw error;
      const entry = (await readCatalogCache())[cacheKey];
      if (!record(entry) || !Array.isArray(entry.files)) throw error;
      const files = entry.files.map(item => {
        if (!record(item) || !safeRemotePath(item.path) || !safeInteger(item.size, maxModelBytes)) return null;
        const sha256 = typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(item.sha256) ? item.sha256.toLowerCase() : null;
        return {
          repo, revision, path: item.path, fileName: item.path.split('/').pop(), size: item.size, sha256,
          fit: estimateModelFit(item.size, memoryInfo()),
          projector: /mmproj/i.test(item.path.split('/').pop()),
        };
      }).filter(Boolean).slice(0, MAX_FILES);
      return { files, cached: true, cachedAt: entry.cachedAt };
    }
  }

  async function hubFiles(repo, revision = 'main', options = {}) {
    return (await hubFilesData(repo, revision, options)).files;
  }

  async function openDownload(url, signal, extraHeaders = {}) {
    const RETRYABLE_STATUSES = new Set([403, 408, 429, 500, 502, 503, 504]);
    const MAX_ATTEMPTS = 5;
    let lastFailure = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        signal?.throwIfAborted();
        const delay = Math.min(500 * 2 ** (attempt - 1), 4000);
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          const onAbort = () => { clearTimeout(timer); reject(signal?.reason || new Error('Aborted')); };
          signal?.addEventListener('abort', onAbort, { once: true });
        });
        signal?.throwIfAborted();
      }
      try {
        let current = assertDownloadUrl(url).href;
        for (let redirects = 0; redirects <= 5; redirects++) {
          signal?.throwIfAborted();
          const approved = assertDownloadUrl(current);
          let response;
          try {
            response = await fetchImpl(approved, { redirect: 'manual', signal, headers: { Accept: 'application/octet-stream', 'User-Agent': 'TOTN-Local-Study/1', ...extraHeaders } });
          } catch (error) {
            if (signal?.aborted) throw signal.reason;
            lastFailure = 'network';
            throw new Error('TRANSIENT_OPEN_DOWNLOAD');
          }
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            await response.body?.cancel().catch(() => {});
            if (!location) fail(502, 'The model download redirect was invalid.', 'DOWNLOAD_ERROR');
            current = new URL(location, approved).href;
            continue;
          }
          if (!response.ok || !response.body) {
            await response.body?.cancel().catch(() => {});
            if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_ATTEMPTS - 1) {
              lastFailure = `http-${response.status}`;
              throw new Error('TRANSIENT_OPEN_DOWNLOAD');
            }
            fail(502, `The model download failed with HTTP ${response.status}.`, 'DOWNLOAD_ERROR');
          }
          const lengthHeader = response.headers.get('content-length');
          const declared = lengthHeader === null ? null : Number(lengthHeader);
          if (declared !== null && (!Number.isSafeInteger(declared) || declared < 0)) fail(502, 'The download returned an invalid Content-Length.', 'DOWNLOAD_ERROR');
          if (declared !== null && declared > maxModelBytes) fail(507, 'The model is larger than the permitted download size.', 'MODEL_TOO_LARGE');
          return response;
        }
        fail(502, 'The model download redirected too many times.', 'DOWNLOAD_ERROR');
      } catch (error) {
        if (error?.name === 'ModelError' || error instanceof ModelError) throw error;
        if (signal?.aborted) throw signal.reason;
        if (error?.message !== 'TRANSIENT_OPEN_DOWNLOAD') throw error;
        if (attempt >= MAX_ATTEMPTS - 1) {
          if (lastFailure === 'network') fail(503, 'The model download could not be reached. Check internet access and retry.', 'DOWNLOAD_OFFLINE');
          fail(502, 'The model download failed with a temporary server error. Retry the download.', 'DOWNLOAD_ERROR');
        }
        // otherwise retry
      }
    }
    fail(503, 'The model download could not be reached. Check internet access and retry.', 'DOWNLOAD_OFFLINE');
  }

  async function registerFile({ relativePath, size, sha256, source, origin }) {
    const duplicate = records.find(value => value.size === size && value.sha256 === sha256);
    if (duplicate) return { record: duplicate, duplicate: true };
    const value = {
      id: idFactory(), alias: uniqueAlias(relativePath.split('/').pop()),
      name: relativePath.split('/').pop().replace(/\.gguf$/i, '').replace(/[-_]+/g, ' ').slice(0, 200),
      relativePath, size, sha256, source, default: false, origin, addedAt: now().toISOString(),
    };
    validateStoredRecord(value);
    records.push(value);
    try { await save(); }
    catch (error) { records = records.filter(item => item !== value); throw error; }
    return { record: value, duplicate: false };
  }

  function assertMirrorUrl(value) {
    try { return assertHttpsHost(value, MODELSCOPE_DOWNLOAD_HOSTS); }
    catch (error) { if (error?.code === 'UNSAFE_URL') fail(400, 'Only approved ModelScope HTTPS endpoints are allowed.', 'UNSAFE_URL'); throw error; }
  }

  async function mirrorFetch(url, signal, extraHeaders = {}) {
    let current = assertMirrorUrl(url).href;
    for (let redirects = 0; redirects <= 5; redirects++) {
      signal?.throwIfAborted();
      const approved = assertMirrorUrl(current);
      let response;
      // Node's fetch has a built-in 10 s connect timeout; a slow or stalled connection
      // rejects at that point and the caller retries the chunk. No extra signal is needed.
      try {
        response = await fetchImpl(approved, { redirect: 'manual', signal, headers: { Accept: 'application/octet-stream', 'User-Agent': 'TOTN-Local-Study/1', ...extraHeaders } });
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        throw new Error('MIRROR_RETRY');
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) fail(502, 'The ModelScope mirror returned an invalid redirect.', 'MIRROR_ERROR');
        current = new URL(location, approved).href;
        continue;
      }
      if ([401, 403, 404].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        fail(404, 'The ModelScope mirror does not have this file. Switch the download source to Hugging Face and try again.', 'MIRROR_MISSING');
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => {});
        if ([408, 429, 500, 502, 503, 504].includes(response.status)) throw new Error('MIRROR_RETRY');
        fail(502, `The ModelScope mirror download failed with HTTP ${response.status}. Switch to Hugging Face and try again.`, 'MIRROR_ERROR');
      }
      return response;
    }
    fail(502, 'The ModelScope mirror redirected too many times. Switch to Hugging Face and try again.', 'MIRROR_ERROR');
  }

  async function fetchMirrorChunk(url, start, end, total, ownerSignal) {
    const IDLE_MS = 45000;
    const controller = new AbortController();
    const onOwnerAbort = () => controller.abort(ownerSignal.reason);
    if (ownerSignal?.aborted) throw ownerSignal.reason;
    ownerSignal?.addEventListener('abort', onOwnerAbort, { once: true });
    let timer = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('MIRROR_IDLE')), IDLE_MS);
    };
    arm();
    try {
      const response = await mirrorFetch(url, controller.signal, { Range: `bytes=${start}-${end}` });
      if (response.status !== 206) {
        await response.body?.cancel().catch(() => {});
        fail(502, 'The ModelScope mirror did not return the requested byte range. Switch to Hugging Face and try again.', 'MIRROR_RANGE');
      }
      const range = (response.headers.get('content-range') || '').trim();
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      if (!match || Number(match[1]) !== start || Number(match[2]) !== end || Number(match[3]) !== total) {
        await response.body?.cancel().catch(() => {});
        fail(502, 'The ModelScope mirror returned a different byte range. Switch to Hugging Face and try again.', 'MIRROR_RANGE');
      }
      const expected = end - start + 1;
      const buffer = Buffer.allocUnsafe(expected);
      const reader = response.body.getReader();
      let got = 0;
      try {
        while (got < expected) {
          arm();
          const { done, value } = await reader.read();
          if (done) break;
          if (got + value.byteLength > expected) fail(502, 'The ModelScope mirror sent more bytes than requested.', 'MIRROR_RANGE');
          buffer.set(value, got);
          got += value.byteLength;
        }
      } finally { reader.releaseLock(); }
      if (got !== expected) throw new Error('MIRROR_RETRY');
      return buffer;
    } catch (error) {
      if (ownerSignal?.aborted) throw ownerSignal.reason;
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      ownerSignal?.removeEventListener('abort', onOwnerAbort);
    }
  }

  async function writeAtFully(handle, buffer, position, signal) {
    let offset = 0;
    while (offset < buffer.length) {
      signal?.throwIfAborted();
      const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, position + offset);
      if (!Number.isSafeInteger(bytesWritten) || bytesWritten <= 0 || bytesWritten > buffer.length - offset) {
        fail(507, 'The model file could not be written completely. Free space and retry.', 'WRITE_INCOMPLETE');
      }
      offset += bytesWritten;
    }
    signal?.throwIfAborted();
  }

  // Four connections each read a range of the mirror file. Chunks commit to the partial file in order,
  // so the partial size is always a safe resume point and progress never runs ahead of written bytes.
  async function downloadMirrorRanges({ url, handle, resumeOffset, expectedSize, signal, onProgress }) {
    const CHUNK = 4 * MiB;
    const WORKERS = 4;
    const MAX_OUTSTANDING = WORKERS + 2;
    const ATTEMPTS = 12;
    const remaining = expectedSize - resumeOffset;
    const chunks = Math.ceil(remaining / CHUNK);
    const state = { next: 0, flushed: 0, ready: new Map() };
    let writePos = resumeOffset;
    const pool = new AbortController();
    const onOwnerAbort = () => pool.abort(signal?.reason ?? new Error('Aborted'));
    if (signal?.aborted) throw signal.reason;
    signal?.addEventListener('abort', onOwnerAbort, { once: true });
    const wait = ms => new Promise(resolve => {
      const timer = setTimeout(done, ms);
      function done() { clearTimeout(timer); pool.signal.removeEventListener('abort', done); resolve(); }
      pool.signal.addEventListener('abort', done, { once: true });
    });
    const worker = async () => {
      while (state.flushed < chunks) {
        pool.signal.throwIfAborted();
        const index = state.next;
        if (index >= chunks) return;
        if (index - state.flushed >= MAX_OUTSTANDING) { await wait(25); continue; }
        state.next++;
        const start = resumeOffset + index * CHUNK;
        const end = Math.min(expectedSize - 1, start + CHUNK - 1);
        for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
          pool.signal.throwIfAborted();
          try {
            state.ready.set(index, await fetchMirrorChunk(url, start, end, expectedSize, pool.signal));
            break;
          } catch (error) {
            if (pool.signal.aborted) throw pool.signal.reason;
            if (['MIRROR_MISSING', 'MIRROR_ERROR', 'MIRROR_RANGE', 'UNSAFE_URL'].includes(error?.code)) throw error;
            if (attempt === ATTEMPTS) fail(503, 'The ModelScope mirror could not finish the download. Switch the download source to Hugging Face or retry the download.', 'MIRROR_UNAVAILABLE');
            await wait(Math.min(3000, 500 * attempt));
          }
        }
      }
    };
    const committer = (async () => {
      while (state.flushed < chunks) {
        pool.signal.throwIfAborted();
        const buffer = state.ready.get(state.flushed);
        if (!buffer) { await wait(25); continue; }
        state.ready.delete(state.flushed);
        await writeAtFully(handle, buffer, writePos, pool.signal);
        writePos += buffer.length;
        state.flushed++;
        onProgress?.({ received: writePos, total: expectedSize });
      }
    })();
    try {
      await Promise.all([committer, ...Array.from({ length: WORKERS }, () => worker())]);
    } finally {
      signal?.removeEventListener('abort', onOwnerAbort);
      pool.abort(new Error('MIRROR_DONE'));
    }
  }

  async function downloadFile(spec, { signal, onProgress } = {}) {
    const { repo, path, revision = 'main', acknowledgeSlow = false, expected = null, noRegister = false } = spec;
    const source = normalizeDownloadSource(spec.source);
    if (!safeRepository(repo) || !safeRemotePath(path) || !safeRevision(revision)) fail(400, 'Choose a valid GGUF file from the catalog.', 'INVALID_DOWNLOAD');
    let selected;
    if (expected) {
      if (!record(expected) || !safeInteger(expected.size, maxModelBytes) || typeof expected.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expected.sha256) || typeof expected.fileName !== 'string' || !/\.gguf$/i.test(expected.fileName)) {
        fail(400, 'The model download preset is not valid.', 'INVALID_DOWNLOAD');
      }
      selected = { size: expected.size, sha256: expected.sha256, fileName: expected.fileName, fit: { tone: 'ok' } };
    } else {
      const files = (await hubFilesData(repo, revision, { signal })).files;
      selected = files.find(item => item.path === path);
      if (!selected) fail(404, 'That GGUF file is no longer listed in the repository. Refresh and try again.', 'FILE_NOT_FOUND');
      if (!selected.sha256) fail(502, 'Hugging Face did not provide an expected SHA-256 for this file. Choose a verified GGUF file.', 'HASH_UNAVAILABLE');
      if (selected.fit.tone === 'bad') fail(409, 'This file is likely too large for the reported memory. Choose a smaller quantization.', 'MODEL_FIT');
      if (selected.fit.tone === 'warn' && acknowledgeSlow !== true) fail(409, 'Confirm that you accept a model that may be slow on this computer.', 'FIT_CONFIRMATION');
    }
    await assertDisk(selected.size);
    const [owner, repository] = repo.split('/');
    const relativePath = ['hub', owner, repository, safeFileName(selected.fileName)].join('/');
    const destination = confinedPath(root, relativePath);
    if (await exists(destination)) {
      const info = await stat(destination);
      if (info.size !== selected.size) fail(409, 'A different file already uses that model filename.', 'FILE_CONFLICT');
      const digest = await hashFileImpl(destination);
      if (selected.sha256 && digest !== selected.sha256) fail(409, 'The existing model file failed its SHA-256 check.', 'MODEL_CHANGED');
      if (noRegister) return { id: null, name: selected.fileName.replace(/\.gguf$/i, '').replace(/[-_]+/g, ' ').slice(0, 200), relativePath, size: selected.size, sha256: digest, source: 'download', default: false, duplicate: false };
      const registered = await registerFile({ relativePath, size: selected.size, sha256: digest, source: 'download', origin: { repo, path, revision } });
      return { ...publicRecord(registered.record), duplicate: registered.duplicate };
    }
    await mkdir(resolve(destination, '..'), { recursive: true });
    const partial = `${destination}.part`;
    const metaPath = `${partial}.meta.json`;
    await writeFile(metaPath, JSON.stringify({ repo, path, revision, acknowledgeSlow: spec.acknowledgeSlow === true, source }), 'utf8').catch(() => {});
    let resumeOffset = 0;
    try { resumeOffset = (await stat(partial)).size; } catch { resumeOffset = 0; }
    let handle;
    let received = resumeOffset;
    let installed = false;
    let registered = false;
    let hash = createHash('sha256');
    let header = Buffer.alloc(0);
    try {
      if (source === 'modelscope') {
        handle = await openImpl(partial, resumeOffset > 0 ? 'r+' : 'w', 0o600);
        await downloadMirrorRanges({
          url: `https://modelscope.cn/models/${repoPath(repo)}/resolve/master/${remotePath(path)}`,
          handle, resumeOffset, expectedSize: selected.size, signal,
          onProgress: progress => { received = progress.received; onProgress?.(progress); },
        });
        await handle.close(); handle = null;
        let info;
        try { info = await stat(partial); } catch { info = null; }
        if (!info || info.size !== selected.size) fail(502, 'The download ended before the verified file size.', 'SIZE_CHANGED');
        const head = Buffer.alloc(8);
        const headHandle = await openImpl(partial, 'r');
        try {
          const { bytesRead } = await headHandle.read(head, 0, 8, 0);
          if (bytesRead !== 8) fail(400, 'The downloaded GGUF header is incomplete.', 'INVALID_GGUF');
        } finally { await headHandle.close(); }
        if (head.toString('ascii', 0, 4) !== 'GGUF' || ![2, 3].includes(head.readUInt32LE(4))) {
          fail(400, 'The downloaded file is not a supported GGUF v2 or v3 file.', 'INVALID_GGUF');
        }
        const digest = await hashFileImpl(partial);
        if (digest !== selected.sha256) fail(502, 'The downloaded GGUF failed its SHA-256 check. Retry the download.', 'HASH_MISMATCH');
        if (!noRegister) {
          const duplicate = records.find(value => value.size === selected.size && value.sha256 === digest);
          if (duplicate) { await rm(partial, { force: true }); await rm(metaPath, { force: true }); return { ...publicRecord(duplicate), duplicate: true }; }
        }
        await installNewFile(partial, destination);
        installed = true;
        await rm(partial, { force: true }); await rm(metaPath, { force: true });
        if (noRegister) {
          registered = true;
          return { id: null, name: selected.fileName.replace(/\.gguf$/i, '').replace(/[-_]+/g, ' ').slice(0, 200), relativePath, size: selected.size, sha256: digest, source: 'download', default: false, duplicate: false };
        }
        const registration = await registerFile({ relativePath, size: selected.size, sha256: digest, source: 'download', origin: { repo, path, revision } });
        registered = true;
        return { ...publicRecord(registration.record), duplicate: registration.duplicate };
      }
      if (resumeOffset > 0) {
        const existingBytes = await readFile(partial);
        hash.update(existingBytes);
        if (existingBytes.length >= 8) header = Buffer.from(existingBytes.subarray(0, 8));
      }
      const downloadUrl = `https://huggingface.co/${repoPath(repo)}/resolve/${encodeURIComponent(revision)}/${remotePath(path)}?download=true`;
      const headers = resumeOffset > 0 ? { Range: `bytes=${resumeOffset}-` } : {};
      const response = await openDownload(downloadUrl, signal, headers);
      const lengthHeader = response.headers.get('content-length');
      const declared = lengthHeader === null ? null : Number(lengthHeader);
      if (declared !== null && (!Number.isSafeInteger(declared) || declared < 0)) fail(502, 'The download returned an invalid Content-Length.', 'DOWNLOAD_ERROR');
      const expectedRemaining = selected.size - resumeOffset;
      const restarted = resumeOffset > 0 && response.status === 200;
      if (restarted) {
        resumeOffset = 0;
        received = 0;
        hash = createHash('sha256');
        header = Buffer.alloc(0);
      }
      if (declared !== null && declared !== (restarted ? selected.size : expectedRemaining)) fail(502, 'The download size changed. Refresh the file list and retry.', 'SIZE_CHANGED');
      const openMode = (resumeOffset > 0 && !restarted) ? 'a' : 'w';
      handle = await openImpl(partial, openMode, 0o600);
      const reader = response.body.getReader();
      try {
        while (true) {
          signal?.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > selected.size || received > maxModelBytes) fail(507, 'The download exceeded the verified file size.', 'SIZE_CHANGED');
          if (header.length < 8) header = Buffer.concat([header, value.subarray(0, 8 - header.length)]);
          if (header.length === 8 && (header.toString('ascii', 0, 4) !== 'GGUF' || ![2, 3].includes(header.readUInt32LE(4)))) {
            fail(400, 'The downloaded file is not a supported GGUF v2 or v3 file.', 'INVALID_GGUF');
          }
          await writeChunkFully(handle, value, signal);
          hash.update(value);
          onProgress?.({ received, total: selected.size });
        }
      } finally { reader.releaseLock(); }
      await handle.close(); handle = null;
      if (received !== selected.size) fail(502, 'The download ended before the verified file size.', 'SIZE_CHANGED');
      if (header.length !== 8) fail(400, 'The downloaded GGUF header is incomplete.', 'INVALID_GGUF');
      const digest = hash.digest('hex');
      if (digest !== selected.sha256) fail(502, 'The downloaded GGUF failed its SHA-256 check. Retry the download.', 'HASH_MISMATCH');
      if (!noRegister) {
        const duplicate = records.find(value => value.size === received && value.sha256 === digest);
        if (duplicate) { await rm(partial, { force: true }); await rm(metaPath, { force: true }); return { ...publicRecord(duplicate), duplicate: true }; }
      }
      await installNewFile(partial, destination);
      installed = true;
      await rm(partial, { force: true }); await rm(metaPath, { force: true });
      if (noRegister) {
        registered = true;
        return { id: null, name: selected.fileName.replace(/\.gguf$/i, '').replace(/[-_]+/g, ' ').slice(0, 200), relativePath, size: received, sha256: digest, source: 'download', default: false, duplicate: false };
      }
      const registration = await registerFile({ relativePath, size: received, sha256: digest, source: 'download', origin: { repo, path, revision } });
      registered = true;
      return { ...publicRecord(registration.record), duplicate: registration.duplicate };
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      const isValidation = error?.code && ['INVALID_GGUF','SIZE_CHANGED','HASH_MISMATCH','DOWNLOAD_ERROR'].includes(error.code);
      if (isValidation) { await rm(partial, { force: true }).catch(() => {}); await rm(metaPath, { force: true }).catch(() => {}); }
      if (installed && !registered) await rm(destination, { force: true }).catch(() => {});
      throw error;
    }
  }

  function publicJob(job) {
    return {
      id: job.id, repo: job.repo, path: job.path, revision: job.revision, source: job.source || 'huggingface', state: job.state,
      received: job.received, total: job.total, percent: job.total ? Math.min(100, Math.floor(job.received * 100 / job.total)) : 0,
      bytesPerSecond: Number.isFinite(job.bytesPerSecond) && job.bytesPerSecond > 0 ? Math.round(job.bytesPerSecond) : null,
      etaSeconds: Number.isFinite(job.etaSeconds) && job.etaSeconds >= 0 ? Math.ceil(job.etaSeconds) : null,
      message: job.message, error: job.error || null, modelId: job.modelId || null, createdAt: job.createdAt,
    };
  }

  function activeJob() {
    return [...jobs.values()].find(job => ['checking', 'downloading', 'cancelling'].includes(job.state)) || null;
  }

  function claimFileOperation(kind) {
    if (fileOperation || activeJob()) {
      fail(409, 'Wait for the current model download, import, or removal to finish first.', kind === 'download' ? 'DOWNLOAD_BUSY' : 'MODEL_OPERATION_BUSY');
    }
    fileOperation = { kind };
  }

  function startDownload(spec) {
    assertInitialized();
    partialsCache = { value: null, time: 0 };
    if (activeJob()) fail(409, 'Wait for the current model download to finish or cancel it first.', 'DOWNLOAD_BUSY');
    if (!record(spec) || !safeRepository(spec.repo) || !safeRemotePath(spec.path)) fail(400, 'Choose a valid GGUF file from the catalog.', 'INVALID_DOWNLOAD');
    const revision = spec.revision || 'main';
    if (!safeRevision(revision)) fail(400, 'The model revision is not valid.', 'INVALID_DOWNLOAD');
    const source = normalizeDownloadSource(spec.source);
    const id = idFactory();
    const controller = new AbortController();
    const imageModel = spec.repo === STABLE_DIFFUSION_MODEL.repo && spec.path === STABLE_DIFFUSION_MODEL.path;
    const normalizedSpec = { repo: spec.repo, path: spec.path, revision, acknowledgeSlow: spec.acknowledgeSlow === true, source, ...(imageModel ? { expected: imageModelPreset, noRegister: true } : {}) };
    const job = {
      id, repo: spec.repo, path: spec.path, revision, source, acknowledgeSlow: normalizedSpec.acknowledgeSlow,
      controller, state: 'checking', received: 0, total: 0, bytesPerSecond: null, etaSeconds: null, progressWindow: [],
      message: 'Checking file and free space…', error: null,
      modelId: null, createdAt: now().toISOString(), promise: null,
    };
    claimFileOperation('download');
    job.promise = (async () => {
      try {
        job.state = 'downloading'; job.message = 'Downloading GGUF…';
        const result = await downloadFile(normalizedSpec, {
          signal: controller.signal,
          onProgress: ({ received, total }) => {
            job.received = received; job.total = total;
            const stamp = now().getTime();
            job.progressWindow = job.progressWindow.filter(point => stamp - point.time <= 5000);
            job.progressWindow.push({ time: stamp, bytes: received });
            if (job.progressWindow.length > 24) job.progressWindow.shift();
            const first = job.progressWindow[0];
            const elapsedMs = stamp - first.time;
            const gained = received - first.bytes;
            if (elapsedMs > 0 && gained > 0) {
              job.bytesPerSecond = gained / (elapsedMs / 1000);
              job.etaSeconds = total > received ? (total - received) / job.bytesPerSecond : 0;
            }
            job.message = `Downloaded ${(received / MiB).toFixed(1)} MiB of ${(total / MiB).toFixed(1)} MiB`;
          },
        });
        job.state = 'complete'; job.received = result.size; job.total = result.size; job.modelId = result.id || null;
        job.message = imageModel ? 'Download verified for the Image tool.' : result.duplicate ? 'This model was already in your library.' : 'Download verified and added to your library.';
        return publicJob(job);
      } catch (error) {
        if (controller.signal.aborted || error?.name === 'AbortError') {
          job.state = 'cancelled'; job.message = 'Download cancelled. You can resume from where it stopped.';
        } else {
          job.state = 'error'; job.error = error?.status ? error.message : 'The download could not be completed.';
          job.message = job.error;
        }
        return publicJob(job);
      } finally { fileOperation = null; partialsCache = { value: null, time: 0 }; }
    })();
    jobs.set(id, job);
    if (jobs.size > 20) {
      const oldest = [...jobs.values()].filter(item => !['checking', 'downloading', 'cancelling'].includes(item.state)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (oldest) jobs.delete(oldest.id);
    }
    return publicJob(job);
  }

  function startImageModelDownload() {
    return startDownload({ repo: STABLE_DIFFUSION_MODEL.repo, path: STABLE_DIFFUSION_MODEL.path, revision: STABLE_DIFFUSION_MODEL.revision });
  }

  function getDownload(id) {
    const job = jobs.get(id);
    if (!job) fail(404, 'That download job is no longer available.', 'DOWNLOAD_NOT_FOUND');
    return publicJob(job);
  }

  function listDownloads() { return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicJob); }
  async function listPartials() {
    const now = Date.now();
    if (partialsCache.value && now - partialsCache.time < PARTIALS_CACHE_TTL_MS) return [...partialsCache.value];
    const result = [];
    async function walk(dir, prefix) {
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); }
      catch (error) { if (error?.code === 'ENOENT') return; throw error; }
      for (const entry of entries) {
        const full = resolve(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) { await walk(full, rel); }
        else if (entry.isFile() && entry.name.endsWith('.part')) {
          try {
            const info = await stat(full);
            let meta = null;
            try { meta = JSON.parse(await readFile(`${full}.meta.json`, 'utf8')); }
            catch { meta = null; }
            result.push({ relativePath: rel.slice(0, -'.part'.length), size: info.size, meta });
          } catch { /* ignore */ }
        }
      }
    }
    await walk(root, '');
    partialsCache = { value: [...result], time: Date.now() };
    return [...result];
  }
  function cancelDownload(id) {
    partialsCache = { value: null, time: 0 };
    const job = jobs.get(id);
    if (!job) fail(404, 'That download job is no longer available.', 'DOWNLOAD_NOT_FOUND');
    if (!['checking', 'downloading'].includes(job.state)) fail(409, 'This download is already finished.', 'DOWNLOAD_NOT_ACTIVE');
    job.state = 'cancelling'; job.message = 'Cancelling…'; job.controller.abort();
    return publicJob(job);
  }
  function waitForDownload(id) { const job = jobs.get(id); if (!job) fail(404, 'Download not found.', 'DOWNLOAD_NOT_FOUND'); return job.promise; }

  async function importStreamUnlocked({ name, expectedSize, chunks, signal, onProgress } = {}) {
    assertInitialized();
    const fileName = safeFileName(name);
    if (!safeInteger(expectedSize, maxModelBytes) || expectedSize < 8) fail(413, 'The GGUF file is empty or too large.', 'INVALID_SIZE');
    if (!chunks || typeof chunks[Symbol.asyncIterator] !== 'function') fail(400, 'A readable local file stream is required.', 'INVALID_STREAM');
    await assertDisk(expectedSize);
    let relativePath = ['imported', fileName].join('/');
    let destination = confinedPath(root, relativePath);
    if (await exists(destination)) {
      const stem = fileName.replace(/\.gguf$/i, '');
      relativePath = ['imported', `${stem}-${idFactory().slice(0, 8)}.gguf`].join('/');
      destination = confinedPath(root, relativePath);
    }
    await mkdir(resolve(destination, '..'), { recursive: true });
    const partial = `${destination}.part-${idFactory()}`;
    let handle;
    let received = 0;
    let installed = false;
    let registered = false;
    let header = Buffer.alloc(0);
    const hash = createHash('sha256');
    try {
      handle = await openImpl(partial, 'wx', 0o600);
      for await (const chunk of chunks) {
        signal?.throwIfAborted();
        const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        received += value.length;
        if (received > expectedSize || received > maxModelBytes) fail(413, 'The upload exceeded its declared file size.', 'SIZE_CHANGED');
        if (header.length < 8) header = Buffer.concat([header, value.subarray(0, 8 - header.length)]);
        if (header.length === 8 && (header.toString('ascii', 0, 4) !== 'GGUF' || ![2, 3].includes(header.readUInt32LE(4)))) {
          fail(400, 'This is not a supported GGUF v2 or v3 file.', 'INVALID_GGUF');
        }
        await writeChunkFully(handle, value, signal);
        hash.update(value);
        onProgress?.({ received, total: expectedSize });
      }
      await handle.close(); handle = null;
      if (received !== expectedSize || header.length !== 8) fail(400, 'The uploaded GGUF is incomplete.', 'SIZE_CHANGED');
      const digest = hash.digest('hex');
      const duplicate = records.find(value => value.size === received && value.sha256 === digest);
      if (duplicate) { await rm(partial, { force: true }); return { ...publicRecord(duplicate), duplicate: true }; }
      await installNewFile(partial, destination);
      installed = true;
      await rm(partial, { force: true });
      const registration = await registerFile({ relativePath, size: received, sha256: digest, source: 'import', origin: null });
      registered = true;
      return { ...publicRecord(registration.record), duplicate: registration.duplicate };
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await rm(partial, { force: true }).catch(() => {});
      if (installed && !registered) await rm(destination, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function removeUnlocked(id, { activeId = null } = {}) {
    const value = get(id);
    if (value.default || value.source === 'bundled') fail(409, 'Bundled models are protected and cannot be removed here.', 'DEFAULT_PROTECTED');
    if (id === activeId) fail(409, 'Switch to another model before removing this one.', 'MODEL_ACTIVE');
    if (!/^(?:hub|imported)\//.test(value.relativePath)) fail(409, 'Only managed downloads and imports can be removed.', 'UNSAFE_DELETE');
    if (activeJob()) fail(409, 'Wait for the active download to finish before removing models.', 'DOWNLOAD_BUSY');
    const destination = confinedPath(root, value.relativePath);
    let info = null;
    try { info = await stat(destination); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (info && !info.isFile()) fail(409, 'The managed model path is not a regular file.', 'MODEL_CHANGED');
    const quarantine = `${destination}.remove-${idFactory()}.tmp`;
    const previousRecords = records;
    let quarantined = false;
    if (info) { await renameImpl(destination, quarantine); quarantined = true; }
    records = records.filter(item => item.id !== id);
    try { await save(); }
    catch (error) {
      records = previousRecords;
      if (quarantined) await renameImpl(quarantine, destination);
      throw error;
    }
    let cleanupWarning;
    if (quarantined) {
      try { await rm(quarantine, { force: true }); }
      catch { cleanupWarning = 'The model left the library, but its temporary removal file could not be deleted. Free that file manually.'; }
    }
    return { removed: id, ...(cleanupWarning ? { cleanupWarning } : {}) };
  }

  async function importStream(options) {
    assertInitialized();
    claimFileOperation('import');
    try { return await importStreamUnlocked(options); }
    finally { fileOperation = null; }
  }

  async function remove(id, options) {
    assertInitialized();
    claimFileOperation('remove');
    try { return await removeUnlocked(id, options); }
    finally { fileOperation = null; }
  }

  return {
    initialize, list, get, getByAlias, absolutePath, searchHub, searchHubResult: searchHubData, hubFiles, hubFilesResult: hubFilesData,
    startDownload, startImageModelDownload, getDownload, listDownloads, listPartials, cancelDownload, waitForDownload,
    importStream, remove, publicRecord,
    get activeDownload() { return activeJob() ? publicJob(activeJob()) : null; },
    get records() { return records.map(publicRecord); },
  };
}
