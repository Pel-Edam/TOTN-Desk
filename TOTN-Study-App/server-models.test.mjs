import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer, createGenerationReceiptStore } from './server.mjs';
import { ModelError } from './model-library.mjs';

const MODELS = {
  one: { id: 'one', alias: 'model-one', name: 'Local model one', relativePath: 'one.gguf', size: 32, sha256: '1'.repeat(64), source: 'import', default: false, origin: null },
  two: { id: 'two', alias: 'model-two', name: 'Local model two', relativePath: 'two.gguf', size: 32, sha256: '2'.repeat(64), source: 'import', default: false, origin: null },
};
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

async function fixture(t, overrides = {}) {
  const control = {
    activeId: 'one', state: 'ready', transitioning: false, aiAvailable: true, aiIdentity: '',
    aiCalls: [], aiGate: null, pdfCalls: [], pdfGate: null, downloads: [], downloadSpecs: [], cancellations: [], imports: [],
  };
  const status = () => ({
    state: control.state, transitioning: control.transitioning, activeId: control.activeId,
    activeModel: MODELS[control.activeId]?.alias || '', activeName: MODELS[control.activeId]?.name || '',
    contextSize: 16384, contextSource: 'default-first', port: 4318, threads: 4,
    runtime: 'fixture', localOnly: true, message: 'Fixture local runtime', error: null, diagnostic: '',
  });
  const modelRuntime = {
    status,
    assertActive(alias) {
      if (control.transitioning) throw new ModelError(409, 'Fixture model transition.', 'MODEL_TRANSITION');
      if (control.state !== 'ready') throw new ModelError(503, 'Fixture model not ready.', 'MODEL_NOT_READY');
      if (alias !== MODELS[control.activeId].alias) throw new ModelError(409, 'Wrong active fixture model.', 'MODEL_NOT_ACTIVE');
      return MODELS[control.activeId];
    },
    async activate(id) {
      if (!MODELS[id]) throw new ModelError(404, 'Unknown fixture model.', 'MODEL_NOT_FOUND');
      control.transitioning = true;
      control.state = 'loading';
      control.activeId = id;
      if (control.failActivation) {
        control.state = 'error';
        control.transitioning = false;
        throw new ModelError(503, 'Fixture activation failed after transition.', 'RUNTIME_ERROR');
      }
      await Promise.resolve();
      control.state = 'ready';
      control.transitioning = false;
      return status();
    },
    get activeId() { return control.activeId; },
    get transitioning() { return control.transitioning; },
  };
  const modelLibrary = {
    async list() { return Object.values(MODELS).map(model => ({ ...model, available: true, fit: { label: 'Likely fits', tone: 'ok' } })); },
    listDownloads() { return control.downloads; },
    async searchHub(query, { signal } = {}) { control.hubQuery = { query, signal }; return [{ repo: 'owner/repo', name: 'Fixture repository' }]; },
    async searchHubResult(query, options) { return { repositories: await this.searchHub(query, options), cached: false, cachedAt: null }; },
    async hubFiles(repo) { return [{ repo, path: 'fixture.gguf', size: 32, sha256: 'a'.repeat(64) }]; },
    async hubFilesResult(repo, revision, options) { return { files: await this.hubFiles(repo, revision, options), cached: false, cachedAt: null }; },
    startDownload(spec) {
      control.downloadSpecs.push(spec);
      const job = { id: 'job-1', state: 'checking', received: 0, total: 32, percent: 0, repo: spec.repo, path: spec.path };
      control.downloads = [job];
      return job;
    },
    getDownload(id) { if (id !== 'job-1') throw new ModelError(404, 'Missing job.', 'DOWNLOAD_NOT_FOUND'); return control.downloads[0]; },
    cancelDownload(id) { control.cancellations.push(id); return { ...control.downloads[0], state: 'cancelling' }; },
    startImageModelDownload() {
      control.imageDownloads = (control.imageDownloads || 0) + 1;
      const job = { id: 'job-sd', state: 'checking', received: 0, total: 1763578176, percent: 0, repo: 'second-state/stable-diffusion-v1-5-GGUF', path: 'stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf' };
      control.downloads = [job];
      return job;
    },
    async importStream({ name, expectedSize, chunks, signal }) {
      let received = 0;
      for await (const chunk of chunks) { signal?.throwIfAborted(); received += chunk.length; }
      control.imports.push({ name, expectedSize, received });
      return { id: 'imported', alias: 'imported', name, size: received, duplicate: false };
    },
    async remove(id) { control.removed = id; return { removed: id }; },
  };
  const studyAi = {
    async status() {
      return { available: control.aiAvailable, models: [{ name: MODELS[control.activeId].alias }], message: 'Fixture local AI' };
    },
    async generalChat(body, { signal } = {}) {
      control.aiCalls.push({ route: 'chat', body, signal });
      if (control.aiGate) {
        await Promise.race([
          control.aiGate,
          new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true })),
        ]);
      }
      return { answer: `Answer from ${body.model}`, model: body.model, historyExchanges: body.history.length / 2, historyTrimmed: false };
    },
    async explain(body) {
      control.aiCalls.push({ route: 'explain', body });
      return { explanation: 'Fixture AI explanation.', model: control.aiIdentity || body.model };
    },
    async summarize(body) { return { overview: 'Overview', topics: ['Topic'], questions: ['Question?'], model: body.model }; },
    async configureGuide(body) { return { title: 'Guide', includeNotes: false, includeQuestions: false, fontSize: 'comfortable', model: body.model }; },
  };
  const renderPdf = async guide => {
    control.pdfCalls.push(guide);
    if (control.pdfGate) await control.pdfGate;
    return Buffer.from('%PDF-fixture');
  };
  const server = createAppServer({ studyAi, modelRuntime, modelLibrary, renderPdf, ...overrides });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const management = (json = false) => ({
    'X-TOTN-Local': '1', Origin: origin, ...(json ? { 'Content-Type': 'application/json' } : {}),
  });
  const chat = (model = 'model-one') => fetch(origin + '/api/study/ai/general-chat', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, message: 'Explain this topic', history: [] }),
  });
  const explain = async () => {
    const response = await fetch(origin + '/api/study/ai/explain', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODELS[control.activeId].alias, title: 'Slide', points: ['Point'], speakerNotes: '' }),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  const switchModel = id => fetch(origin + '/api/models/active', {
    method: 'POST', headers: management(true), body: JSON.stringify({ id }),
  });
  const guide = (model, generationId, explanation = 'Fixture AI explanation.') => ({
    title: 'Fixture guide', sourceName: 'lecture.pptx', warnings: [],
    settings: { includeNotes: false, includeQuestions: false, fontSize: 'comfortable' },
    sections: [{ slideNumber: 1, title: 'Slide', points: ['Point'], speakerNotes: '', hidden: false, warnings: [], explanation, explanationAi: { model, ...(generationId ? { generationId } : {}) } }],
  });
  const exportGuide = value => fetch(origin + '/api/study/pdf', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  });
  return { control, origin, management, chat, explain, switchModel, guide, exportGuide };
}

