import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_MODEL, ModelError } from './model-library.mjs';
import { createModelRuntime, createDefaultModelRuntime, hasVulkanRuntime, selectLlamaRuntime } from './model-runtime.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const digest = value => createHash('sha256').update(value).digest('hex');

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.killCalls = [];
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.stdout.setEncoding = () => {};
    this.stderr.setEncoding = () => {};
  }
  kill(signal = 'SIGTERM') {
    this.killCalls.push(signal);
    if (this.exitCode === null && this.signalCode === null) {
      this.signalCode = signal;
      queueMicrotask(() => this.emit('exit', null, signal));
    }
    return true;
  }
  exit(code = 1) {
    this.exitCode = code;
    this.signalCode = null;
    this.emit('exit', code, null);
  }
}

async function setup(t, { env = {}, startupTimeoutMs = 250, pollMs = 5, stopTimeoutMs = 20, killTimeoutMs = 20, threadCount = 4 } = {}) {
  const modelsDir = await mkdtemp(join(tmpdir(), 'totn-model-runtime-'));
  t.after(() => rm(modelsDir, { recursive: true, force: true }));
  const bytes = Buffer.alloc(32, 7);
  bytes.write('GGUF', 0);
  bytes.writeUInt32LE(3, 4);
  await writeFile(join(modelsDir, 'default.gguf'), bytes);
  await writeFile(join(modelsDir, 'second.gguf'), bytes);
  const records = [
    { ...DEFAULT_MODEL, relativePath: 'default.gguf', size: bytes.length, sha256: digest(bytes) },
    { ...DEFAULT_MODEL, id: 'second', alias: 'second-model', name: 'Second model', relativePath: 'second.gguf', size: bytes.length, sha256: digest(bytes), source: 'import', default: false },
  ];
  const library = {
    initialize: async () => {},
    get(id) {
      const value = records.find(item => item.id === id);
      if (!value) throw new ModelError(404, 'Missing fixture model.', 'MODEL_NOT_FOUND');
      return value;
    },
    absolutePath: async id => join(modelsDir, library.get(id).relativePath),
  };
  const calls = [];
  const children = [];
  const control = {
    gate: null, offline: false, remote: false, wrongFile: false, wrongContext: false,
    missingContext: false, invalidContext: false, wrongSlots: false, conflictingContext: false,
    legacyContext: false, spawnError: false, exitEarly: false,
  };
  let current = { alias: DEFAULT_MODEL.alias, file: 'default.gguf', model: join(modelsDir, 'default.gguf'), context: 16384 };
  const spawnImpl = (serverPath, args, options) => {
    const child = new FakeChild();
    current = {
      alias: args[args.indexOf('--alias') + 1],
      file: args[args.indexOf('--model') + 1].split(/[\\/]/).pop(),
      model: args[args.indexOf('--model') + 1],
      context: Number(args[args.indexOf('--ctx-size') + 1]),
    };
    calls.push({ serverPath, args, options, child });
    children.push(child);
    if (control.spawnError) queueMicrotask(() => child.emit('error', new Error('fixture spawn ENOENT')));
    if (control.exitEarly) queueMicrotask(() => { child.stderr.emit('data', 'fixture load failed\n'); child.exit(2); });
    return child;
  };
  const fetchImpl = async (input, options = {}) => {
    const url = String(input);
    if (control.gate) {
      await new Promise((resolve, reject) => {
        control.gate.then(resolve, reject);
        options.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    }
    if (control.offline) throw new TypeError('fixture offline');
    if (url.endsWith('/v1/models')) {
      return Response.json({ object: 'list', data: [{ id: current.alias, object: 'model', owned_by: 'llamacpp', meta: { size: 32, n_params: 1 } }] });
    }
    if (url.endsWith('/props')) {
      const context = control.wrongContext ? current.context / 2 : current.context;
      const props = {
        model_path: control.remote ? 'https://example.invalid/remote.gguf' : control.wrongFile ? join(modelsDir, 'wrong.gguf') : current.model,
        modalities: { vision: false, audio: false }, build_info: 'b6096-fixture',
      };
      if (control.legacyContext) {
        props.n_ctx = context;
      } else {
        props.total_slots = control.wrongSlots ? 2 : 1;
        props.default_generation_settings = {
          id: 0,
          n_ctx: control.missingContext ? undefined : control.invalidContext ? String(context) : context,
          params: {},
        };
        if (control.conflictingContext) props.n_ctx = context / 2;
      }
      return Response.json(props);
    }
    throw new Error(`Unexpected probe URL: ${url}`);
  };
  const statePath = join(modelsDir, 'runtime.json');
  async function build(overrides = {}) {
    const runtime = createModelRuntime({
      library, modelsDir, cwd: modelsDir, serverPath: join(modelsDir, 'llama-server.exe'), statePath,
      fetchImpl, spawnImpl, env, startupTimeoutMs, stopTimeoutMs, killTimeoutMs, pollMs, threadCount,
      now: () => new Date('2026-12-18T12:00:00.000Z'), ...overrides,
    });
    await runtime.initialize();
    return runtime;
  }
  const runtime = await build();
  return { runtime, build, library, modelsDir, statePath, calls, children, control };
}

test('activation spawns one loopback runtime with the selected local file and exact context arguments', async t => {
  const { runtime, calls, children, statePath } = await setup(t);
  assert.equal(runtime.status().state, 'stopped');
  assert.equal(runtime.status().contextSize, 16384);
  assert.equal(runtime.status().contextSource, 'default-first');
  const result = await runtime.activate('second');
  assert.equal(result.state, 'ready');
  assert.equal(result.activeModel, 'second-model');
  assert.equal(calls.length, 1);
  const { serverPath, args, options } = calls[0];
  assert.match(serverPath, /llama-server\.exe$/);
  assert.equal(args[args.indexOf('--model') + 1].endsWith('second.gguf'), true);
  assert.equal(args[args.indexOf('--alias') + 1], 'second-model');
  assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
  assert.equal(args[args.indexOf('--port') + 1], '4318');
  assert.equal(args[args.indexOf('--ctx-size') + 1], '16384');
  assert.equal(args[args.indexOf('--parallel') + 1], '1');
  assert.equal(args[args.indexOf('--threads') + 1], '4');
  assert.ok(args.includes('--jinja') && args.includes('--no-webui'));
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  assert.equal(runtime.assertActive('second-model').id, 'second');
  assert.throws(() => runtime.assertActive(DEFAULT_MODEL.alias), error => error.code === 'MODEL_NOT_ACTIVE');
  const saved = JSON.parse(await readFile(statePath, 'utf8'));
  assert.equal(saved.activeId, 'second');
  assert.equal(saved.contextSize, 16384);
  await runtime.shutdown();
  assert.equal(runtime.status().state, 'stopped');
  assert.ok(children[0].killCalls.includes('SIGTERM'));
});

test('a matching mmproj file is attached as --mmproj and reported as vision', async t => {
  const { runtime, modelsDir, calls } = await setup(t);
  await writeFile(join(modelsDir, 'mmproj-second-f16.gguf'), Buffer.from('GGUF'));
  const result = await runtime.activate('second');
  assert.equal(result.vision, true);
  assert.equal(result.visionProjector, 'mmproj-second-f16.gguf');
  const args = calls[0].args;
  assert.equal(args[args.indexOf('--mmproj') + 1].endsWith('mmproj-second-f16.gguf'), true);
  await runtime.shutdown();
  assert.equal(runtime.status().vision, false);
});

test('8192 is explicit recorded fallback and other context values are refused', async t => {
  const fallback = await setup(t, { env: { TOTN_CTX_SIZE: '8192' } });
  assert.equal(fallback.runtime.status().contextSource, 'recorded-fallback');
  fallback.control.legacyContext = true; // Older top-level responses remain supported without relaxing b6096 checks.
  await fallback.runtime.activate(DEFAULT_MODEL.id);
  const args = fallback.calls[0].args;
  assert.equal(args[args.indexOf('--ctx-size') + 1], '8192');
  await fallback.runtime.shutdown();
  await assert.rejects(setup(t, { env: { TOTN_CTX_SIZE: '4096' } }), /16384.*8192/);
});

test('model transitions exclude AI authorization and concurrent switches', async t => {
  const { runtime, control } = await setup(t);
  let release;
  control.gate = new Promise(resolve => { release = resolve; });
  const loading = runtime.activate('second');
  await pause(10);
  assert.equal(runtime.transitioning, true);
  assert.throws(() => runtime.assertActive('second-model'), error => error.code === 'MODEL_TRANSITION');
  assert.throws(() => runtime.activate(DEFAULT_MODEL.id), error => error.code === 'MODEL_TRANSITION');
  control.gate = null;
  release();
  const result = await loading;
  assert.equal(result.state, 'ready');
  assert.equal(runtime.transitioning, false);
  await runtime.shutdown();
});

test('shutdown cancels a pending load and cleans up its child', async t => {
  const { runtime, control, children } = await setup(t);
  control.gate = new Promise(() => {});
  const loading = runtime.activate('second');
  await pause(10);
  await runtime.shutdown();
  await assert.rejects(loading, error => error.code === 'RUNTIME_CANCELLED');
  assert.equal(runtime.status().state, 'stopped');
  assert.ok(children[0].killCalls.includes('SIGTERM'));
});

test('spawn failures and early process exits become visible runtime errors', async t => {
  const spawned = await setup(t);
  spawned.control.spawnError = true;
  await assert.rejects(spawned.runtime.activate('second'), error => error.code === 'RUNTIME_SPAWN');
  assert.equal(spawned.runtime.status().state, 'error');
  assert.match(spawned.runtime.status().error, /fixture spawn ENOENT/);

  const exited = await setup(t);
  exited.control.exitEarly = true;
  exited.control.offline = true;
  await assert.rejects(exited.runtime.activate('second'), error => error.code === 'RUNTIME_EXIT');
  assert.match(exited.runtime.status().diagnostic, /fixture load failed/);
});

test('readiness timeout and remote model paths fail closed', async t => {
  const timeout = await setup(t, { startupTimeoutMs: 35, pollMs: 5 });
  timeout.control.offline = true;
  await assert.rejects(timeout.runtime.activate('second'), error => error.code === 'RUNTIME_TIMEOUT');
  assert.equal(timeout.runtime.status().state, 'error');

  const remote = await setup(t);
  remote.control.remote = true;
  await assert.rejects(remote.runtime.activate('second'), error => error.code === 'REMOTE_MODEL');
  assert.equal(remote.runtime.status().state, 'error');
});

test('a different path or invalid, missing, conflicting, and multi-slot context never becomes ready', async t => {
  const wrongPath = await setup(t);
  wrongPath.control.wrongFile = true;
  await assert.rejects(wrongPath.runtime.activate('second'), error => error.code === 'MODEL_PATH_MISMATCH');
  assert.equal(wrongPath.runtime.status().state, 'error');

  const wrongContext = await setup(t);
  wrongContext.control.wrongContext = true;
  await assert.rejects(wrongContext.runtime.activate('second'), error => error.code === 'CONTEXT_MISMATCH');
  assert.match(wrongContext.runtime.status().error, /context/);

  for (const [flag, pattern] of [
    ['missingContext', /valid per-slot context/],
    ['invalidContext', /valid per-slot context/],
    ['wrongSlots', /one slot/],
    ['conflictingContext', /conflicting total and per-slot context/],
  ]) {
    const fixture = await setup(t);
    fixture.control[flag] = true;
    await assert.rejects(fixture.runtime.activate('second'), error => {
      assert.equal(error.code, 'CONTEXT_MISMATCH');
      assert.match(error.message, pattern);
      return true;
    });
    assert.equal(fixture.runtime.status().state, 'error');
  }
});

test('unexpected ready-state exits are visible and repeated shutdown is idempotent', async t => {
  const fixture = await setup(t);
  await fixture.runtime.activate('second');
  fixture.children[0].exit(1);
  await pause(0);
  assert.equal(fixture.runtime.status().state, 'error');
  assert.match(fixture.runtime.status().error, /stopped unexpectedly/);
  assert.throws(() => fixture.runtime.assertActive('second-model'), error => error.code === 'MODEL_NOT_READY');

  const repeated = await setup(t);
  await repeated.runtime.activate('second');
  await Promise.all([repeated.runtime.shutdown(), repeated.runtime.shutdown()]);
  assert.equal(repeated.children[0].killCalls.filter(signal => signal === 'SIGTERM').length, 1);
  assert.throws(() => repeated.runtime.activate('one'), error => error.code === 'RUNTIME_SHUTTING_DOWN');
});

test('invalid thread counts and an unstoppable child fail explicitly', async t => {
  await assert.rejects(setup(t, { threadCount: 2.5 }), /positive integer/);
  const fixture = await setup(t, { stopTimeoutMs: 5, killTimeoutMs: 5 });
  await fixture.runtime.activate('second');
  fixture.children[0].kill = () => true;
  await assert.rejects(fixture.runtime.shutdown(), error => error.code === 'RUNTIME_STOP');
  assert.equal(fixture.runtime.status().state, 'error');
});

test('saved active identity is restored, missing identities fall back safely, and corrupt state is rejected', async t => {
  const fixture = await setup(t);
  await fixture.runtime.activate('second');
  await fixture.runtime.shutdown();
  const restored = await fixture.build();
  assert.equal(restored.status().activeId, 'second');
  assert.equal(restored.status().state, 'stopped');
  await restored.shutdown();

  await writeFile(fixture.statePath, JSON.stringify({ format: 'totn-model-runtime', version: 1, activeId: 'missing', contextSize: 16384 }));
  const fallback = await fixture.build();
  assert.equal(fallback.status().activeId, DEFAULT_MODEL.id);
  await fallback.shutdown();

  await writeFile(fixture.statePath, '{');
  await assert.rejects(fixture.build(), error => error.code === 'INVALID_RUNTIME_STATE');
});

test('an invalid model id does not leave the runtime stuck in transition or disturb a ready model', async t => {
  const stopped = await setup(t);
  await assert.rejects(stopped.runtime.activate('missing'), error => error.code === 'MODEL_NOT_FOUND');
  assert.equal(stopped.runtime.transitioning, false);
  assert.equal(stopped.runtime.status().state, 'stopped');
  assert.equal(stopped.runtime.status().activeId, DEFAULT_MODEL.id);
  const result = await stopped.runtime.activate(DEFAULT_MODEL.id);
  assert.equal(result.state, 'ready');
  await stopped.runtime.shutdown();

  const ready = await setup(t);
  await ready.runtime.activate('second');
  const before = ready.runtime.status();
  await assert.rejects(ready.runtime.activate('missing'), error => error.code === 'MODEL_NOT_FOUND');
  assert.deepEqual(ready.runtime.status(), before);
  assert.equal(ready.runtime.assertActive('second-model').id, 'second');
  assert.equal(ready.calls.length, 1, 'an unknown id never spawns or stops a process');
  await ready.runtime.shutdown();
});

test('a failed preflight integrity check leaves the current ready runtime untouched', async t => {
  const fixture = await setup(t);
  await fixture.runtime.activate('second');
  const before = fixture.runtime.status();
  fixture.library.absolutePath = async () => { throw new ModelError(409, 'Fixture SHA-256 mismatch.', 'MODEL_CHANGED'); };
  await assert.rejects(fixture.runtime.activate(DEFAULT_MODEL.id), error => error.code === 'MODEL_CHANGED');
  assert.deepEqual(fixture.runtime.status(), before);
  assert.equal(fixture.runtime.assertActive('second-model').id, 'second');
  assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.children[0].killCalls.length, 0);
  await fixture.runtime.shutdown();
});

test('a ready-to-ready switch ignores retired child exit, error, and log events', async t => {
  const fixture = await setup(t);
  await fixture.runtime.activate('second');
  const switched = await fixture.runtime.activate(DEFAULT_MODEL.id);
  assert.equal(switched.state, 'ready');
  assert.equal(switched.activeModel, DEFAULT_MODEL.alias);
  assert.equal(fixture.calls.length, 2);
  fixture.children[0].emit('error', new Error('late retired-child error'));
  fixture.children[0].stderr.emit('data', 'late retired-child log\n');
  assert.equal(fixture.runtime.status().state, 'ready');
  assert.equal(fixture.runtime.status().activeModel, DEFAULT_MODEL.alias);
  fixture.children[1].exit(3);
  assert.equal(fixture.runtime.status().state, 'error');
  assert.doesNotMatch(fixture.runtime.status().diagnostic, /late retired-child/);
  await fixture.runtime.shutdown();
});

test('shutdown during file preflight cancels before any replacement process spawns', async t => {
  const fixture = await setup(t);
  const absolutePath = fixture.library.absolutePath;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  fixture.library.absolutePath = async id => { await gate; return absolutePath(id); };
  const loading = fixture.runtime.activate('second');
  await pause(10);
  const shuttingDown = fixture.runtime.shutdown();
  release();
  await assert.rejects(loading, error => error.code === 'RUNTIME_CANCELLED');
  await shuttingDown;
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.runtime.status().state, 'stopped');
});

