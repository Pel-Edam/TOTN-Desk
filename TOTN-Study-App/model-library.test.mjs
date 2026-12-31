import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelLibrary, DEFAULT_MODEL, estimateModelFit } from './model-library.mjs';

const GiB = 1024 ** 3;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function gguf(fill = 0x54) {
  const bytes = Buffer.alloc(32, fill);
  bytes.write('GGUF', 0, 'ascii');
  bytes.writeUInt32LE(3, 4);
  return bytes;
}

async function fixture(t, fetchImpl = async () => { throw new Error('Unexpected fetch'); }, options = {}) {
  const modelsDir = await mkdtemp(join(tmpdir(), 'totn-model-library-'));
  t.after(() => rm(modelsDir, { recursive: true, force: true }));
  const library = createModelLibrary({
    modelsDir,
    fetchImpl,
    memoryInfo: () => ({ total: 16 * GiB, free: 12 * GiB }),
    statfsImpl: async () => ({ bavail: 10_000_000, bsize: 4096 }),
    now: () => new Date('2026-12-18T12:00:00.000Z'),
    idFactory: randomUUID,
    ...options,
  });
  await library.initialize();
  return { library, modelsDir };
}

function catalogFetch(bytes, expectedSha = sha256(bytes), overrides = {}) {
  const calls = [];
  const fetchImpl = async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, options });
    if (url.includes('/tree/')) {
      return Response.json([
        { type: 'file', path: 'README.md', size: 20 },
        { type: 'file', path: 'fixture.gguf', size: overrides.size || bytes.length, lfs: { oid: expectedSha } },
        { type: 'directory', path: 'nested.gguf', size: 100 },
      ]);
    }
    if (url.includes('/resolve/')) {
      if (overrides.redirect) return new Response(null, { status: 302, headers: { Location: overrides.redirect } });
      if (overrides.stream) return overrides.stream(options.signal);
      return new Response(bytes, { status: 200, headers: { 'Content-Length': String(overrides.declaredSize ?? bytes.length) } });
    }
    if (url.includes('/api/models?')) {
      return Response.json([{ id: 'owner/repo', modelId: 'owner/repo', author: 'owner', tags: ['gguf'], downloads: 12, likes: 3, gated: false }]);
    }
    if (url.includes('/api/models/owner/repo')) {
      return Response.json({ id: 'owner/repo', modelId: 'owner/repo', author: 'owner', tags: ['gguf'], gated: false });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { fetchImpl, calls };
}

async function partialFiles(root) {
  const names = await readdir(root, { recursive: true });
  return names.filter(name => String(name).includes('.part-'));
}

async function transactionTemps(root) {
  const names = await readdir(root, { recursive: true });
  return names.filter(name => /\.part-|\.tmp$|\.remove-/.test(String(name)));
}

test('fit estimates are conservative and identify unknown or excessive memory', () => {
  assert.equal(estimateModelFit(DEFAULT_MODEL.size, { total: 16 * GiB, free: 12 * GiB }).label, 'Likely fits');
  assert.equal(estimateModelFit(DEFAULT_MODEL.size, { total: 8 * GiB, free: 2 * GiB }).label, 'May be slow');
  assert.equal(estimateModelFit(20 * GiB, { total: 16 * GiB, free: 12 * GiB }).label, 'Likely too large');
  assert.equal(estimateModelFit(1 * GiB, { total: 0, free: 0 }).label, 'Fit unknown');
  assert.equal(estimateModelFit(-1, { total: 16 * GiB, free: 12 * GiB }).label, 'Fit unknown');
});

test('initialization protects the default and list reports a missing file without blocking other models', async t => {
  const { library } = await fixture(t);
  const models = await library.list();
  assert.equal(models.length, 1);
  assert.equal(models[0].id, DEFAULT_MODEL.id);
  assert.equal(models[0].alias, DEFAULT_MODEL.alias);
  assert.equal(models[0].size, 2497280736);
  assert.equal(models[0].sha256, DEFAULT_MODEL.sha256);
  assert.equal(models[0].available, false);
  assert.equal(models[0].default, true);
  await assert.rejects(library.remove(DEFAULT_MODEL.id), error => error.code === 'DEFAULT_PROTECTED');
});

test('list marks a model as vision when a projector file is present in the same folder', async t => {
  const { library } = await fixture(t);
  const mainBytes = gguf(0x54);
  const projectorBytes = gguf(0x55);
  const chunked = bytes => (async function* () { yield bytes; })();
  const main = await library.importStream({ name: 'vision-main.gguf', expectedSize: mainBytes.length, chunks: chunked(mainBytes) });
  const projector = await library.importStream({ name: 'mmproj-vision-main.gguf', expectedSize: projectorBytes.length, chunks: chunked(projectorBytes) });
  let models = await library.list();
  assert.equal(models.find(model => model.id === main.id).vision, true);
  assert.equal(models.find(model => model.id === projector.id).projector, true);
  assert.equal(models.find(model => model.id === projector.id).vision, false);
  await library.remove(projector.id);
  models = await library.list();
  assert.equal(models.find(model => model.id === main.id).vision, false);
});