test('model management is local-only and status never advertises cloud inference', async t => {
  const { origin, management, control } = await fixture(t);
  assert.equal((await fetch(origin + '/api/models/status')).status, 403);
  const response = await fetch(origin + '/api/models/status', { headers: management() });
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.activeModel, 'model-one');
  assert.equal(status.available, true);
  assert.equal(status.cloudInference, false);
  assert.equal(status.library.length, 2);
  const hub = await fetch(origin + '/api/models/hub?query=fixture', { headers: management() });
  assert.equal(hub.status, 200);
  assert.equal((await hub.json()).repositories[0].repo, 'owner/repo');
  assert.equal(control.hubQuery.query, 'fixture');
  const forbidden = await fetch(origin + '/api/models/downloads', {
    method: 'POST', headers: { 'X-TOTN-Local': '1', 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(forbidden.status, 403);
  assert.equal(control.downloadSpecs.length, 0);
});

test('raw GGUF import and download job routes preserve their bounded contracts', async t => {
  const { origin, management, control } = await fixture(t);
  const wrongType = await fetch(origin + '/api/models/import?name=model.gguf', {
    method: 'POST', headers: { ...management(), 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(wrongType.status, 415);
  const bytes = Buffer.alloc(32, 3);
  bytes.write('GGUF', 0);
  bytes.writeUInt32LE(3, 4);
  const imported = await fetch(origin + '/api/models/import?name=My%20model.gguf', {
    method: 'POST', headers: { ...management(), 'Content-Type': 'application/octet-stream' }, body: bytes,
  });
  assert.equal(imported.status, 201, await imported.text());
  assert.deepEqual(control.imports, [{ name: 'My model.gguf', expectedSize: bytes.length, received: bytes.length }]);

  const spec = { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main', acknowledgeSlow: true };
  const started = await fetch(origin + '/api/models/downloads', { method: 'POST', headers: management(true), body: JSON.stringify(spec) });
  assert.equal(started.status, 202);
  assert.deepEqual(control.downloadSpecs, [spec]);
  const job = await fetch(origin + '/api/models/downloads/job-1', { headers: management() });
  assert.equal(job.status, 200);
  assert.equal((await job.json()).download.id, 'job-1');
  const cancelled = await fetch(origin + '/api/models/downloads/cancel', { method: 'POST', headers: management(true), body: JSON.stringify({ id: 'job-1' }) });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(control.cancellations, ['job-1']);
});

test('AI accepts only the active alias and switching changes that authorization', async t => {
  const { chat, switchModel, control } = await fixture(t);
  const wrong = await chat('model-two');
  assert.equal(wrong.status, 409);
  assert.equal(control.aiCalls.length, 0);
  assert.equal((await chat('model-one')).status, 200);
  const switched = await switchModel('two');
  const switchedText = await switched.text();
  assert.equal(switched.status, 200, switchedText);
  assert.equal(JSON.parse(switchedText).activeModel, 'model-two');
  assert.equal((await chat('model-one')).status, 409);
  const current = await chat('model-two');
  assert.equal(current.status, 200);
  assert.equal((await current.json()).model, 'model-two');
  assert.equal((await switchModel('missing')).status, 404);
});

test('a model switch is refused during AI and becomes available after cancellation', async t => {
  const { origin, management, chat, switchModel, control } = await fixture(t);
  const gate = deferred();
  control.aiGate = gate.promise;
  const controller = new AbortController();
  const pending = fetch(origin + '/api/study/ai/general-chat', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'model-one', message: 'Wait for this reply', history: [] }), signal: controller.signal,
  }).catch(error => error);
  while (!control.aiCalls.length) await new Promise(resolve => setTimeout(resolve, 2));
  assert.equal((await switchModel('two')).status, 409);
  controller.abort();
  assert.equal((await pending).name, 'AbortError');
  for (let index = 0; index < 100 && !control.aiCalls[0].signal.aborted; index++) await new Promise(resolve => setTimeout(resolve, 2));
  assert.equal(control.aiCalls[0].signal.aborted, true);
  await new Promise(resolve => setTimeout(resolve, 10));
  control.aiGate = null;
  gate.resolve();
  const switched = await switchModel('two');
  assert.equal(switched.status, 200, await switched.text());
});

test('PDF generation receipts survive JSON, permit reviewed edits, and go stale after any switch', async t => {
  const { explain, guide, exportGuide, switchModel, control } = await fixture(t);
  const generated = await explain();
  assert.match(generated.generationId, /^[a-f0-9-]{36}$/);
  const current = guide('model-one', generated.generationId);
  const exported = await exportGuide(JSON.parse(JSON.stringify(current)));
  const exportedText = await exported.text();
  assert.equal(exported.status, 200, exportedText);
  assert.equal(exportedText, '%PDF-fixture');
  assert.equal(control.pdfCalls.length, 1);

  const reviewed = guide('model-one', generated.generationId, 'Fixture AI explanation, reviewed and corrected by the student.');
  assert.equal((await exportGuide(reviewed)).status, 200);
  assert.equal(control.pdfCalls.length, 2);
  assert.equal((await switchModel('two')).status, 200);
  const stale = await exportGuide(current);
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /no longer current|Generate fresh/);
  assert.equal(control.pdfCalls.length, 2);

  assert.equal((await switchModel('one')).status, 200);
  assert.equal((await exportGuide(current)).status, 409, 'switching back does not resurrect an old receipt');
  const fresh = await explain();
  assert.equal((await exportGuide(guide('model-one', fresh.generationId))).status, 200);
  const forged = await exportGuide(guide('model-one', '123e4567-e89b-42d3-a456-426614174000'));
  assert.equal(forged.status, 409);
  const legacy = await exportGuide(guide('model-one', null));
  assert.equal(legacy.status, 409);
});

test('PDF export excludes AI and model switching until the renderer finishes', async t => {
  const { origin, management, explain, guide, exportGuide, switchModel, chat, control } = await fixture(t);
  const generated = await explain();
  const gate = deferred();
  control.pdfGate = gate.promise;
  const pending = exportGuide(guide('model-one', generated.generationId));
  while (!control.pdfCalls.length) await new Promise(resolve => setTimeout(resolve, 2));
  assert.equal((await switchModel('two')).status, 409);
  assert.equal((await chat('model-one')).status, 409);
  const removal = await fetch(origin + '/api/models/remove', { method: 'POST', headers: management(true), body: JSON.stringify({ id: 'two', confirm: true }) });
  assert.equal(removal.status, 409);
  control.pdfGate = null;
  gate.resolve();
  assert.equal((await pending).status, 200);
  assert.equal((await switchModel('two')).status, 200);
});

test('management JSON has a small body cap and removal requires explicit confirmation', async t => {
  const { origin, management, control } = await fixture(t);
  const unconfirmed = await fetch(origin + '/api/models/remove', { method: 'POST', headers: management(true), body: JSON.stringify({ id: 'two' }) });
  assert.equal(unconfirmed.status, 400);
  assert.equal(control.removed, undefined);
  const oversized = await fetch(origin + '/api/models/downloads', { method: 'POST', headers: management(true), body: JSON.stringify({ pad: 'x'.repeat(20000) }) });
  assert.equal(oversized.status, 413);
  assert.equal(control.downloadSpecs.length, 0);

  for (const [path, body] of [
    ['/api/models/downloads', { repo: 'owner/repo', path: 'fixture.gguf' }],
    ['/api/models/downloads/cancel', { id: 'job-1' }],
    ['/api/models/active', { id: 'two' }],
    ['/api/models/remove', { id: 'two', confirm: true }],
  ]) {
    const response = await fetch(origin + path, { method: 'POST', headers: { ...management(), 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
    assert.equal(response.status, 415, path);
  }
  assert.equal(control.downloadSpecs.length, 0);
  assert.equal(control.removed, undefined);
  assert.equal(control.activeId, 'one');

  const charset = await fetch(origin + '/api/models/active', {
    method: 'POST', headers: { ...management(), 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ id: 'two' }),
  });
  assert.equal(charset.status, 200, await charset.text());
});

test('JSON media-type checks reject suffixes, malformed parameters, and non-UTF-8 charsets', async t => {
  const { origin, management, switchModel, control } = await fixture(t);
  assert.equal((await switchModel('two')).status, 200);
  for (const contentType of [
    'application/jsonp', 'application/json-seq', 'application/jsonx', 'application/json;',
    'application/json; charset=iso-8859-1', 'application/json; charset=utf-8; broken',
    'application/json; charset="utf-8', 'text/json',
  ]) {
    const response = await fetch(origin + '/api/models/active', {
      method: 'POST', headers: { ...management(), 'Content-Type': contentType }, body: JSON.stringify({ id: 'one' }),
    });
    assert.equal(response.status, 415, contentType);
    assert.equal(control.activeId, 'two', contentType);
  }
  for (const [contentType, id] of [
    ['Application/JSON', 'one'], ['application/json; charset="utf-8"', 'two'],
    ['application/json ; charset=utf-8; profile="totn"', 'one'],
  ]) {
    const response = await fetch(origin + '/api/models/active', {
      method: 'POST', headers: { ...management(), 'Content-Type': contentType }, body: JSON.stringify({ id }),
    });
    assert.equal(response.status, 200, `${contentType}: ${await response.text()}`);
    assert.equal(control.activeId, id);
  }
});

test('unknown activation preserves receipts but a real failed transition invalidates them', async t => {
  const { explain, guide, exportGuide, switchModel, control } = await fixture(t);
  const generated = await explain();
  const current = guide('model-one', generated.generationId);
  assert.equal((await switchModel('missing')).status, 404);
  assert.equal(control.activeId, 'one');
  assert.equal((await exportGuide(current)).status, 200, 'an unknown id does not change runtime provenance');
  assert.equal(control.pdfCalls.length, 1);

  control.failActivation = true;
  assert.equal((await switchModel('two')).status, 503);
  assert.equal(control.activeId, 'two');
  assert.equal(control.state, 'error');
  const stale = await exportGuide(current);
  assert.equal(stale.status, 409);
  assert.equal(control.pdfCalls.length, 1, 'a changed failed runtime cannot reuse the old receipt');
});

test('receipt eviction and app restart fail closed while the newest valid receipt still exports', async t => {
  const receiptStore = createGenerationReceiptStore({ limit: 1 });
  const { explain, guide, exportGuide, control } = await fixture(t, { receiptStore });
  const oldest = await explain();
  const newest = await explain();
  assert.notEqual(oldest.generationId, newest.generationId);
  const evicted = await exportGuide(guide('model-one', oldest.generationId));
  assert.equal(evicted.status, 409);
  assert.match((await evicted.json()).error, /expired|eviction|restart/);
  assert.equal(control.pdfCalls.length, 0);
  assert.equal((await exportGuide(guide('model-one', newest.generationId))).status, 200);
  assert.equal(control.pdfCalls.length, 1);

  const restartedStore = createGenerationReceiptStore({ limit: 1 });
  assert.equal(restartedStore.matches(newest.generationId, 'model-one', 'one:ready:false:0'), false, 'a new app process has no old receipts');
  const direct = createGenerationReceiptStore({ limit: 2, idFactory: (() => { let id = 0; return () => `receipt-${++id}`; })() });
  const first = direct.issue('model-one', 'version-one');
  const second = direct.issue('model-one', 'version-one');
  const third = direct.issue('model-one', 'version-one');
  assert.equal(direct.size, 2);
  assert.equal(direct.matches(first, 'model-one', 'version-one'), false);
  assert.equal(direct.matches(second, 'model-one', 'version-one'), true);
  assert.equal(direct.matches(third, 'model-one', 'version-one'), true);
  assert.equal(direct.matches(third, 'model-two', 'version-one'), false);
  assert.equal(direct.matches(third, 'model-one', 'version-two'), false);
});

test('image streams use the loaded second vision runtime while the text model stays active', async t => {
  const visionCalls = [];
  const visionRuntime = {
    status: () => ({ state: 'ready', transitioning: false, activeId: 'vision', activeModel: 'vision-alias', vision: true }),
    assertActive(alias) { assert.equal(alias, 'vision-alias'); return { id: 'vision', alias: 'vision-alias' }; },
    get activeId() { return 'vision'; },
    get transitioning() { return false; },
  };
  const visionStudyAi = {
    async imageStream(body, { onDelta } = {}) {
      visionCalls.push(body);
      onDelta?.('Vision reading');
      return { text: 'Vision reading', model: body.model, task: body.task };
    },
  };
  const { origin } = await fixture(t, { visionRuntime, visionStudyAi });
  const response = await fetch(origin + '/api/study/ai/image/stream', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'model-one', task: 'ocr', question: '', image: 'data:image/png;base64,AAAA' }),
  });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.match(stream, /"text":"Vision reading"/);
  assert.match(stream, /"model":"vision-alias"/);
  assert.equal(visionCalls.length, 1);
  assert.equal(visionCalls[0].model, 'vision-alias');
  assert.equal(visionCalls[0].task, 'ocr');
});

test('a runtime response with a different model identity is never accepted or receipted', async t => {
  const { origin, explain, control } = await fixture(t);
  control.aiIdentity = 'model-two';
  const response = await fetch(origin + '/api/study/ai/explain', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'model-one', title: 'Slide', points: ['Point'], speakerNotes: '' }),
  });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /different or missing model identity/);
  assert.equal(control.aiCalls.length, 1);
  control.aiIdentity = '';
  assert.equal((await explain()).model, 'model-one');
});
test('image tool status and model download are local-only and use the fixed Stable Diffusion preset', async t => {
  const { origin, management, control } = await fixture(t);
  assert.equal((await fetch(origin + '/api/image-tool/status')).status, 403);
  const statusResponse = await fetch(origin + '/api/image-tool/status', { headers: management() });
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.modelSize, 1763578176);
  assert.equal(status.modelSha256, 'd0555243938c62faeefb4ac93f6c7a053ad373a4290c5256bce229aeb193bf94');
  const forbidden = await fetch(origin + '/api/image-tool/download-model', {
    method: 'POST', headers: { 'X-TOTN-Local': '1', 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(forbidden.status, 403);
  const started = await fetch(origin + '/api/image-tool/download-model', { method: 'POST', headers: management(true), body: '{}' });
  assert.equal(started.status, 202);
  const body = await started.json();
  assert.equal(body.download.state, 'checking');
  assert.equal(control.imageDownloads, 1);
  const after = await (await fetch(origin + '/api/image-tool/status', { headers: management() })).json();
  assert.equal(after.download.id, 'job-sd');
});

test('GPU settings require local access, save validated values, and restart on request', async t => {
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { EventEmitter } = await import('node:events');
  const appRoot = await mkdtemp(join(tmpdir(), 'totn-gpu-settings-'));
  t.after(() => rm(appRoot, { recursive: true, force: true }));
  const spawns = [];
  const spawnImpl = (executable, args) => {
    spawns.push({ executable, args });
    const child = new EventEmitter();
    child.unref = () => {};
    child.kill = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  const { origin, management } = await fixture(t, { appRoot, spawnImpl, exitImpl: () => {} });
  assert.equal((await fetch(origin + '/api/runtime/gpu-settings')).status, 403);
  let response = await fetch(origin + '/api/runtime/gpu-settings', { headers: management() });
  assert.equal(response.status, 200);
  let data = await response.json();
  assert.deepEqual(data.settings, { useGpu: 'auto', gpuLayers: 'auto' });
  assert.equal(typeof data.gpuAvailable, 'boolean');
  assert.equal(data.platform, process.platform);
  const bad = await fetch(origin + '/api/runtime/gpu-settings', {
    method: 'POST', headers: management(true), body: JSON.stringify({ useGpu: 'off', gpuLayers: 1000 }),
  });
  assert.equal(bad.status, 400);
  const extra = await fetch(origin + '/api/runtime/gpu-settings', {
    method: 'POST', headers: management(true), body: JSON.stringify({ useGpu: 'off', gpuLayers: 'auto', extra: true }),
  });
  assert.equal(extra.status, 400);
  response = await fetch(origin + '/api/runtime/gpu-settings', {
    method: 'POST', headers: management(true), body: JSON.stringify({ useGpu: 'off', gpuLayers: 'auto' }),
  });
  assert.equal(response.status, 200);
  data = await response.json();
  assert.deepEqual(data.settings, { useGpu: 'off', gpuLayers: 'auto' });
  assert.equal(data.restartRequired, true);
  const saved = JSON.parse(await readFile(join(appRoot, 'models', 'gpu-settings.json'), 'utf8'));
  assert.equal(saved.useGpu, 'off');
  assert.equal((await fetch(origin + '/api/runtime/gpu-settings', { headers: management() })).status, 200);
  assert.equal((await fetch(origin + '/api/runtime/restart', { method: 'POST', headers: { Origin: origin } })).status, 403);
  response = await fetch(origin + '/api/runtime/restart', { method: 'POST', headers: management() });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).restarted, true);
  assert.equal(spawns.length, 1);
  assert.match(spawns[0].args[0], /lan-restart\.cjs$/);
});