test('selectLlamaRuntime uses llama-server for Linux and macOS and respects TOTN_LLAMA_DIR', async (t) => {
  const appRoot = await mkdtemp(join(tmpdir(), 'totn-llama-select-'));
  t.after(() => rm(appRoot, { recursive: true, force: true }));
  const linux = selectLlamaRuntime({ appRoot, env: {}, platform: 'linux' });
  assert.equal(linux.serverPath, join(appRoot, 'llama.cpp', 'llama-server'));
  assert.equal(linux.cwd, join(appRoot, 'llama.cpp'));
  assert.equal(linux.useGpu, false);
  const mac = selectLlamaRuntime({ appRoot, env: {}, platform: 'darwin' });
  assert.equal(mac.serverPath, join(appRoot, 'llama.cpp', 'llama-server'));
  assert.equal(mac.useGpu, false);
  const customDir = join(appRoot, 'custom-llama');
  await (await import('node:fs/promises')).mkdir(customDir, { recursive: true });
  await writeFile(join(customDir, 'llama-server'), 'fixture');
  const custom = selectLlamaRuntime({ appRoot, env: { TOTN_LLAMA_DIR: customDir }, platform: 'linux' });
  assert.equal(custom.serverPath, join(customDir, 'llama-server'));
  assert.equal(custom.cwd, customDir);
});