test('list attaches benchmark results only when the recorded file hash and size match', async t => {
  const { library, modelsDir } = await fixture(t);
  const bytes = gguf(0x57);
  const chunked = (async function* () { yield bytes; })();
  const imported = await library.importStream({ name: 'bench.gguf', expectedSize: bytes.length, chunks: chunked });
  const data = {
    format: 'totn-model-benchmarks', version: 1,
    results: { [imported.id]: { sha256: sha256(bytes), size: bytes.length, tokensPerSecond: 10.4, timeToFirstTokenMs: 450, peakRamMb: 4096, measuredAt: '2026-12-27T00:00:00.000Z' } },
  };
  await writeFile(join(modelsDir, 'benchmarks.json'), JSON.stringify(data));
  let model = (await library.list()).find(item => item.id === imported.id);
  assert.equal(model.benchmark.tokensPerSecond, 10.4);
  assert.equal(model.benchmark.timeToFirstTokenMs, 450);
  data.results[imported.id].sha256 = sha256(gguf(0x58));
  await writeFile(join(modelsDir, 'benchmarks.json'), JSON.stringify(data));
  model = (await library.list()).find(item => item.id === imported.id);
  assert.equal(model.benchmark, null);
});

test('repeat model loading reuses a verified hash only while the file is unchanged', async t => {
  let hashCalls = 0;
  const { library } = await fixture(t, async () => { throw new Error('no fetch'); }, {
    hashFileImpl: async path => { hashCalls++; return sha256(await readFile(path)); },
  });
  const bytes = gguf(0x59);
  const chunked = (async function* () { yield bytes; })();
  const imported = await library.importStream({ name: 'repeat.gguf', expectedSize: bytes.length, chunks: chunked });
  const path = await library.absolutePath(imported.id);
  assert.equal(await library.absolutePath(imported.id), path);
  assert.equal(hashCalls, 1, 'unchanged file reuses the verified hash in this session');
  const changed = Buffer.from(bytes);
  changed[20] ^= 0xff;
  await writeFile(path, changed);
  await utimes(path, new Date(), new Date(Date.now() + 2000));
  await assert.rejects(library.absolutePath(imported.id), error => error.code === 'MODEL_CHANGED');
  assert.equal(hashCalls, 2, 'changed file is hashed again');
});

