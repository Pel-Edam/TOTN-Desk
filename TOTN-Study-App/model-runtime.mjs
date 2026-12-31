import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DEFAULT_MODEL, ModelError, createModelLibrary } from './model-library.mjs';
import { servedModels, verifyLocalServer } from './study-ai.mjs';

const fail = (status, message, code = 'RUNTIME_ERROR') => { throw new ModelError(status, message, code); };
const delay = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const timer = setTimeout(() => { signal?.removeEventListener('abort', aborted); resolve(); }, ms);
  const aborted = () => { clearTimeout(timer); reject(signal.reason); };
  signal?.addEventListener('abort', aborted, { once: true });
});

function isProjectorFile(name) {
  return /mmproj/i.test(name) && /\.gguf$/i.test(name);
}

// Strip a trailing quantization token (e.g. Q4_K_M, Q8_0, f16) so that a model and its projector can be
// matched even when they use different quantizations.
function coreName(name) {
  let stem = String(name || '').replace(/\.gguf$/i, '');
  // Projectors are named "mmproj-<model>-<quant>.gguf"; drop the mmproj prefix first.
  stem = stem.replace(/^mmproj[-_]/i, '');
  const parts = stem.split('-');
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    if (/^(q\d|f\d|bf\d|\d+bit)/i.test(last)) parts.pop();
  }
  return parts.join('-');
}

// A vision or OCR model needs its matching projector (mmproj) file. TOTN only pairs files that sit in the
// same model folder as the verified main GGUF, and only when the projector name matches the active model
// name. This stops a leftover projector (e.g. from Qwen2.5-VL) from being attached to an unrelated model
// such as Qwen3.
export async function findProjector(modelPath) {
  let names;
  try { names = await readdir(dirname(modelPath)); } catch { return ''; }
  const modelName = modelPath.split(/[\\/]/).pop();
  const modelCore = coreName(modelName).toLowerCase();
  if (!modelCore) return '';
  const match = names
    .filter(name => name !== modelName && isProjectorFile(name))
    .filter(name => coreName(name).toLowerCase().includes(modelCore))
    .sort((a, b) => a.localeCompare(b))[0];
  return match ? join(dirname(modelPath), match) : '';
}

function contextConfiguration(env) {
  const value = env.TOTN_CTX_SIZE;
  if (value === undefined || value === '') return { contextSize: 16384, contextSource: 'default-first' };
  if (value === '16384') return { contextSize: 16384, contextSource: 'explicit-default' };
  if (value === '8192') return { contextSize: 8192, contextSource: 'recorded-fallback' };
  throw new TypeError('TOTN_CTX_SIZE must be 16384 (first choice) or 8192 (recorded slow/heavy fallback).');
}

async function responseJson(response) {
  if (!response?.ok) return null;
  const text = await response.text();
  if (text.length > 1024 * 1024) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function reportedContext(props) {
  const settings = props.default_generation_settings;
  const hasSlotContext = settings !== null && typeof settings === 'object' && !Array.isArray(settings)
    && Object.hasOwn(settings, 'n_ctx');
  const hasLegacyContext = Object.hasOwn(props, 'n_ctx');
  if (hasSlotContext && hasLegacyContext && settings.n_ctx !== props.n_ctx) {
    fail(409, 'The runtime returned conflicting total and per-slot context values. Restart TOTN with the bundled llama.cpp b13728 runtime.', 'CONTEXT_MISMATCH');
  }
  const value = hasSlotContext ? settings.n_ctx : hasLegacyContext ? props.n_ctx : undefined;
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail(409, 'The runtime did not report a valid per-slot context size. Restart TOTN with the bundled llama.cpp b13728 runtime and the intended TOTN_CTX_SIZE setting.', 'CONTEXT_MISMATCH');
  }
  if (hasSlotContext && props.total_slots !== 1) {
    fail(409, 'The runtime did not confirm one slot with the intended context. Restart TOTN with the bundled llama.cpp b13728 runtime.', 'CONTEXT_MISMATCH');
  }
  return value;
}