test('hasVulkanRuntime returns true when vulkan-1.dll exists on this PC', { skip: !hasVulkanRuntime() }, () => {
  // On this Windows PC the Vulkan runtime is installed.
  assert.equal(hasVulkanRuntime(), true);
});

test('createDefaultModelRuntime selects the Vulkan build when available', { skip: !hasVulkanRuntime() || !existsSync('llama.cpp-vulkan/llama-server.exe') }, async (t) => {
  const { resolve } = await import('node:path');
  const appRoot = resolve('.');
  const { runtime } = await createDefaultModelRuntime({ appRoot, env: { ...process.env } });
  t.after(() => runtime.shutdown());
  const status = runtime.status();
  assert.equal(status.gpuLayers, 99);
  assert.match(status.runtime, /Vulkan/);
});

test('createDefaultModelRuntime falls back to CPU build when TOTN_USE_GPU=0', async (t) => {
  const { resolve } = await import('node:path');
  const appRoot = resolve('.');
  const { runtime } = await createDefaultModelRuntime({ appRoot, env: { ...process.env, TOTN_USE_GPU: '0', TOTN_GPU_LAYERS: '20' } });
  t.after(() => runtime.shutdown());
  const status = runtime.status();
  assert.equal(status.gpuLayers, 0);
  assert.match(status.runtime, /CPU/);
});