test('download progress reports speed and an estimated time left', async t => {
  const bytes = Buffer.concat([gguf(0x54), Buffer.alloc(32, 0x55)]);
  let nowMs = Date.parse('2026-12-18T12:00:00.000Z');
  let streamController = null;
  const fetchImpl = async input => {
    const url = String(input);
    if (url.includes('/tree/')) {
      return Response.json([{ type: 'file', path: 'fixture.gguf', size: bytes.length, lfs: { oid: sha256(bytes) } }]);
    }
    if (url.includes('/resolve/')) {
      const stream = new ReadableStream({ start(controller) { streamController = controller; } });
      return new Response(stream, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const { library } = await fixture(t, fetchImpl, { now: () => { nowMs += 500; return new Date(nowMs); } });
  const started = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf', revision: 'main' });
  for (let index = 0; index < 100 && !streamController; index++) await pause(5);
  assert.ok(streamController, 'download stream started');
  streamController.enqueue(bytes.subarray(0, 16));
  await pause(15);
  streamController.enqueue(bytes.subarray(16, 32));
  for (let index = 0; index < 100; index++) {
    if (library.getDownload(started.id).received === 32) break;
    await pause(5);
  }
  const mid = library.getDownload(started.id);
  assert.ok(mid.bytesPerSecond > 0, JSON.stringify(mid));
  assert.ok(mid.etaSeconds >= 1, JSON.stringify(mid));
  streamController.enqueue(bytes.subarray(32));
  streamController.close();
  const finished = await library.waitForDownload(started.id);
  assert.equal(finished.state, 'complete', finished.error);
  assert.ok(finished.bytesPerSecond > 0);
  assert.equal(finished.etaSeconds, 0);
});

test('metadata path traversal and default-identity tampering are rejected', async t => {
  const modelsDir = await mkdtemp(join(tmpdir(), 'totn-model-metadata-'));
  t.after(() => rm(modelsDir, { recursive: true, force: true }));
  const base = {
    id: 'import-one', alias: 'import-one', name: 'Import one', relativePath: '../outside.gguf',
    size: 32, sha256: sha256(gguf()), source: 'import', default: false, origin: null, addedAt: new Date().toISOString(),
  };
  await writeFile(join(modelsDir, 'library.json'), JSON.stringify({ format: 'totn-model-library', version: 1, models: [base] }));
  const library = createModelLibrary({ modelsDir, fetchImpl: async () => { throw new Error('no fetch'); } });
  await assert.rejects(library.initialize(), error => error.code === 'INVALID_LIBRARY');

  const tamperedDir = await mkdtemp(join(tmpdir(), 'totn-model-tampered-'));
  t.after(() => rm(tamperedDir, { recursive: true, force: true }));
  const tampered = { ...DEFAULT_MODEL, size: 32, sha256: sha256(gguf()) };
  await writeFile(join(tamperedDir, 'library.json'), JSON.stringify({ format: 'totn-model-library', version: 1, models: [tampered] }));
  const second = createModelLibrary({ modelsDir: tamperedDir, fetchImpl: async () => { throw new Error('no fetch'); } });
  await assert.rejects(second.initialize(), error => error.code === 'INVALID_LIBRARY');
});

test('Hub search returns curated repositories, filters search results, and lists only GGUF files', async t => {
  const bytes = gguf();
  const { fetchImpl, calls } = catalogFetch(bytes);
  const { library } = await fixture(t, fetchImpl);
  const curated = await library.searchHub('');
  assert.equal(curated.length, 4);
  assert.ok(curated.every(item => item.curated && item.repo.includes('/')));
  const found = await library.searchHub('fixture');
  assert.equal(found.length, 1);
  assert.equal(found[0].repo, 'owner/repo');
  const direct = await library.searchHub('owner/repo');
  assert.equal(direct[0].repo, 'owner/repo');
  const files = await library.hubFiles('owner/repo');
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'fixture.gguf');
  assert.equal(files[0].size, bytes.length);
  assert.equal(files[0].sha256, sha256(bytes));
  assert.ok(calls.every(call => {
    const url = new URL(call.url);
    return url.protocol === 'https:' && (url.hostname === 'huggingface.co' || url.hostname.endsWith('.huggingface.co'));
  }));
  await assert.rejects(library.hubFiles('../bad'), error => error.code === 'INVALID_REPOSITORY');
});

test('catalog search and file lists fall back to a saved offline copy and persist it', async t => {
  const bytes = gguf();
  let offline = false;
  const online = catalogFetch(bytes).fetchImpl;
  const fetchImpl = async (input, options) => {
    if (offline) return new Response('not found', { status: 404 });
    return online(input, options);
  };
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const found = await library.searchHubResult('fixture');
  assert.equal(found.cached, false);
  assert.equal(found.repositories[0].repo, 'owner/repo');
  const files = await library.hubFilesResult('owner/repo');
  assert.equal(files.cached, false);
  assert.equal(files.files[0].path, 'fixture.gguf');
  const saved = JSON.parse(await readFile(join(modelsDir, 'catalog-cache.json'), 'utf8'));
  assert.equal(saved.format, 'totn-catalog-cache');
  assert.equal(saved.version, 1);

  offline = true;
  const offlineSearch = await library.searchHubResult('fixture');
  assert.equal(offlineSearch.cached, true);
  assert.equal(offlineSearch.cachedAt, '2026-12-18T12:00:00.000Z');
  assert.equal(offlineSearch.repositories[0].repo, 'owner/repo');
  const offlineFiles = await library.hubFilesResult('owner/repo');
  assert.equal(offlineFiles.cached, true);
  assert.equal(offlineFiles.files[0].sha256, sha256(bytes));
  await assert.rejects(library.searchHubResult('never-cached'), error => error.code === 'CATALOG_ERROR');

  const second = createModelLibrary({
    modelsDir, fetchImpl: async () => new Response('not found', { status: 404 }),
    memoryInfo: () => ({ total: 16 * GiB, free: 12 * GiB }),
    statfsImpl: async () => ({ bavail: 10_000_000, bsize: 4096 }),
    now: () => new Date('2026-12-19T12:00:00.000Z'),
  });
  await second.initialize();
  const persisted = await second.searchHubResult('fixture');
  assert.equal(persisted.cached, true);
  assert.equal(persisted.cachedAt, '2026-12-18T12:00:00.000Z');
  assert.equal(persisted.repositories[0].repo, 'owner/repo');
});

test('a verified download is atomic, progress reaches 100%, and an identical retry deduplicates', async t => {
  const bytes = gguf();
  const { fetchImpl } = catalogFetch(bytes);
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const spec = { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main' };
  const first = library.startDownload(spec);
  assert.ok(['checking', 'downloading'].includes(first.state));
  const completed = await library.waitForDownload(first.id);
  assert.equal(completed.state, 'complete', completed.error);
  assert.equal(completed.percent, 100);
  assert.equal(completed.received, bytes.length);
  assert.ok(completed.modelId);
  const stored = await readFile(join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf'));
  assert.deepEqual(stored, bytes);
  const models = await library.list();
  assert.equal(models.length, 2);
  assert.equal(models[1].source, 'download');
  assert.equal(models[1].sha256, sha256(bytes));
  assert.deepEqual(models[1].origin, { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main' });
  assert.deepEqual(await partialFiles(modelsDir), []);

  const second = library.startDownload(spec);
  const duplicate = await library.waitForDownload(second.id);
  assert.equal(duplicate.state, 'complete', duplicate.error);
  assert.equal(duplicate.modelId, completed.modelId);
  assert.match(duplicate.message, /already/);
  assert.equal((await library.list()).length, 2);
});

test('a SHA-256 mismatch removes the partial download and never registers the model', async t => {
  const bytes = gguf();
  const { fetchImpl } = catalogFetch(bytes, '0'.repeat(64));
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'error');
  assert.match(result.error, /SHA-256/);
  assert.equal((await library.list()).length, 1);
  assert.deepEqual(await partialFiles(modelsDir), []);
  await assert.rejects(stat(join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf')), { code: 'ENOENT' });
});

test('cancelling an active download aborts the stream and keeps its partial file for resume', async t => {
  const bytes = gguf();
  const { fetchImpl } = catalogFetch(bytes, sha256(bytes), {
    stream: signal => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 8));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }), { headers: { 'Content-Length': String(bytes.length) } }),
  });
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  for (let index = 0; index < 100 && library.getDownload(job.id).received === 0; index++) await pause(5);
  assert.ok(library.getDownload(job.id).received > 0);
  const cancelling = library.cancelDownload(job.id);
  assert.equal(cancelling.state, 'cancelling');
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'cancelled');
  assert.match(result.message, /resume/);
  const allFiles = await readdir(modelsDir, { recursive: true });
  assert.ok(allFiles.some(name => String(name).endsWith('.part')), 'partial file kept for resume');
  assert.equal((await library.list()).length, 1);
});

test('unapproved download redirects are refused before any file is written', async t => {
  const bytes = gguf();
  const { fetchImpl, calls } = catalogFetch(bytes, sha256(bytes), { redirect: 'http://169.254.169.254/latest/meta-data' });
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'error');
  assert.match(result.error, /approved Hugging Face HTTPS endpoints/);
  assert.ok(calls.every(call => !call.url.includes('169.254.169.254')));
  assert.deepEqual(await partialFiles(modelsDir), []);
});