export function createModelRuntime({
  library,
  modelsDir,
  serverPath,
  cwd,
  statePath,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  env = process.env,
  port = 4318,
  platform: optionsPlatform = process.platform,
  startupTimeoutMs = 180000,
  stopTimeoutMs = 10000,
  killTimeoutMs = 2000,
  pollMs = 500,
  now = () => new Date(),
  threadCount,
} = {}) {
  if (!library || typeof library.initialize !== 'function') throw new TypeError('A model library is required.');
  if (!modelsDir || !serverPath || !cwd) throw new TypeError('modelsDir, serverPath, and cwd are required.');
  if (typeof fetchImpl !== 'function' || typeof spawnImpl !== 'function') throw new TypeError('fetchImpl and spawnImpl must be functions.');
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid runtime port.');
  for (const [name, value] of [['startupTimeoutMs', startupTimeoutMs], ['stopTimeoutMs', stopTimeoutMs], ['killTimeoutMs', killTimeoutMs], ['pollMs', pollMs]]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive integer.`);
  }
  const { contextSize, contextSource } = contextConfiguration(env);
  const platform = optionsPlatform;
  const platformLabel = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux';
  const arch = process.arch === 'x64' ? 'x64' : process.arch;
  const requestedGpuLayers = Number(env.TOTN_GPU_LAYERS ?? 0);
  if (!Number.isSafeInteger(requestedGpuLayers) || requestedGpuLayers < 0) throw new TypeError('TOTN_GPU_LAYERS must be a non-negative integer.');
  const gpuLayers = requestedGpuLayers;
  const requestedThreads = Number(threadCount ?? env.NUMBER_OF_PROCESSORS ?? cpus().length);
  if (!Number.isSafeInteger(requestedThreads) || requestedThreads < 1) throw new TypeError('The runtime thread count must be a positive integer.');
  const threads = Math.min(8, requestedThreads);
  const runtimeStatePath = statePath || resolve(modelsDir, 'runtime.json');
  const origin = `http://127.0.0.1:${port}`;
  let initialized = false;
  let activeId = DEFAULT_MODEL.id;
  let state = 'stopped';
  let lastError = null;
  let child = null;
  let childExit = null;
  let childError = null;
  let logTail = '';
  let activeProjector = '';
  let transitioning = false;
  let transitionPromise = null;
  let transitionController = null;
  let shutdownPromise = null;
  let shuttingDown = false;

  function activeRecord() {
    try { return library.get(activeId); } catch { return null; }
  }

  function status() {
    const active = activeRecord();
    const message = lastError || (transitioning && state === 'ready' ? 'Checking the selected local model file…'
      : state === 'ready' && active ? `${active.alias} is ready. Inference stays on this computer.`
      : state === 'loading' && active ? `Loading ${active.name} on this computer…`
        : state === 'stopping' ? 'Stopping the local model runtime…'
          : 'Choose an installed local model to load it on this computer.');
    return {
      state, transitioning, activeId: active?.id || activeId, activeModel: active?.alias || '',
      activeName: active?.name || '', contextSize, contextSource, port, threads, gpuLayers,
      vision: Boolean(activeProjector), visionProjector: activeProjector ? activeProjector.split(/[\\/]/).pop() : '',
      runtime: gpuLayers > 0 ? `llama.cpp b13728 ${platformLabel} Vulkan ${arch} (GPU)` : `llama.cpp b13728 ${platformLabel} CPU ${arch}`, localOnly: true, message,
      error: lastError, diagnostic: state === 'error' ? logTail.slice(-2000) : '',
    };
  }

  async function persist() {
    await mkdir(resolve(modelsDir), { recursive: true });
    const temporary = `${runtimeStatePath}.${randomUUID()}.tmp`;
    const value = {
      format: 'totn-model-runtime', version: 1, activeId, contextSize, contextSource,
      updatedAt: now().toISOString(),
    };
    try {
      await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temporary, runtimeStatePath);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async function initialize() {
    if (initialized) return;
    await library.initialize();
    try {
      const saved = JSON.parse(await readFile(runtimeStatePath, 'utf8'));
      if (!saved || saved.format !== 'totn-model-runtime' || saved.version !== 1
        || typeof saved.activeId !== 'string' || ![8192, 16384].includes(saved.contextSize)) {
        fail(500, 'The saved model runtime state is invalid.', 'INVALID_RUNTIME_STATE');
      }
      // Environment is the explicit context override; saved state never silently changes the 16384-first rule.
      activeId = saved.activeId;
      if (!library.get(activeId)) activeId = DEFAULT_MODEL.id;
    } catch (error) {
      if (error.code === 'ENOENT') activeId = DEFAULT_MODEL.id;
      else if (error instanceof ModelError && error.code === 'MODEL_NOT_FOUND') activeId = DEFAULT_MODEL.id;
      else if (error instanceof SyntaxError) fail(500, 'The saved model runtime state is not valid JSON.', 'INVALID_RUNTIME_STATE');
      else throw error;
    }
    initialized = true;
    await persist();
  }

  function assertInitialized() { if (!initialized) fail(409, 'The local model runtime is still opening.', 'RUNTIME_NOT_READY'); }

  function assertActive(alias) {
    assertInitialized();
    if (transitioning) fail(409, 'The local model is changing. Wait for it to finish before starting AI.', 'MODEL_TRANSITION');
    const active = activeRecord();
    if (state !== 'ready' || !active) fail(503, lastError || 'The local model is not ready. Open Library to load it.', 'MODEL_NOT_READY');
    if (typeof alias !== 'string' || alias !== active.alias) {
      fail(409, `The active local model is ${active.alias}. Select it or switch models before starting AI.`, 'MODEL_NOT_ACTIVE');
    }
    return active;
  }

  function appendLog(chunk) {
    logTail = `${logTail}${chunk}`.slice(-32768);
  }

  function running(process) { return process && process.exitCode === null && process.signalCode === null; }
  function waitForExit(process, milliseconds) {
    if (!running(process)) return Promise.resolve(true);
    return new Promise(resolve => {
      const onExit = () => { clearTimeout(timer); resolve(true); };
      const timer = setTimeout(() => { process.off('exit', onExit); resolve(false); }, milliseconds);
      process.once('exit', onExit);
    });
  }

  async function stopChild() {
    const process = child;
    child = null; // An intentional stop must not be mistaken for an unexpected ready-state exit.
    if (!running(process)) return;
    try { process.kill('SIGTERM'); } catch {}
    if (!await waitForExit(process, stopTimeoutMs) && running(process)) {
      try { process.kill('SIGKILL'); } catch {}
      if (!await waitForExit(process, killTimeoutMs) && running(process)) {
        child = process;
        fail(503, 'The previous local model process could not be stopped. Close it explicitly before retrying.', 'RUNTIME_STOP');
      }
    }
  }

  function normalizedPath(value) {
    return typeof value === 'string' ? value.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, '').toLowerCase() : '';
  }

  async function probe(expected, parentSignal, modelPath) {
    const timeout = AbortSignal.timeout(Math.min(3000, pollMs * 4));
    const signal = parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout;
    try {
      const modelsResponse = await fetchImpl(`${origin}/v1/models`, { signal, redirect: 'error', headers: { Accept: 'application/json' } });
      const models = servedModels(await responseJson(modelsResponse));
      if (!models.some(model => model.name === expected.alias)) return false;
      const propsResponse = await fetchImpl(`${origin}/props`, { signal, redirect: 'error', headers: { Accept: 'application/json' } });
      const props = await responseJson(propsResponse);
      verifyLocalServer(props);
      const actualContext = reportedContext(props);
      if (actualContext !== contextSize) {
        fail(409, `The runtime reported context ${actualContext} instead of ${contextSize}. Restart with the intended TOTN_CTX_SIZE setting.`, 'CONTEXT_MISMATCH');
      }
      if (normalizedPath(props.model_path) !== normalizedPath(modelPath)) {
        fail(409, 'The runtime model path does not match the selected file inside TOTN’s model folder. Load it again from Library.', 'MODEL_PATH_MISMATCH');
      }
      return true;
    } catch (error) {
      if (parentSignal?.aborted) throw parentSignal.reason;
      if (error instanceof ModelError) throw error;
      if (error?.status === 400) throw new ModelError(400, error.message, 'REMOTE_MODEL');
      return false;
    }
  }

  async function performActivation(id) {
    const controller = new AbortController();
    transitionController = controller;
    let mutated = false;
    try {
      // Validate the id and full file integrity before disturbing a working runtime. These failures are
      // reported to the caller but leave the current active identity and process unchanged.
      const record = library.get(id);
      if (isProjectorFile(record.relativePath.split('/').pop())) {
        fail(400, 'This file is a vision projector (mmproj). Load the main model in the same folder; TOTN attaches the projector automatically.', 'PROJECTOR_FILE');
      }
      const modelPath = await library.absolutePath(id);
      controller.signal.throwIfAborted();
      const projectorPath = await findProjector(modelPath);
      mutated = true;
      activeId = record.id;
      state = 'loading';
      activeProjector = projectorPath;
      lastError = null;
      logTail = '';
      childExit = null;
      childError = null;
      await persist();
      await stopChild();
      childExit = null;
      childError = null;
      state = 'loading';
      const args = [
        '--model', modelPath, '--alias', record.alias, '--host', '127.0.0.1', '--port', String(port),
        '--ctx-size', String(contextSize), '--parallel', '1', '--threads', String(threads), '--n-gpu-layers', String(gpuLayers), '--jinja', '--no-webui',
        ...(projectorPath ? ['--mmproj', projectorPath] : []),
      ];
      appendLog(`Starting local llama.cpp for ${record.alias} with context ${contextSize}${projectorPath ? ' and vision projector' : ''}.\n`);
      child = spawnImpl(serverPath, args, {
        cwd, env: { ...env }, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const owned = child;
      owned.stdout?.setEncoding?.('utf8');
      owned.stderr?.setEncoding?.('utf8');
      const appendOwnedLog = chunk => { if (child === owned) appendLog(chunk); };
      owned.stdout?.on('data', appendOwnedLog);
      owned.stderr?.on('data', appendOwnedLog);
      owned.once('error', error => {
        // A retired child can emit error/exit after its replacement has started. It must not poison the
        // replacement's global startup state or diagnostic log.
        if (child !== owned) return;
        childError = error;
        appendLog(`${error.message}\n`);
        if (state === 'ready') { state = 'error'; lastError = `The local runtime failed: ${error.message}`.slice(0, 800); }
      });
      owned.once('exit', (code, signal) => {
        if (child !== owned) return;
        childExit = { code, signal };
        appendLog(`Runtime exited (${code ?? signal}).\n`);
        if (state === 'ready') { state = 'error'; lastError = 'The local model process stopped unexpectedly. Retry it from Library.'; }
      });
      const deadline = Date.now() + startupTimeoutMs;
      while (Date.now() < deadline) {
        controller.signal.throwIfAborted();
        if (childError) fail(503, `The local runtime could not start: ${childError.message}`.slice(0, 800), 'RUNTIME_SPAWN');
        if (childExit) fail(503, `The local runtime stopped before loading ${record.alias}. ${logTail.slice(-1200)}`.slice(0, 1600), 'RUNTIME_EXIT');
        if (child !== owned) fail(503, 'The local runtime was replaced during startup.', 'RUNTIME_REPLACED');
        const ready = await probe(record, controller.signal, modelPath);
        // The process can fail while the asynchronous probe is in flight; never mark that child ready.
        if (childError) fail(503, `The local runtime could not start: ${childError.message}`.slice(0, 800), 'RUNTIME_SPAWN');
        if (childExit) fail(503, `The local runtime stopped before loading ${record.alias}. ${logTail.slice(-1200)}`.slice(0, 1600), 'RUNTIME_EXIT');
        if (ready) {
          if (child !== owned) fail(503, 'The local runtime changed during startup.', 'RUNTIME_REPLACED');
          state = 'ready';
          lastError = null;
          appendLog(`${record.alias} is ready.\n`);
          return status();
        }
        await delay(Math.min(pollMs, 150), controller.signal);
      }
      fail(504, `Loading ${record.alias} took too long. Check RAM and try a smaller model or the recorded 8192 fallback.`, 'RUNTIME_TIMEOUT');
    } catch (error) {
      if (!mutated) {
        if (error?.name === 'AbortError') throw new ModelError(499, 'Model loading was cancelled.', 'RUNTIME_CANCELLED');
        if (error instanceof ModelError) throw error;
        throw new ModelError(503, 'The selected local model file could not be verified.', 'RUNTIME_ERROR');
      }
      state = 'error';
      activeProjector = '';
      lastError = error?.status ? error.message : 'The local model could not be loaded.';
      await stopChild();
      if (error?.name === 'AbortError') throw new ModelError(499, 'Model loading was cancelled.', 'RUNTIME_CANCELLED');
      if (error instanceof ModelError) throw error;
      throw new ModelError(503, lastError, 'RUNTIME_ERROR');
    } finally {
      transitionController = null;
    }
  }

  function activate(id) {
    assertInitialized();
    if (shuttingDown) fail(409, 'TOTN is shutting down.', 'RUNTIME_SHUTTING_DOWN');
    if (transitioning) fail(409, 'Another model transition is already in progress.', 'MODEL_TRANSITION');
    transitioning = true;
    transitionPromise = performActivation(id).finally(() => {
      transitioning = false;
      transitionPromise = null;
    });
    return transitionPromise;
  }

  function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    shutdownPromise = (async () => {
      if (!initialized) return;
      transitionController?.abort();
      if (transitionPromise) await transitionPromise.catch(() => {});
      state = 'stopping';
      try { await stopChild(); state = 'stopped'; activeProjector = ''; }
      catch (error) { state = 'error'; lastError = error.message; throw error; }
    })();
    return shutdownPromise;
  }

  return {
    initialize, status, assertActive, activate, shutdown,
    get activeId() { return activeId; },
    get activeAlias() { return activeRecord()?.alias || ''; },
    get transitioning() { return transitioning; },
    get contextSize() { return contextSize; },
    get contextSource() { return contextSource; },
  };
}

export function hasVulkanRuntime() {
  if (process.platform !== 'win32') return false;
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    join(systemRoot, 'System32', 'vulkan-1.dll'),
    join(systemRoot, 'SysWOW64', 'vulkan-1.dll'),
  ];
  return candidates.some(candidate => {
    try { return existsSync(candidate); } catch { return false; }
  });
}

// Pick the llama.cpp server for this platform. Windows uses the bundled Vulkan build when available;
// Linux and macOS use llama-server from llama.cpp/ (or TOTN_LLAMA_DIR) once its runtime is installed.
export function selectLlamaRuntime({ appRoot, env = process.env, platform = process.platform, hasVulkan = hasVulkanRuntime } = {}) {
  if (!appRoot) throw new TypeError('appRoot is required.');
  const root = resolve(appRoot);
  const executable = platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  const overrideDir = env.TOTN_LLAMA_DIR ? resolve(root, env.TOTN_LLAMA_DIR) : '';
  const overrideServer = overrideDir ? resolve(overrideDir, executable) : '';
  const custom = overrideServer && existsSync(overrideServer) ? overrideServer : '';
  const vulkanDir = resolve(root, 'llama.cpp-vulkan');
  const vulkanServer = resolve(vulkanDir, executable);
  const cpuDir = resolve(root, 'llama.cpp');
  const cpuServer = resolve(cpuDir, executable);
  const vulkanAvailable = platform === 'win32' && existsSync(vulkanServer) && hasVulkan();
  const useGpu = vulkanAvailable && env.TOTN_USE_GPU !== '0';
  const serverPath = useGpu ? vulkanServer : custom || cpuServer;
  const cwd = useGpu ? vulkanDir : custom ? dirname(custom) : platform === 'win32' ? root : cpuDir;
  return { serverPath, cwd, useGpu };
}

export async function createDefaultModelRuntime({ appRoot, env = process.env, platform = process.platform, ...options } = {}) {
  if (!appRoot) throw new TypeError('appRoot is required.');
  const root = resolve(appRoot);
  const modelsDir = resolve(root, 'models');
  const library = createModelLibrary({ modelsDir, ...options });
  const selected = selectLlamaRuntime({ appRoot: root, env, platform });

  // Default to offloading all layers when GPU is available and TOTN_GPU_LAYERS is not explicitly set.
  const runtimeEnv = { ...env };
  if (selected.useGpu && (env.TOTN_GPU_LAYERS === undefined || env.TOTN_GPU_LAYERS === '')) {
    runtimeEnv.TOTN_GPU_LAYERS = '99';
  }
  if (!selected.useGpu) runtimeEnv.TOTN_GPU_LAYERS = '0';

  const runtime = createModelRuntime({
    library, modelsDir, cwd: selected.cwd, serverPath: selected.serverPath,
    statePath: resolve(modelsDir, 'runtime.json'), env: runtimeEnv, platform, ...options,
  });
  await runtime.initialize();
  return { library, runtime };
}