test('arbitrary HF subdomains and unapproved S3 bucket hosts are not trusted by suffix', async t => {
  const bytes = gguf();
  for (const host of ['unapproved.hf.co', 'bucket.s3.us-east-1.amazonaws.com']) {
    const redirect = `https://${host}/fixture`;
    const { fetchImpl, calls } = catalogFetch(bytes, sha256(bytes), { redirect });
    const { library, modelsDir } = await fixture(t, fetchImpl);
    const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
    const result = await library.waitForDownload(job.id);
    assert.equal(result.state, 'error', host);
    assert.match(result.error, /approved Hugging Face HTTPS endpoints/);
    assert.equal(calls.some(call => call.url === redirect), false, 'the redirect target is never fetched');
    assert.deepEqual(await transactionTemps(modelsDir), []);
  }
});

test('a slow-fit download requires explicit acknowledgement before bytes are fetched', async t => {
  const bytes = gguf();
  const { fetchImpl, calls } = catalogFetch(bytes, sha256(bytes), { size: 9 * GiB });
  const { library } = await fixture(t, fetchImpl, { memoryInfo: () => ({ total: 64 * GiB, free: 64 * GiB }) });
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf', acknowledgeSlow: false });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'error');
  assert.match(result.error, /Confirm/);
  assert.equal(calls.some(call => call.url.includes('/resolve/')), false);
});

test('local GGUF import verifies header, size and hash, deduplicates, and guards removal', async t => {
  const bytes = gguf();
  const { library, modelsDir } = await fixture(t);
  async function* chunks() { yield bytes.subarray(0, 3); yield bytes.subarray(3, 11); yield bytes.subarray(11); }
  const imported = await library.importStream({ name: 'My model.gguf', expectedSize: bytes.length, chunks: chunks() });
  assert.equal(imported.duplicate, false);
  assert.equal(imported.source, 'import');
  assert.equal(imported.sha256, sha256(bytes));
  assert.deepEqual(await readFile(join(modelsDir, 'imported', 'My-model.gguf')), bytes);
  const duplicate = await library.importStream({ name: 'My model.gguf', expectedSize: bytes.length, chunks: chunks() });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.id, imported.id);
  assert.equal((await library.list()).length, 2);
  await assert.rejects(library.remove(imported.id, { activeId: imported.id }), error => error.code === 'MODEL_ACTIVE');
  await library.remove(imported.id, { activeId: DEFAULT_MODEL.id });
  assert.equal((await library.list()).length, 1);
  await assert.rejects(stat(join(modelsDir, 'imported', 'My-model.gguf')), { code: 'ENOENT' });
});

test('an official Hugging Face Xet redirect is followed without allowing arbitrary hosts', async t => {
  const bytes = gguf();
  const base = catalogFetch(bytes).fetchImpl;
  const calls = [];
  let redirected = false;
  const fetchImpl = async (input, options) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/resolve/') && !redirected) {
      redirected = true;
      return new Response(null, { status: 302, headers: { Location: 'https://cas-bridge.xethub.hf.co/xet-bridge-us/fixture' } });
    }
    if (url === 'https://cas-bridge.xethub.hf.co/xet-bridge-us/fixture') {
      return new Response(bytes, { headers: { 'Content-Length': String(bytes.length) } });
    }
    return base(input, options);
  };
  const { library } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'complete', result.error);
  assert.ok(calls.includes('https://cas-bridge.xethub.hf.co/xet-bridge-us/fixture'));
});

test('an exact storage host from the reviewed endpoint metadata can serve verified bytes', async t => {
  const bytes = gguf();
  const base = catalogFetch(bytes).fetchImpl;
  const storage = 'https://s3.us-east-1.amazonaws.com/fixture?signature=test';
  let redirected = false;
  const fetchImpl = async (input, options) => {
    const url = String(input);
    if (url.includes('/resolve/') && !redirected) {
      redirected = true;
      return new Response(null, { status: 302, headers: { Location: storage } });
    }
    if (url === storage) return new Response(bytes, { headers: { 'Content-Length': String(bytes.length) } });
    return base(input, options);
  };
  const { library } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'complete', result.error);
});

test('a download without an expected SHA-256 or with a non-GGUF header is refused', async t => {
  const bytes = gguf();
  const base = catalogFetch(bytes).fetchImpl;
  const missingHashFetch = async (input, options) => String(input).includes('/tree/')
    ? Response.json([{ type: 'file', path: 'fixture.gguf', size: bytes.length, lfs: { oid: null } }])
    : base(input, options);
  const missing = await fixture(t, missingHashFetch);
  const missingJob = missing.library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const missingResult = await missing.library.waitForDownload(missingJob.id);
  assert.equal(missingResult.state, 'error');
  assert.match(missingResult.error, /expected SHA-256/);

  const invalid = Buffer.alloc(32, 1);
  invalid.write('NOPE', 0);
  const invalidCatalog = catalogFetch(invalid);
  const invalidFixture = await fixture(t, invalidCatalog.fetchImpl);
  const invalidJob = invalidFixture.library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const invalidResult = await invalidFixture.library.waitForDownload(invalidJob.id);
  assert.equal(invalidResult.state, 'error');
  assert.match(invalidResult.error, /GGUF v2 or v3/);
  assert.equal((await invalidFixture.library.list()).length, 1);
  assert.deepEqual(await partialFiles(invalidFixture.modelsDir), []);
});

test('download, import, and removal exclude one another and release the lock afterwards', async t => {
  const bytes = gguf();
  const { library } = await fixture(t);
  let entered;
  let release;
  const started = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  async function* slowChunks() {
    yield bytes.subarray(0, 8);
    entered();
    await blocked;
    yield bytes.subarray(8);
  }
  const importing = library.importStream({ name: 'slow.gguf', expectedSize: bytes.length, chunks: slowChunks() });
  await started;
  assert.throws(() => library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' }), error => error.code === 'DOWNLOAD_BUSY');
  await assert.rejects(library.remove(DEFAULT_MODEL.id), error => error.code === 'MODEL_OPERATION_BUSY');
  async function* moreChunks() { yield bytes; }
  await assert.rejects(library.importStream({ name: 'other.gguf', expectedSize: bytes.length, chunks: moreChunks() }), error => error.code === 'MODEL_OPERATION_BUSY');
  release();
  await importing;
  await assert.rejects(library.remove(DEFAULT_MODEL.id), error => error.code === 'DEFAULT_PROTECTED');
});

test('metadata failure rolls back import and removal, restores bytes, and releases the lock', async t => {
  const bytes = gguf();
  let failMetadata = false;
  const renameImpl = async (from, to) => {
    if (failMetadata && String(to).endsWith('library.json')) throw Object.assign(new Error('Fixture metadata failure.'), { code: 'EIO' });
    return rename(from, to);
  };
  const { library, modelsDir } = await fixture(t, undefined, { renameImpl });
  const destination = join(modelsDir, 'imported', 'Rollback.gguf');
  async function* chunks() { yield bytes.subarray(0, 9); yield bytes.subarray(9); }

  failMetadata = true;
  await assert.rejects(library.importStream({ name: 'Rollback.gguf', expectedSize: bytes.length, chunks: chunks() }), /Fixture metadata failure/);
  assert.equal((await library.list()).length, 1);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
  assert.deepEqual(await transactionTemps(modelsDir), []);

  failMetadata = false;
  const imported = await library.importStream({ name: 'Rollback.gguf', expectedSize: bytes.length, chunks: chunks() });
  assert.equal(imported.duplicate, false);
  assert.deepEqual(await readFile(destination), bytes);

  failMetadata = true;
  await assert.rejects(library.remove(imported.id, { activeId: DEFAULT_MODEL.id }), /Fixture metadata failure/);
  assert.equal((await library.list()).length, 2, 'the metadata record is restored in memory');
  assert.deepEqual(await readFile(destination), bytes, 'the original file is restored after a failed removal');
  assert.deepEqual(await transactionTemps(modelsDir), []);

  failMetadata = false;
  await library.remove(imported.id, { activeId: DEFAULT_MODEL.id });
  assert.equal((await library.list()).length, 1);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
  assert.deepEqual(await transactionTemps(modelsDir), []);
});

test('metadata failure removes a newly downloaded destination and permits a verified retry', async t => {
  const bytes = gguf();
  const { fetchImpl } = catalogFetch(bytes);
  let failMetadata = false;
  const renameImpl = async (from, to) => {
    if (failMetadata && String(to).endsWith('library.json')) throw Object.assign(new Error('Fixture metadata failure.'), { code: 'EIO' });
    return rename(from, to);
  };
  const { library, modelsDir } = await fixture(t, fetchImpl, { renameImpl });
  const spec = { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main' };
  const destination = join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf');

  failMetadata = true;
  const failed = library.startDownload(spec);
  const failedResult = await library.waitForDownload(failed.id);
  assert.equal(failedResult.state, 'error');
  assert.equal((await library.list()).length, 1);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
  assert.deepEqual(await transactionTemps(modelsDir), []);

  failMetadata = false;
  const retry = library.startDownload(spec);
  const retryResult = await library.waitForDownload(retry.id);
  assert.equal(retryResult.state, 'complete', retryResult.error);
  assert.deepEqual(await readFile(destination), bytes);
  assert.equal((await library.list()).length, 2);
  assert.deepEqual(await transactionTemps(modelsDir), []);
});

test('cloud-like filenames receive a neutral alias accepted by the local-only adapter', async t => {
  const bytes = gguf();
  const { library } = await fixture(t);
  async function* chunks() { yield bytes; }
  const imported = await library.importStream({ name: 'my_cloud.gguf', expectedSize: bytes.length, chunks: chunks() });
  assert.equal(imported.alias, 'local-model');
  assert.equal(imported.source, 'import');
});

test('explicit model loading rejects same-size corruption by SHA-256', async t => {
  const bytes = gguf();
  const { library, modelsDir } = await fixture(t);
  async function* chunks() { yield bytes; }
  const imported = await library.importStream({ name: 'integrity.gguf', expectedSize: bytes.length, chunks: chunks() });
  const path = join(modelsDir, 'imported', 'integrity.gguf');
  assert.equal(await library.absolutePath(imported.id), path);
  const corrupted = Buffer.from(bytes);
  corrupted[corrupted.length - 1] ^= 0xff;
  assert.equal(corrupted.length, bytes.length);
  await writeFile(path, corrupted);
  await assert.rejects(library.absolutePath(imported.id), error => error.code === 'MODEL_CHANGED' && /SHA-256/.test(error.message));
});

async function shortWriteOpen(...args) {
  const handle = await open(...args);
  return {
    close: () => handle.close(),
    write: (buffer, offset, length, position) => handle.write(buffer, offset, Math.min(length, 3), position),
  };
}

test('download registration survives forced short writes without truncating the installed GGUF', async t => {
  const bytes = gguf();
  const { fetchImpl } = catalogFetch(bytes);
  const { library, modelsDir } = await fixture(t, fetchImpl, { openImpl: shortWriteOpen });
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'complete', result.error);
  const path = join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf');
  assert.deepEqual(await readFile(path), bytes);
  assert.equal(await library.absolutePath(result.modelId), path);
  assert.deepEqual(await transactionTemps(modelsDir), []);
});

test('import registration survives forced short writes without truncating the installed GGUF', async t => {
  const bytes = gguf();
  const { library, modelsDir } = await fixture(t, undefined, { openImpl: shortWriteOpen });
  async function* chunks() { yield bytes; }
  const imported = await library.importStream({ name: 'short-write.gguf', expectedSize: bytes.length, chunks: chunks() });
  const path = join(modelsDir, 'imported', 'short-write.gguf');
  assert.deepEqual(await readFile(path), bytes);
  assert.equal(await library.absolutePath(imported.id), path);
  assert.deepEqual(await transactionTemps(modelsDir), []);
});

test('a download destination appearing during transfer is never overwritten or removed by rollback', async t => {
  const bytes = gguf();
  const sentinel = Buffer.from('pre-existing file must survive');
  const base = catalogFetch(bytes).fetchImpl;
  let modelsDir;
  let raced = false;
  const fetchImpl = async (input, options) => {
    if (String(input).includes('/resolve/') && !raced) {
      raced = true;
      const directory = join(modelsDir, 'hub', 'owner', 'repo');
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'fixture.gguf'), sentinel);
    }
    return base(input, options);
  };
  const fixtureValue = await fixture(t, fetchImpl);
  modelsDir = fixtureValue.modelsDir;
  const job = fixtureValue.library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf' });
  const result = await fixtureValue.library.waitForDownload(job.id);
  assert.equal(result.state, 'error');
  assert.match(result.error, /not overwritten/);
  assert.deepEqual(await readFile(join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf')), sentinel);
  assert.equal((await fixtureValue.library.list()).length, 1);
  assert.deepEqual(await transactionTemps(modelsDir), []);
});

test('an import destination appearing during copying is never overwritten or removed by rollback', async t => {
  const bytes = gguf();
  const sentinel = Buffer.from('pre-existing import must survive');
  const { library, modelsDir } = await fixture(t);
  const destination = join(modelsDir, 'imported', 'race.gguf');
  async function* chunks() {
    await mkdir(join(modelsDir, 'imported'), { recursive: true });
    await writeFile(destination, sentinel);
    yield bytes;
  }
  await assert.rejects(library.importStream({ name: 'race.gguf', expectedSize: bytes.length, chunks: chunks() }), error => error.code === 'FILE_CONFLICT');
  assert.deepEqual(await readFile(destination), sentinel);
  assert.equal((await library.list()).length, 1);
  assert.deepEqual(await transactionTemps(modelsDir), []);
});

test('invalid or truncated local uploads are cleaned up and never registered', async t => {
  const { library, modelsDir } = await fixture(t);
  const invalid = Buffer.alloc(32);
  invalid.write('NOPE', 0);
  async function* invalidChunks() { yield invalid; }
  await assert.rejects(library.importStream({ name: 'invalid.gguf', expectedSize: invalid.length, chunks: invalidChunks() }), error => error.code === 'INVALID_GGUF');
  const valid = gguf();
  async function* truncated() { yield valid.subarray(0, 10); }
  await assert.rejects(library.importStream({ name: 'truncated.gguf', expectedSize: valid.length, chunks: truncated() }), error => error.code === 'SIZE_CHANGED');
  assert.equal((await library.list()).length, 1);
  assert.deepEqual(await partialFiles(modelsDir), []);
});

function mirrorCatalog(bytes, { expectedSha = sha256(bytes), redirectHost = 'https://cdn-lfs-cn-1.modelscope.cn/lfs/fixture?auth_key=test' } = {}) {
  const calls = [];
  const fetchImpl = async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, options });
    const headers = options.headers || {};
    const range = headers.Range || headers.range;
    if (url.includes('/tree/')) {
      return Response.json([{ type: 'file', path: 'fixture.gguf', size: bytes.length, lfs: { oid: expectedSha } }]);
    }
    if (url === 'https://modelscope.cn/models/owner/repo/resolve/master/fixture.gguf') {
      return new Response(null, { status: 302, headers: { Location: redirectHost } });
    }
    if (url === redirectHost) {
      const match = /^bytes=(\d+)-(\d+)$/.exec(range || '');
      if (!match) return new Response(bytes, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
      const start = Number(match[1]);
      const end = Number(match[2]);
      const slice = bytes.subarray(start, end + 1);
      return new Response(slice, { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(slice.length) } });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { fetchImpl, calls };
}

test('a ModelScope mirror download uses ranged requests and keeps size and SHA-256 checks', async t => {
  const bytes = Buffer.alloc(4 * 1024 * 1024 + 64, 0x54);
  bytes.write('GGUF', 0, 'ascii');
  bytes.writeUInt32LE(3, 4);
  const { fetchImpl, calls } = mirrorCatalog(bytes);
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf', revision: 'main', source: 'modelscope' });
  assert.equal(job.source, 'modelscope');
  const completed = await library.waitForDownload(job.id);
  assert.equal(completed.state, 'complete', completed.error);
  assert.equal(completed.source, 'modelscope');
  assert.equal(completed.received, bytes.length);
  assert.equal(completed.percent, 100);
  assert.ok((await readFile(join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf'))).equals(bytes));
  const models = await library.list();
  assert.equal(models[1].sha256, sha256(bytes));
  assert.deepEqual(models[1].origin, { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main' });
  const ranged = calls.filter(call => call.options?.headers?.Range);
  assert.ok(ranged.every(call => call.url.startsWith('https://modelscope.cn/') || call.url.startsWith('https://cdn-lfs-cn-1.modelscope.cn/')));
  assert.ok(calls.some(call => call.url === 'https://modelscope.cn/models/owner/repo/resolve/master/fixture.gguf'));
  assert.ok(calls.filter(call => call.url.startsWith('https://cdn-lfs-cn-1.modelscope.cn/')).length >= 2, 'more than one ranged storage request is used');
  assert.ok(calls.some(call => call.url === 'https://huggingface.co/api/models/owner/repo/tree/main?recursive=true&expand=false'));
  assert.deepEqual(await partialFiles(modelsDir), []);
});

test('a ModelScope mirror hash mismatch is rejected and the partial file is removed', async t => {
  const bytes = gguf(0x54);
  const { fetchImpl } = mirrorCatalog(bytes, { expectedSha: '0'.repeat(64) });
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf', source: 'modelscope' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'error');
  assert.match(result.error, /SHA-256/);
  assert.equal((await library.list()).length, 1);
  assert.deepEqual(await partialFiles(modelsDir), []);
  await assert.rejects(stat(join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf')), { code: 'ENOENT' });
});

test('unapproved ModelScope mirror redirects are refused before any file is written', async t => {
  const bytes = gguf();
  const { fetchImpl } = mirrorCatalog(bytes, { redirectHost: 'https://unapproved.example/fixture' });
  const { library, modelsDir } = await fixture(t, fetchImpl);
  const job = library.startDownload({ repo: 'owner/repo', path: 'fixture.gguf', source: 'modelscope' });
  const result = await library.waitForDownload(job.id);
  assert.equal(result.state, 'error');
  assert.match(result.error, /approved ModelScope HTTPS endpoints/);
  assert.equal((await library.list()).length, 1);
  await assert.rejects(stat(join(modelsDir, 'hub', 'owner', 'repo', 'fixture.gguf')), { code: 'ENOENT' });
});
test('image model download uses the reviewed size and hash, skips the catalog, and stays out of the chat library', async t => {
  const bytes = Buffer.concat([gguf(0x5a), Buffer.alloc(24, 0x5b)]);
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push({ url });
    if (url.includes('/tree/')) throw new Error('catalog should not be read for the image model');
    if (url.includes('/resolve/')) return new Response(bytes, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
    throw new Error(`Unexpected URL: ${url}`);
  };
  const { library, modelsDir } = await fixture(t, fetchImpl, {
    imageModelPreset: { size: bytes.length, sha256: sha256(bytes), fileName: 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf' },
  });
  const started = library.startImageModelDownload();
  const finished = await library.waitForDownload(started.id);
  assert.equal(finished.state, 'complete', finished.message);
  assert.equal(finished.modelId, null);
  assert.equal(finished.message, 'Download verified for the Image tool.');
  assert.equal((await library.list()).length, 1, 'the image model is not added to the chat model library');
  const destination = join(modelsDir, 'hub', 'second-state', 'stable-diffusion-v1-5-GGUF', 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf');
  assert.deepEqual(await readFile(destination), bytes);
  assert.ok(calls.some(call => call.url.includes('huggingface.co/second-state/stable-diffusion-v1-5-GGUF/resolve/main/stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf')));
  assert.ok(calls.every(call => !call.url.includes('/tree/')));
});

test('image model download rejects a wrong SHA-256 and removes the partial file', async t => {
  const bytes = Buffer.concat([gguf(0x5c), Buffer.alloc(24, 0x5d)]);
  const fetchImpl = async input => {
    const url = String(input);
    if (url.includes('/resolve/')) return new Response(bytes, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
    throw new Error(`Unexpected URL: ${url}`);
  };
  const { library, modelsDir } = await fixture(t, fetchImpl, {
    imageModelPreset: { size: bytes.length, sha256: 'f'.repeat(64), fileName: 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf' },
  });
  const started = library.startImageModelDownload();
  const finished = await library.waitForDownload(started.id);
  assert.equal(finished.state, 'error');
  assert.match(finished.message, /SHA-256/);
  assert.equal((await library.list()).length, 1);
  const folder = join(modelsDir, 'hub', 'second-state', 'stable-diffusion-v1-5-GGUF');
  assert.deepEqual(await readdir(folder).catch(() => []), []);
});
