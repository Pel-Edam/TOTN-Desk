import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { boundedHistory, createStudioController } from './studio.mjs';

const html = await readFile(new URL('./study.html', import.meta.url), 'utf8');
const nativeSetTimeout = globalThis.setTimeout;
const nativeClearTimeout = globalThis.clearTimeout;

class FakeClassList {
  constructor(owner) { this.owner = owner; }
  contains(name) { return this.owner.classes.has(name); }
  add(...names) { for (const name of names) this.owner.classes.add(name); }
  remove(...names) { for (const name of names) this.owner.classes.delete(name); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.contains(name) : Boolean(force);
    if (enabled) this.add(name); else this.remove(name);
    return enabled;
  }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.classes = new Set();
    this.classList = new FakeClassList(this);
    this.attributes = {};
    this.dataset = {};
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.value = '';
    this.files = [];
    this.scrollTop = 0;
    this._id = '';
    this._text = '';
  }
  set id(value) { this._id = String(value); this.ownerDocument.ids.set(this._id, this); }
  get id() { return this._id; }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  set textContent(value) { this.detachChildren(); this._text = String(value ?? ''); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  get scrollHeight() { return 100; }
  detachChildren() { for (const child of this.children) child.parentNode = null; this.children = []; }
  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === 'string') { const text = node; node = new FakeElement('#text', this.ownerDocument); node.textContent = text; }
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(child => child !== node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.detachChildren(); this._text = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    event.defaultPrevented = false;
    event.preventDefault ||= () => { event.defaultPrevented = true; };
    for (const listener of this.listeners.get(event.type) || []) listener.call(this, event);
    return !event.defaultPrevented;
  }
  click() { if (!this.disabled) this.dispatchEvent({ type: 'click', target: this }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
  focus() {}
}

class FakeDocument {
  constructor() { this.ids = new Map(); this.body = new FakeElement('body', this); }
  createElement(tagName) { return new FakeElement(tagName, this); }
  getElementById(id) { return this.ids.get(id) || null; }
}

const json = (value, status = 200) => Response.json(value, { status });
const sse = events => new Response(new ReadableStream({
  start(controller) {
    const encoder = new TextEncoder();
    for (const event of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    controller.close();
  },
}), { headers: { 'Content-Type': 'text/event-stream' } });
const MODEL = {
  one: { id: 'one', alias: 'model-one', name: 'Local model one', relativePath: 'one.gguf', size: 1024 ** 3, sha256: '1'.repeat(64), source: 'bundled', default: true, available: true, fit: { label: 'Likely fits', tone: 'ok' } },
  two: { id: 'two', alias: 'model-two', name: 'Local model two', relativePath: 'imported/two.gguf', size: 512 * 1024 ** 2, sha256: '2'.repeat(64), source: 'import', default: false, available: true, fit: { label: 'May be slow', tone: 'warn' } },
};
const FILE = { repo: 'owner/repo', revision: 'main', path: 'fixture.gguf', fileName: 'fixture.gguf', size: 32, sha256: 'a'.repeat(64), fit: { label: 'Likely fits', tone: 'ok' } };

async function harness(t, { onFetch, confirm = () => true, prompt = null, pollIntervalMs = 1000000, initialStorage = null } = {}) {
  const document = new FakeDocument();
  for (const match of html.matchAll(/<([a-zA-Z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = document.createElement(match[1]);
    element.id = match[2];
    element.hidden = /\shidden(?:\s|=|>|\/)/.test(match[0]);
    element.disabled = /\sdisabled(?:\s|=|>|\/)/.test(match[0]);
    document.body.append(element);
  }
  const values = new Map();
  if (initialStorage !== null) values.set('totn-conversations-v1', initialStorage);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
  const listeners = new Map();
  const events = [];
  class CustomEvent { constructor(type, options) { this.type = type; this.detail = options?.detail; } }
  const window = {
    CustomEvent,
    addEventListener(type, listener) { const list = listeners.get(type) || []; list.push(listener); listeners.set(type, list); },
    dispatchEvent(event) { events.push(event); for (const listener of listeners.get(event.type) || []) listener(event); },
  };
  if (prompt) window.navigator = { clipboard: { writeText: undefined } };
  const state = { activeId: 'one', runtimeState: 'ready', downloads: [], partials: [], jobState: 'complete', answerCount: 0 };
  const calls = [];
  const timers = new Map();
  let timerId = 0;
  const statusPayload = () => ({
    available: state.runtimeState === 'ready', activeId: state.activeId, activeModel: MODEL[state.activeId].alias,
    message: state.runtimeState === 'ready' ? `${MODEL[state.activeId].alias} is ready.` : 'Loading fixture model…',
    runtime: { state: state.runtimeState, transitioning: state.runtimeState === 'loading', activeId: state.activeId, activeModel: MODEL[state.activeId].alias, contextSize: 16384, contextSource: 'default-first', diagnostic: '' },
    library: Object.values(MODEL), downloads: state.downloads, partials: state.partials, cloudInference: false,
  });
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input), 'http://totn.local');
    const path = url.pathname;
    const body = options.body && String(options.headers?.['Content-Type'] || '').includes('application/json') ? JSON.parse(options.body) : options.body;
    const call = { path, query: Object.fromEntries(url.searchParams), method: options.method || 'GET', body, options };
    calls.push(call);
    if (onFetch) {
      const custom = await onFetch(call, { state, statusPayload });
      if (custom) return custom;
    }
    if (path === '/api/models/status') return json(statusPayload());
    if (path === '/api/study/ai/general-chat') return json({ answer: `Compare answer for ${body.model}`, model: body.model });
    if (path === '/api/study/ai/general-chat/stream') {
      state.answerCount++;
      const answer = `Fixture answer ${state.answerCount}`;
      return sse([
        { text: answer.slice(0, 8) },
        { text: answer },
        { done: true, result: { answer, model: body.model, historyExchanges: body.history.length / 2, historyTrimmed: false } },
      ]);
    }
    if (path === '/api/study/ai/image/stream') {
      return sse([
        { text: 'Fixture OCR' },
        { done: true, result: { text: 'Fixture OCR text', model: body.model, task: body.task } },
      ]);
    }
    if (path === '/api/models/active') {
      if (!MODEL[body.id]) return json({ error: 'Unknown fixture model.' }, 404);
      state.activeId = body.id;
      state.runtimeState = 'ready';
      return json(statusPayload());
    }
    if (path === '/api/models/remove') {
      state.removed = body.id;
      return json({ removed: body.id, status: statusPayload() });
    }
    if (path === '/api/models/vision-status') return json({ vision: false, activeModel: '', state: 'stopped' });
    if (path === '/api/study/attach') return json({ id: 'attachment-1', name: body.filename, chars: 10 });
    if (path === '/api/error-report') return new Response(null, { status: 204 });
    if (path === '/api/models/hub') return json({ repositories: [{ repo: 'owner/repo', name: 'Fixture GGUF repository', gated: false }] });
    if (path === '/api/models/hub/files') return json({ files: [FILE] });
    if (path === '/api/models/downloads' && options.method === 'POST') {
      const job = { id: 'job-1', repo: body.repo, path: body.path, revision: body.revision, state: 'downloading', received: 16, total: 32, percent: 50, bytesPerSecond: 1024, etaSeconds: 3, message: 'Downloading fixture…' };
      state.downloads = [job];
      return json({ download: job }, 202);
    }
    if (path === '/api/models/downloads/job-1') {
      const current = state.downloads[0];
      const job = { ...current, state: state.jobState, percent: state.jobState === 'complete' ? 100 : current.percent, message: state.jobState === 'complete' ? 'Download verified.' : current.message };
      state.downloads = [job];
      return json({ download: job });
    }
    if (path === '/api/models/downloads/cancel') {
      const job = { ...state.downloads[0], state: 'cancelling', message: 'Cancelling…' };
      state.downloads = [job];
      return json({ download: job });
    }
    if (path === '/api/models/import') return json({ model: { id: 'imported', duplicate: false, name: 'model.gguf' } }, 201);
    throw new Error(`Unexpected fixture fetch: ${options.method || 'GET'} ${path}`);
  };
  const setTimeoutImpl = (callback, ms) => {
    if (ms === pollIntervalMs && pollIntervalMs <= 5) {
      const timer = nativeSetTimeout(callback, ms);
      timer.unref?.();
      return timer;
    }
    const timer = { id: ++timerId, callback, ms };
    timers.set(timer, timer);
    return timer;
  };
  const clearTimeoutImpl = timer => { if (timer?.id) timers.delete(timer); else nativeClearTimeout(timer); };
  const controller = createStudioController({ document, window, fetchImpl, storage, confirmImpl: confirm, promptImpl: prompt || (() => null), pollIntervalMs, setTimeoutImpl, clearTimeoutImpl, now: () => '2026-12-18T12:00:00.000Z', idFactory: (() => { let id = 0; return () => `chat-${++id}`; })() });
  controller.start();
  await controller.refreshStatus();
  t.after(() => controller.destroy());
  return { controller, document, window, storage, values, state, calls, events, statusPayload, timers, FILE };
}

const submitEvent = () => ({ preventDefault() {} });
async function waitFor(predicate, message = 'condition') {
  for (let index = 0; index < 200; index++) { if (predicate()) return; await new Promise(resolve => nativeSetTimeout(resolve, 2)); }
  assert.fail(`Timed out waiting for ${message}`);
}
async function fireTimer(timers, ms) {
  const timer = [...timers.values()].find(value => value.ms === ms);
  assert.ok(timer, `Expected a pending ${ms}ms timer`);
  timers.delete(timer);
  timer.callback();
  await Promise.resolve();
}
const downloadCalls = calls => calls.filter(call => call.path === '/api/models/downloads/job-1' && call.method === 'GET');

test('bounded history contains only complete recent pairs within public limits', () => {
  const messages = [
    { role: 'user', content: 'first' }, { role: 'assistant', content: 'answer one' },
    { role: 'user', content: 'stopped question' },
    { role: 'user', content: 'long answer question' }, { role: 'assistant', content: 'x'.repeat(2001) },
    { role: 'user', content: 'second' }, { role: 'assistant', content: 'answer two' },
    { role: 'user', content: 'third' }, { role: 'assistant', content: 'answer three' },
  ];
  assert.deepEqual(boundedHistory(messages), [
    { role: 'user', content: 'second' }, { role: 'assistant', content: 'answer two' },
    { role: 'user', content: 'third' }, { role: 'assistant', content: 'answer three' },
  ]);
});

test('navigation, active-model status, and new conversations render in the fake DOM', async t => {
  const { controller, document, events } = await harness(t);
  assert.equal(controller.status.available, true);
  assert.equal(document.getElementById('studio-model-name').textContent, 'model-one');
  assert.equal(document.getElementById('chat-view').hidden, false);
  assert.equal(document.getElementById('study-view').hidden, true);
  const deckInput = document.getElementById('studio-slides-file');
  deckInput.files = [{ name: 'lecture.pptx', size: 1024 }];
  deckInput.dispatchEvent({ type: 'change' });
  assert.equal(document.getElementById('study-view').hidden, false);
  assert.equal(document.getElementById('studio-chat-column').hidden, true);
  assert.equal(document.getElementById('chat-view').hidden, false);
  assert.ok(events.some(event => event.type === 'totn:guide-import' && event.detail?.file?.name === 'lecture.pptx'));
  controller.navigate('models');
  assert.equal(document.getElementById('models-view').hidden, false);
  assert.match(document.getElementById('hub-installed-list').textContent, /Local model one/);
  assert.match(document.getElementById('hub-installed-list').textContent, /Local model two/);
  assert.match(document.getElementById('hub-context').textContent, /16384/);
  controller.newConversation();
  assert.equal(controller.currentView, 'chat');
  assert.equal(controller.conversations.length, 1);
  assert.equal(document.getElementById('studio-conversation-count').textContent, '1');
  assert.ok(events.some(event => event.type === 'totn:guide-open'));
  assert.ok(events.some(event => event.type === 'totn:status'));
});

test('chat sends exact bounded payloads, persists messages, and preserves model attribution after switching', async t => {
  const { controller, document, calls, values } = await harness(t);
  calls.length = 0;
  document.getElementById('studio-chat-input').value = 'Explain photosynthesis';
  await controller.sendCurrentMessage();
  const first = calls.find(call => call.path === '/api/study/ai/general-chat/stream');
  assert.deepEqual(first.body, { model: 'model-one', message: 'Explain photosynthesis', history: [] });
  assert.equal(controller.conversations[0].messages.length, 2);
  assert.equal(controller.conversations[0].messages[1].model, 'model-one');
  assert.match(document.getElementById('studio-chat-log').textContent, /Fixture answer 1/);
  assert.match(values.get('totn-conversations-v1'), /Explain photosynthesis/);

  await controller.activateModel('two');
  document.getElementById('studio-chat-input').value = 'Follow up';
  await controller.sendCurrentMessage();
  const chats = calls.filter(call => call.path === '/api/study/ai/general-chat/stream');
  assert.equal(chats[1].body.model, 'model-two');
  assert.deepEqual(chats[1].body.history, [{ role: 'user', content: 'Explain photosynthesis' }, { role: 'assistant', content: 'Fixture answer 1' }]);
  assert.equal(controller.conversations[0].messages[1].model, 'model-one');
  assert.equal(controller.conversations[0].messages[3].model, 'model-two');
});

test('a failed question remains visible but is excluded from the next complete history', async t => {
  let fail = true;
  const { controller, document, calls } = await harness(t, { onFetch: call => {
    if (call.path === '/api/study/ai/general-chat/stream' && fail) { fail = false; return json({ error: 'Fixture unavailable.' }, 503); }
  } });
  document.getElementById('studio-chat-input').value = 'First question';
  await controller.sendCurrentMessage();
  assert.equal(controller.conversations[0].messages.length, 1);
  assert.match(document.getElementById('studio-chat-error').textContent, /Fixture unavailable/);
  document.getElementById('studio-chat-input').value = 'Second question';
  await controller.sendCurrentMessage();
  const chats = calls.filter(call => call.path === '/api/study/ai/general-chat/stream');
  assert.deepEqual(chats[1].body.history, []);
  assert.deepEqual(controller.conversations[0].messages.map(message => message.role), ['user', 'user', 'assistant']);
});

test('leaving chat cancels a pending reply and keeps the question for a later bounded history', async t => {
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const { controller, document } = await harness(t, { onFetch: (call, { state }) => {
    if (call.path !== '/api/study/ai/general-chat/stream') return null;
    entered();
    return new Promise((resolve, reject) => call.options.signal.addEventListener('abort', () => reject(call.options.signal.reason), { once: true }));
  } });
  document.getElementById('studio-chat-input').value = 'Wait for this answer';
  const pending = controller.sendCurrentMessage();
  await started;
  controller.navigate('models');
  await pending;
  assert.equal(controller.chatPending, false);
  assert.equal(controller.conversations[0].messages.length, 1);
  assert.equal(controller.conversations[0].messages[0].content, 'Wait for this answer');
  controller.navigate('chat');
  assert.match(document.getElementById('studio-chat-error').textContent, /Reply stopped/);
});

test('Ink uses two models for an image: vision model reads, default text model answers, and original model returns', async t => {
  const visionStatus = (state) => ({
    available: true, activeId: state.activeId, activeModel: MODEL[state.activeId].alias,
    message: `${MODEL[state.activeId].alias} is ready.`,
    runtime: { state: 'ready', transitioning: false, activeId: state.activeId, activeModel: MODEL[state.activeId].alias, contextSize: 16384, contextSource: 'default-first', vision: state.activeId === 'two', diagnostic: '' },
    library: [{ ...MODEL.one, vision: false }, { ...MODEL.two, vision: true, available: true }], downloads: [], cloudInference: false,
  });
  const { controller, document, state, calls } = await harness(t, { onFetch: (call, { state }) => {
    if (call.path === '/api/models/status') return json(visionStatus(state));
    if (call.path === '/api/models/active') {
      state.activeId = call.body.id;
      return json(visionStatus(state));
    }
    if (call.path === '/api/study/ai/image/stream') {
      return sse([{ done: true, result: { text: 'Fixture OCR text', model: call.body.model, task: call.body.task } }]);
    }
    return null;
  } });
  await controller.refreshStatus();
  class FakeFileReader {
    readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; this.onload(); }
  }
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = FakeFileReader;
  t.after(() => { if (previousReader === undefined) delete globalThis.FileReader; else globalThis.FileReader = previousReader; });
  const fileInput = document.getElementById('studio-image-file');
  fileInput.files = [{ name: 'photo.jpg', type: 'image/jpeg', size: 32 }];
  fileInput.dispatchEvent({ type: 'change' });
  assert.match(document.getElementById('studio-attachment-name').textContent, /photo\.jpg/);
  assert.match(document.getElementById('studio-chat-status').textContent, /model-two will read the image; model-one will write the answer/);
  document.getElementById('studio-chat-input').value = 'Read the text in this image';
  document.getElementById('studio-chat-form').dispatchEvent({ type: 'submit' });
  await waitFor(() => controller.conversations[0]?.messages.length === 2, 'automatic image answer');
  const assistant = controller.conversations[0].messages[1];
  assert.equal(assistant.content, 'Fixture answer 1');
  assert.equal(assistant.model, 'model-one');
  assert.equal(assistant.visionModel, 'model-two');
  assert.equal(assistant.visionReading, 'Fixture OCR text');
  assert.equal(assistant.mode, 'image');
  const imageCall = calls.find(call => call.path === '/api/study/ai/image/stream');
  assert.equal(imageCall.body.model, 'model-two');
  assert.equal(imageCall.body.task, 'ocr');
  assert.equal(imageCall.body.image, 'data:image/jpeg;base64,AAAA');
  const attachCall = calls.find(call => call.path === '/api/study/attach');
  assert.equal(attachCall.body.filename, 'image-reading.txt');
  assert.equal(attachCall.options.headers['X-TOTN-Local'], '1');
  assert.match(Buffer.from(attachCall.body.data, 'base64').toString('utf8'), /Fixture OCR text/);
  const chatCall = calls.find(call => call.path === '/api/study/ai/general-chat/stream');
  assert.equal(chatCall.body.model, 'model-one');
  assert.equal(chatCall.body.message, 'Read the text in this image');
  assert.equal(chatCall.options.headers['X-TOTN-Attachment'], 'attachment-1');
  assert.equal(state.activeId, 'one');
  assert.equal(controller.status.activeModel, 'model-one');
  assert.match(document.getElementById('studio-chat-log').textContent, /Fixture answer 1/);
  assert.match(document.getElementById('studio-chat-log').textContent, /Image reading from model-two/);
  assert.match(document.getElementById('studio-chat-log').textContent, /Fixture OCR text/);
});

test('Ink uses the loaded second vision engine with the default model and does not switch the main model', async t => {
  const visionStatus = (state) => ({
    available: true, activeId: state.activeId, activeModel: MODEL[state.activeId].alias, message: 'ready',
    runtime: { state: 'ready', transitioning: false, activeId: state.activeId, activeModel: MODEL[state.activeId].alias, contextSize: 16384, contextSource: 'default-first', vision: false, diagnostic: '' },
    library: [{ ...MODEL.one, vision: false }, { ...MODEL.two, vision: true, available: true }], downloads: [], cloudInference: false,
  });
  const { controller, document, state, calls } = await harness(t, { onFetch: (call, { state }) => {
    if (call.path === '/api/models/status') return json(visionStatus(state));
    if (call.path === '/api/models/vision-status') return json({ state: 'ready', vision: true, activeModel: 'model-two' });
    if (call.path === '/api/study/ai/image/stream') {
      return sse([{ done: true, result: { text: 'Second engine image reading', model: call.body.model, task: call.body.task } }]);
    }
    return null;
  } });
  await controller.refreshStatus();
  class FakeFileReader {
    readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; this.onload(); }
  }
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = FakeFileReader;
  t.after(() => { if (previousReader === undefined) delete globalThis.FileReader; else globalThis.FileReader = previousReader; });
  const fileInput = document.getElementById('studio-image-file');
  fileInput.files = [{ name: 'photo.jpg', type: 'image/jpeg', size: 32 }];
  fileInput.dispatchEvent({ type: 'change' });
  assert.match(document.getElementById('studio-chat-status').textContent, /model-two will read the image; model-one will write the answer/);
  document.getElementById('studio-chat-input').value = 'What does this chart show?';
  document.getElementById('studio-chat-form').dispatchEvent({ type: 'submit' });
  await waitFor(() => controller.conversations[0]?.messages.length === 2, 'second engine image answer');
  const assistant = controller.conversations[0].messages[1];
  assert.equal(assistant.content, 'Fixture answer 1');
  assert.equal(assistant.model, 'model-one');
  assert.equal(assistant.visionModel, 'model-two');
  assert.equal(assistant.visionReading, 'Second engine image reading');
  assert.equal(calls.some(call => call.path === '/api/models/active'), false, 'main model stays loaded');
  assert.equal(calls.find(call => call.path === '/api/study/ai/image/stream').body.model, 'model-two');
  assert.equal(calls.find(call => call.path === '/api/study/ai/general-chat/stream').body.model, 'model-one');
  assert.equal(state.activeId, 'one');
});

test('Turning off two models for pictures keeps the previous single vision model image path', async t => {
  const visionStatus = (state) => ({
    available: true, activeId: state.activeId, activeModel: MODEL[state.activeId].alias, message: 'ready',
    runtime: { state: 'ready', transitioning: false, activeId: state.activeId, activeModel: MODEL[state.activeId].alias, contextSize: 16384, contextSource: 'default-first', vision: state.activeId === 'two', diagnostic: '' },
    library: [{ ...MODEL.one, vision: false }, { ...MODEL.two, vision: true, available: true }], downloads: [], cloudInference: false,
  });
  const { controller, document, state, calls } = await harness(t, { onFetch: (call, { state }) => {
    if (call.path === '/api/models/status') return json(visionStatus(state));
    if (call.path === '/api/models/active') { state.activeId = call.body.id; return json(visionStatus(state)); }
    if (call.path === '/api/study/ai/image/stream') {
      return sse([{ done: true, result: { text: 'Fixture OCR text', model: call.body.model, task: call.body.task } }]);
    }
    return null;
  } });
  await controller.refreshStatus();
  const toggle = document.getElementById('studio-use-two-models');
  toggle.checked = false;
  toggle.dispatchEvent({ type: 'change' });
  assert.equal(controller.settings.twoModelImages, false);
  class FakeFileReader {
    readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; this.onload(); }
  }
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = FakeFileReader;
  t.after(() => { if (previousReader === undefined) delete globalThis.FileReader; else globalThis.FileReader = previousReader; });
  const fileInput = document.getElementById('studio-image-file');
  fileInput.files = [{ name: 'photo.jpg', type: 'image/jpeg', size: 32 }];
  fileInput.dispatchEvent({ type: 'change' });
  assert.match(document.getElementById('studio-chat-status').textContent, /model-two will read this image/);
  document.getElementById('studio-chat-input').value = 'Read the text in this image';
  document.getElementById('studio-chat-form').dispatchEvent({ type: 'submit' });
  await waitFor(() => controller.conversations[0]?.messages.length === 2, 'single vision model answer');
  assert.equal(controller.conversations[0].messages[1].content, 'Fixture OCR text');
  assert.equal(controller.conversations[0].messages[1].model, 'model-two');
  assert.equal(calls.some(call => call.path === '/api/study/ai/general-chat/stream'), false);
  assert.equal(calls.some(call => call.path === '/api/study/attach'), false);
  assert.equal(state.activeId, 'two');
});

test('Ink Slides opens the guide inside the chat section and returns to the conversation', async t => {
  const { controller, document, events } = await harness(t);
  document.getElementById('studio-attach-slides').click();
  assert.equal(document.getElementById('study-view').hidden, false, 'Slides opens the Guide and a .pptx picker');
  document.getElementById('studio-slides-file').files = [{ name: 'lecture.pptx', size: 2048 }];
  document.getElementById('studio-slides-file').dispatchEvent({ type: 'change' });
  assert.equal(document.getElementById('study-view').hidden, false);
  assert.equal(document.getElementById('studio-chat-column').hidden, true);
  assert.equal(controller.currentView, 'chat');
  assert.ok(events.some(event => event.type === 'totn:guide-open'));
  const imported = events.find(event => event.type === 'totn:guide-import');
  assert.equal(imported?.detail?.file?.name, 'lecture.pptx');
  document.getElementById('study-back-chat').click();
  assert.equal(document.getElementById('study-view').hidden, true);
  assert.equal(document.getElementById('studio-chat-column').hidden, false);
  assert.ok(events.some(event => event.type === 'totn:guide-closed'));
});

test('Ink accepts pasted and dropped images, and a dropped .pptx opens the guide', async t => {
  const { document, events } = await harness(t);
  const image = { name: 'pasted.png', type: 'image/png', size: 40 };
  document.getElementById('studio-chat-input').dispatchEvent({ type: 'paste', clipboardData: { files: [image], items: [] }, preventDefault() {} });
  assert.match(document.getElementById('studio-attachment-name').textContent, /pasted\.png/);
  assert.equal(document.getElementById('studio-attachment').hidden, false);
  document.getElementById('studio-attachment-remove').click();
  assert.equal(document.getElementById('studio-attachment').hidden, true);
  const column = document.getElementById('studio-chat-column');
  column.dispatchEvent({ type: 'drop', dataTransfer: { files: [{ name: 'chart.jpg', type: 'image/jpeg', size: 64 }] }, preventDefault() {} });
  assert.match(document.getElementById('studio-attachment-name').textContent, /chart\.jpg/);
  document.getElementById('studio-attachment-remove').click();
  column.dispatchEvent({ type: 'drop', dataTransfer: { files: [{ name: 'deck.pptx', size: 4096 }] }, preventDefault() {} });
  assert.equal(document.getElementById('study-view').hidden, false);
  assert.ok(events.some(event => event.type === 'totn:guide-import' && event.detail?.file?.name === 'deck.pptx'));
});

test('Ink lets the user pick which installed vision model handles an image', async t => {
  const aliases = { one: 'model-one', two: 'model-two', three: 'model-three' };
  const status = state => ({
    available: true, activeId: state.activeId, activeModel: aliases[state.activeId], message: 'ready',
    runtime: { state: 'ready', transitioning: false, activeId: state.activeId, activeModel: aliases[state.activeId], contextSize: 16384, contextSource: 'default-first', vision: state.activeId !== 'one', diagnostic: '' },
    library: [
      { ...MODEL.one, id: 'one', alias: 'model-one', vision: false },
      { ...MODEL.two, id: 'two', alias: 'model-two', vision: true, available: true },
      { ...MODEL.two, id: 'three', alias: 'model-three', vision: true, available: true, default: false },
    ], downloads: [], cloudInference: false,
  });
  const { document, controller, state, calls, values } = await harness(t, { onFetch: (call, { state }) => {
    if (call.path === '/api/models/status') return json(status(state));
    if (call.path === '/api/models/active') { state.activeId = call.body.id; return json(status(state)); }
    return null;
  } });
  await controller.refreshStatus();
  class FakeFileReader { readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; this.onload(); } }
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = FakeFileReader;
  t.after(() => { if (previousReader === undefined) delete globalThis.FileReader; else globalThis.FileReader = previousReader; });
  const fileInput = document.getElementById('studio-image-file');
  fileInput.files = [{ name: 'photo.jpg', type: 'image/jpeg', size: 32 }];
  fileInput.dispatchEvent({ type: 'change' });
  assert.equal(document.getElementById('studio-vision-wrap').hidden, false);
  const select = document.getElementById('studio-vision-model');
  select.value = 'three';
  select.dispatchEvent({ type: 'change' });
  assert.equal(values.get('totn-vision-model-v1'), 'three');
  assert.match(document.getElementById('studio-chat-status').textContent, /model-three will read the image; model-one will write the answer/);
  document.getElementById('studio-chat-input').value = 'Describe this';
  await controller.sendCurrentMessage();
  const imageCall = calls.find(call => call.path === '/api/study/ai/image/stream');
  assert.equal(imageCall.body.model, 'model-three');
  assert.equal(calls.find(call => call.path === '/api/study/ai/general-chat/stream').body.model, 'model-one');
  assert.equal(state.activeId, 'one');
});

test('Ink pages can be renamed, deleted, copied, and exported', async t => {
  const names = ['Renamed page'];
  const { controller, document, window, values } = await harness(t, { prompt: () => names.shift() ?? null });
  controller.newConversation();
  document.getElementById('studio-chat-input').value = 'Explain gravity';
  await controller.sendCurrentMessage();
  const list = document.getElementById('studio-conversation-list');
  const rename = list.children[0].children[1].children[0];
  rename.click();
  assert.equal(controller.conversations[0].title, 'Renamed page');
  assert.match(values.get('totn-conversations-v1'), /Renamed page/);
  assert.match(document.getElementById('studio-chat-title').textContent, /Renamed page/);
  window.navigator = { clipboard: { writeText: async text => { window.clipboardText = text; } } };
  await controller.copyPage();
  assert.match(window.clipboardText, /You: Explain gravity/);
  assert.match(window.clipboardText, /Ink \(model-one\): Fixture answer 1/);
  assert.match(document.getElementById('studio-toast').textContent, /copied as text/);
  const before = values.get('totn-conversations-v1');
  assert.match(before, /Explain gravity/);
  controller.exportPage();
  assert.match(document.getElementById('studio-toast').textContent, /download started/);
  const remove = list.children[0].children[1].children[1];
  remove.click();
  assert.equal(controller.conversations.length, 0);
  assert.equal(controller.currentConversationId, null);
});

test('Ask in Ink carries a Guide section into a new Ink page', async t => {
  const { controller, document, window } = await harness(t);
  document.getElementById('studio-chat-input').value = 'Old text';
  controller.newConversation();
  window.dispatchEvent({ type: 'totn:ask-ink', detail: { title: 'Cell energy', body: 'Cells use glucose to make ATP.' } });
  assert.equal(controller.currentView, 'chat');
  assert.equal(controller.conversations.length, 2);
  assert.match(document.getElementById('studio-chat-input').value, /Cell energy/);
  assert.match(document.getElementById('studio-chat-input').value, /Cells use glucose to make ATP\./);
  assert.ok(document.getElementById('studio-chat-input').value.length <= 500);
});

test('Hub search, file listing, verified download polling, and cancellation use management APIs', async t => {
  const { controller, document, calls, state } = await harness(t, { pollIntervalMs: 1 });
  document.getElementById('hub-search-input').value = 'fixture';
  await controller.searchHub(submitEvent());
  assert.match(document.getElementById('hub-search-results').textContent, /Fixture GGUF repository/);
  await controller.showFiles('owner/repo');
  assert.match(document.getElementById('hub-files-list').textContent, /fixture.gguf/);
  await controller.startDownload(FILE);
  const start = calls.find(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.deepEqual(start.body, { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main', acknowledgeSlow: false });
  assert.equal(start.options.headers['X-TOTN-Local'], '1');
  assert.match(document.getElementById('hub-downloads').textContent, /1\.0 KiB\/s/);
  assert.match(document.getElementById('hub-downloads').textContent, /about 3 s left/);
  await waitFor(() => state.downloads[0]?.state === 'complete', 'download completion');
  assert.match(document.getElementById('hub-downloads').textContent, /Download verified/);

  state.jobState = 'downloading';
  await controller.startDownload(FILE);
  await controller.cancelDownload('job-1');
  assert.equal(state.downloads[0].state, 'cancelling');
  assert.ok(calls.some(call => call.path === '/api/models/downloads/cancel'));
});

test('saved catalog results show an offline notice in Library', async t => {
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/hub') return json({ repositories: [{ repo: 'owner/repo', name: 'Saved repository', gated: false }], cached: true, cachedAt: '2026-12-18T12:00:00.000Z' });
    if (call.path === '/api/models/hub/files') return json({ files: [FILE], cached: true, cachedAt: '2026-12-18T12:00:00.000Z' });
    return null;
  } });
  document.getElementById('hub-search-input').value = 'saved';
  await controller.searchHub(submitEvent());
  assert.match(document.getElementById('hub-search-status').textContent, /Offline: showing saved search results from 2026-12-18 12:00 UTC/);
  assert.match(document.getElementById('hub-search-results').textContent, /Saved repository/);
  await controller.showFiles('owner/repo');
  assert.match(document.getElementById('hub-files-list').textContent, /Offline: showing the saved file list from 2026-12-18 12:00 UTC/);
  assert.match(document.getElementById('hub-files-list').textContent, /fixture\.gguf/);
});

test('Compare models asks two installed models the same question side by side and restores the original', async t => {
  const { controller, document, calls, state } = await harness(t, { onFetch: (call, { statusPayload }) => {
    if (call.path !== '/api/models/status') return null;
    const payload = statusPayload();
    payload.library = [...payload.library, { ...MODEL.one, id: 'proj', alias: 'mmproj-x', name: 'Image reader', projector: true, available: true }];
    return json(payload);
  } });
  document.getElementById('studio-compare').click();
  const selectA = document.getElementById('studio-compare-a');
  const selectB = document.getElementById('studio-compare-b');
  assert.equal(selectA.children.length, 2, 'projector files are not offered for comparison');
  assert.equal(selectA.value, 'one');
  assert.equal(selectB.value, 'two');
  document.getElementById('studio-compare-prompt').value = 'What is a cell?';
  document.getElementById('studio-compare-run').click();
  await waitFor(() => document.getElementById('studio-compare-result').children.length === 2 && state.activeId === 'one', 'comparison to finish');
  const chats = calls.filter(call => call.path === '/api/study/ai/general-chat' && call.method === 'POST');
  assert.equal(chats.length, 2);
  assert.ok(chats.every(call => call.body.message === 'What is a cell?'));
  assert.deepEqual(chats.map(call => call.body.model), ['model-one', 'model-two']);
  assert.match(document.getElementById('studio-compare-result').textContent, /Compare answer for model-one/);
  assert.match(document.getElementById('studio-compare-result').textContent, /Compare answer for model-two/);
  assert.match(document.getElementById('studio-compare-status').textContent, /Restored Local model one/);
  assert.equal(controller.status.activeId, 'one');
});

test('slow-fit confirmation and local GGUF import preserve explicit user intent', async t => {
  let allow = false;
  const { controller, document, calls } = await harness(t, { confirm: () => allow });
  const slow = { ...FILE, fit: { label: 'May be slow', tone: 'warn' } };
  await controller.startDownload(slow);
  assert.equal(calls.some(call => call.path === '/api/models/downloads' && call.method === 'POST'), false);
  allow = true;
  await controller.startDownload(slow);
  const download = calls.find(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.equal(download.body.acknowledgeSlow, true);

  const file = { name: 'model.gguf', size: 32 };
  document.getElementById('hub-import-file').files = [file];
  await controller.importFile(submitEvent());
  const imported = calls.find(call => call.path === '/api/models/import');
  assert.equal(imported.method, 'POST');
  assert.equal(imported.options.body, file);
  assert.equal(imported.options.headers['Content-Type'], 'application/octet-stream');
  assert.equal(imported.options.headers['X-TOTN-Local'], '1');
  assert.match(document.getElementById('hub-import-status').textContent, /Import verified/);
});

test('saved conversations restore the latest selection automatically and literal markup remains text', async t => {
  const saved = JSON.stringify([
    { id: 'saved', title: '<img src=x onerror=alert(1)>', messages: [{ role: 'user', content: '<script>alert(1)</script>' }, { role: 'assistant', content: 'Safe text', model: 'model-one' }] },
    { id: 'older', title: 'Older conversation', messages: [{ role: 'user', content: 'Older question' }] },
  ]);
  const { controller, document } = await harness(t, { initialStorage: saved });
  assert.equal(controller.currentConversationId, 'saved', 'null currentId restores the first/most-recent saved conversation');
  assert.equal(document.getElementById('studio-chat-title').textContent, '<img src=x onerror=alert(1)>');
  assert.match(document.getElementById('studio-chat-log').textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(controller.conversations[0].messages[1].content, 'Safe text');
  controller.selectConversation('older');
  assert.equal(controller.currentConversationId, 'older');
  assert.match(document.getElementById('studio-chat-log').textContent, /Older question/);
});

test('unknown activation and an unavailable activated API never show a false ready message', async t => {
  const unknown = await harness(t);
  await unknown.controller.activateModel('missing');
  assert.equal(unknown.state.activeId, 'one');
  assert.equal(unknown.controller.status.activeId, 'one');
  assert.equal(unknown.controller.hubBusy, false);
  assert.match(unknown.document.getElementById('hub-error').textContent, /Unknown fixture model/);
  assert.equal(unknown.document.getElementById('studio-toast').hidden, true);
  assert.equal(unknown.document.getElementById('studio-toast').textContent, '');

  const unavailable = await harness(t, { onFetch: (call, { state, statusPayload }) => {
    if (call.path !== '/api/models/active') return null;
    state.activeId = call.body.id;
    state.runtimeState = 'error';
    return json({ ...statusPayload(), message: 'The local API is not ready.' });
  } });
  await unavailable.controller.activateModel('two');
  assert.equal(unavailable.state.activeId, 'two');
  assert.equal(unavailable.controller.status.available, false);
  assert.match(unavailable.document.getElementById('hub-error').textContent, /local API is not ready/);
  assert.equal(unavailable.document.getElementById('studio-toast').hidden, true);
  assert.doesNotMatch(unavailable.document.getElementById('studio-toast').textContent, /ready for local chat/);
});

test('a status failure preserves retry identity and a later refresh recovers', async t => {
  let failStatus = false;
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status' && failStatus) return json({ error: 'Fixture status offline.' }, 503);
    return null;
  } });
  failStatus = true;
  assert.equal(await controller.refreshStatus(), null);
  assert.equal(controller.status.available, false);
  assert.equal(controller.status.activeId, 'one');
  assert.equal(controller.status.activeModel, 'model-one');
  assert.equal(controller.status.library.length, 2);
  assert.equal(document.getElementById('hub-retry-model').disabled, false);
  assert.equal(document.getElementById('studio-chat-send').disabled, true);
  failStatus = false;
  await controller.refreshStatus();
  assert.equal(controller.status.available, true);
  assert.equal(controller.status.activeId, 'one');
});

test('download polling reconnects from a later status refresh after five failures', async t => {
  const pollIntervalMs = 1000000;
  let recover = false;
  const { controller, document, state, calls, timers } = await harness(t, { pollIntervalMs, onFetch: call => {
    if (call.path === '/api/models/downloads/job-1' && !recover) return json({ error: 'Fixture poll offline.' }, 503);
    return null;
  } });
  state.downloads = [{ id: 'job-1', repo: 'owner/repo', path: 'fixture.gguf', revision: 'main', state: 'downloading', received: 16, total: 32, percent: 50, message: 'Downloading fixture…' }];
  await controller.refreshStatus();
  for (let expected = 1; expected <= 5; expected++) {
    await fireTimer(timers, pollIntervalMs);
    await waitFor(() => downloadCalls(calls).length === expected, `poll failure ${expected}`);
    if (expected < 5) await waitFor(() => [...timers.values()].some(timer => timer.ms === pollIntervalMs), `next poll timer ${expected}`);
  }
  await waitFor(() => document.getElementById('hub-error').textContent.includes('Automatic reconnect'), 'reconnect feedback');
  assert.equal([...timers.values()].some(timer => timer.ms === pollIntervalMs), false);

  recover = true;
  await controller.refreshStatus();
  assert.equal([...timers.values()].filter(timer => timer.ms === pollIntervalMs).length, 1, 'refresh reconciles one replacement poller');
  await fireTimer(timers, pollIntervalMs);
  await waitFor(() => state.downloads[0]?.state === 'complete' && downloadCalls(calls).length === 6, 'reconnected completion');
  await waitFor(() => document.getElementById('studio-toast').textContent.includes('Download verified'), 'completion notification');
  assert.match(document.getElementById('studio-toast').textContent, /Download verified/);
});

test('destroy cancels a pending poll delay without a later download request', async t => {
  const pollIntervalMs = 1000000;
  const { controller, calls, timers } = await harness(t, { pollIntervalMs });
  await controller.startDownload(FILE);
  assert.equal([...timers.values()].some(timer => timer.ms === pollIntervalMs), true);
  const count = calls.length;
  controller.destroy();
  await new Promise(resolve => nativeSetTimeout(resolve, 10));
  assert.equal(calls.length, count);
  assert.equal(downloadCalls(calls).length, 0);
  assert.equal([...timers.values()].some(timer => timer.ms === pollIntervalMs), false);
});

test('destroy aborts an in-flight download status request', async t => {
  const pollIntervalMs = 1000000;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const { controller, calls, timers } = await harness(t, { pollIntervalMs, onFetch: call => {
    if (call.path !== '/api/models/downloads/job-1') return null;
    entered();
    return new Promise((resolve, reject) => call.options.signal.addEventListener('abort', () => reject(call.options.signal.reason), { once: true }));
  } });
  await controller.startDownload(FILE);
  await fireTimer(timers, pollIntervalMs);
  await started;
  const request = downloadCalls(calls)[0];
  controller.destroy();
  await waitFor(() => request.options.signal.aborted, 'poll request abortion');
  assert.equal(request.options.signal.aborted, true);
});

function findTag(node, tagName, label) {
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    if (current.tagName === tagName && (label === undefined || current.textContent === label)) return current;
    stack.push(...current.children);
  }
  return null;
}

test('Ink renders safe Markdown in replies and keeps raw HTML as text', async t => {
  const answer = '## Steps\n\nUse **bold** and `code`.\n\n- first\n- second\n\n```js\nconst x = 1;\n```\n\n<script>alert(1)</script>';
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/study/ai/general-chat/stream') return sse([{ done: true, result: { answer, model: call.body.model, historyExchanges: 0, historyTrimmed: false } }]);
  } });
  document.getElementById('studio-chat-input').value = 'Show formatting';
  await controller.sendCurrentMessage();
  const log = document.getElementById('studio-chat-log');
  for (const tag of ['H3', 'STRONG', 'CODE', 'LI', 'PRE']) assert.ok(findTag(log, tag), `${tag} is rendered in the reply`);
  assert.equal(findTag(log, 'SCRIPT'), null, 'raw HTML is not inserted as elements');
  assert.match(log.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(log.textContent, /const x = 1;/);
});

test('Ink can retry the last reply and edit the last question', async t => {
  const { controller, document, calls } = await harness(t);
  document.getElementById('studio-chat-input').value = 'First question';
  await controller.sendCurrentMessage();
  assert.equal(controller.conversations[0].messages[1].content, 'Fixture answer 1');
  findTag(document.getElementById('studio-chat-log'), 'BUTTON', 'Retry').click();
  await waitFor(() => controller.conversations[0].messages.length === 2
    && controller.conversations[0].messages[1].content === 'Fixture answer 2' && !controller.chatPending, 'retry answer');
  const chats = calls.filter(call => call.path === '/api/study/ai/general-chat/stream');
  assert.equal(chats.length, 2);
  assert.equal(chats[1].body.message, 'First question');
  assert.deepEqual(chats[1].body.history, []);
  findTag(document.getElementById('studio-chat-log'), 'BUTTON', 'Edit').click();
  assert.equal(controller.conversations[0].messages.length, 0);
  assert.equal(document.getElementById('studio-chat-input').value, 'First question');
});

test('Ink can ask a follow-up about the last image without attaching it again', async t => {
  const visionStatus = state => ({
    available: true, activeId: state.activeId, activeModel: MODEL[state.activeId].alias,
    message: `${MODEL[state.activeId].alias} is ready.`,
    runtime: { state: 'ready', transitioning: false, activeId: state.activeId, activeModel: MODEL[state.activeId].alias, contextSize: 16384, contextSource: 'default-first', vision: state.activeId === 'two', diagnostic: '' },
    library: [{ ...MODEL.one, vision: false }, { ...MODEL.two, vision: true, available: true }], downloads: [], cloudInference: false,
  });
  const { controller, document, calls, values } = await harness(t, { onFetch: (call, { state }) => {
    if (call.path === '/api/models/status') return json(visionStatus(state));
    if (call.path === '/api/models/active') { state.activeId = call.body.id; return json(visionStatus(state)); }
    if (call.path === '/api/study/ai/image/stream') return sse([{ done: true, result: { text: `Image answer ${calls.filter(item => item.path === '/api/study/ai/image/stream').length}`, model: call.body.model, task: call.body.task } }]);
    return null;
  } });
  await controller.refreshStatus();
  class FakeFileReader { readAsDataURL() { this.result = 'data:image/jpeg;base64,AAAA'; this.onload(); } }
  const previousReader = globalThis.FileReader;
  globalThis.FileReader = FakeFileReader;
  t.after(() => { if (previousReader === undefined) delete globalThis.FileReader; else globalThis.FileReader = previousReader; });
  const fileInput = document.getElementById('studio-image-file');
  fileInput.files = [{ name: 'photo.jpg', type: 'image/jpeg', size: 32 }];
  fileInput.dispatchEvent({ type: 'change' });
  document.getElementById('studio-chat-input').value = 'Read the text in this image';
  await controller.sendCurrentMessage();
  assert.equal(controller.conversations[0].messages.length, 2);
  const reuse = document.getElementById('studio-reuse-image');
  assert.equal(reuse.hidden, false);
  assert.match(reuse.textContent, /photo\.jpg/);
  reuse.click();
  assert.equal(reuse.getAttribute('aria-pressed'), 'true');
  document.getElementById('studio-chat-input').value = 'What colour is it?';
  assert.match(document.getElementById('studio-chat-status').textContent, /last image again/);
  await controller.sendCurrentMessage();
  const imageCalls = calls.filter(call => call.path === '/api/study/ai/image/stream');
  assert.equal(imageCalls.length, 2);
  assert.equal(imageCalls[1].body.image, imageCalls[0].body.image);
  assert.equal(imageCalls[1].body.question, 'What colour is it?');
  assert.equal(imageCalls[1].body.task, 'describe');
  assert.equal(controller.conversations[0].messages.length, 4);
  assert.equal(controller.conversations[0].messages[2].content, '[Image: photo.jpg] What colour is it?');
  assert.equal(controller.conversations[0].messages[3].mode, 'image');
  assert.doesNotMatch(values.get('totn-conversations-v1'), /base64,AAAA/);
  assert.equal(reuse.hidden, false, 'the last image stays available for more follow-ups');
});

test('Ink pages can be searched and exported or imported as JSON', async t => {
  const saved = JSON.stringify([
    { id: 'saved', title: 'Cell energy', messages: [{ role: 'user', content: 'Photosynthesis question' }, { role: 'assistant', content: 'Answer', model: 'model-one' }] },
    { id: 'older', title: 'Older conversation', messages: [{ role: 'user', content: 'Older question' }] },
  ]);
  const { controller, document, values } = await harness(t, { initialStorage: saved });
  const search = document.getElementById('studio-page-search');
  search.value = 'Photosynthesis';
  search.dispatchEvent({ type: 'input' });
  assert.equal(document.getElementById('studio-conversation-count').textContent, '1/2');
  assert.match(document.getElementById('studio-conversation-list').textContent, /Cell energy/);
  assert.doesNotMatch(document.getElementById('studio-conversation-list').textContent, /Older conversation/);
  search.value = 'nothing matches';
  search.dispatchEvent({ type: 'input' });
  assert.equal(document.getElementById('studio-conversation-list').textContent, '');
  assert.match(document.getElementById('studio-conversations-empty').textContent, /No Ink pages match/);
  search.value = '';
  search.dispatchEvent({ type: 'input' });
  controller.exportAllPages();
  assert.match(document.getElementById('studio-toast').textContent, /All Ink pages download started/);
  const fileInput = document.getElementById('studio-pages-file');
  fileInput.files = [{ name: 'pages.json', size: 120, text: async () => JSON.stringify({ format: 'totn-ink-pages', version: 1, pages: [
    { id: 'imported', title: 'Imported page', createdAt: '2026-12-18T12:00:00.000Z', updatedAt: '2026-12-18T12:00:00.000Z', messages: [{ role: 'user', content: 'Imported question' }] },
  ] }) }];
  fileInput.dispatchEvent({ type: 'change' });
  await waitFor(() => controller.conversations.some(page => page.id === 'imported'), 'imported page');
  assert.equal(controller.currentConversationId, 'imported');
  assert.match(document.getElementById('studio-conversation-list').textContent, /Imported page/);
  assert.match(document.getElementById('studio-toast').textContent, /1 Ink page imported/);
  assert.match(values.get('totn-conversations-v1'), /Imported question/);
});

test('Ink exposes voice, flashcards, clip, backup, restore, and PIN controls', async t => {
  const { controller, document } = await harness(t);
  for (const id of ['studio-voice-input', 'studio-flashcards', 'studio-clip', 'studio-backup', 'studio-restore', 'studio-restore-file', 'studio-lock']) {
    assert.ok(document.getElementById(id), `${id} is rendered`);
  }
  assert.equal(document.getElementById('studio-lock').hidden, true, 'PIN lock is hidden without a PIN');
  assert.equal(document.getElementById('studio-flashcards').disabled, true, 'flashcards are disabled without messages');
});

test('Ink enables flashcards after a reply and can open the flashcards dialog', async t => {
  const { controller, document } = await harness(t);
  document.getElementById('studio-chat-input').value = 'Make flashcards';
  await controller.sendCurrentMessage();
  assert.equal(document.getElementById('studio-flashcards').disabled, false);
  document.getElementById('studio-flashcards').click();
  assert.ok(document.getElementById('studio-flashcards-dialog'), 'flashcards dialog exists');
});

test('flashcards generation sends a valid general-chat payload and Due button reflects real cards', async t => {
  const { controller, document, calls } = await harness(t, { onFetch: async call => {
    if (call.path === '/api/study/ai/general-chat') {
      return json({ answer: '[{"q":"Q one","a":"A one"},{"q":"Q two","a":"A two"}]', model: 'model-one' });
    }
    return null;
  } });
  document.getElementById('studio-chat-input').value = 'Make flashcards';
  await controller.sendCurrentMessage();
  document.getElementById('studio-flashcards').click();
  // Wait for async generation to finish.
  await new Promise(resolve => setTimeout(resolve, 20));
  const dialog = document.getElementById('studio-flashcards-dialog');
  assert.equal(dialog.open, true, 'flashcards dialog opens');
  assert.match(document.getElementById('studio-flashcards-body').textContent, /Q one/, 'first card renders');
  assert.equal(document.getElementById('studio-flashcards-due').textContent, 'Due (2)', 'Due count matches real cards');
  const attachCall = calls.find(c => c.path === '/api/study/attach');
  assert.ok(attachCall, 'conversation attached for flashcards');
  const chatCall = calls.find(c => c.path === '/api/study/ai/general-chat');
  assert.ok(chatCall, 'general-chat called');
  assert.ok(chatCall.body.message.length <= 500, 'message fits general-chat limit');
  assert.deepEqual(chatCall.body.history, [], 'no history turns sent; conversation is attached');
});

test('flashcards dialog exposes an Export CSV button', async t => {
  const { document } = await harness(t);
  assert.ok(document.getElementById('studio-flashcards-export'), 'Export CSV button exists');
});

test('study view exposes progress tracking elements', async t => {
  assert.match(html, /id="study-progress"/);
  assert.match(html, /id="study-progress-fill"/);
  assert.match(html, /id="study-progress-text"/);
});

test('Ink custom assistant instructions persist and are sent only with the custom preset', async t => {
  const { controller, document, calls, values } = await harness(t);
  const preset = document.getElementById('studio-study-preset');
  preset.value = 'custom';
  preset.dispatchEvent({ type: 'change' });
  const instructions = document.getElementById('studio-custom-instructions');
  instructions.value = '  Be a patient tutor.  ';
  instructions.dispatchEvent({ type: 'input' });
  const saved = JSON.parse(values.get('totn-ink-settings-v1'));
  assert.equal(saved.preset, 'custom');
  assert.equal(saved.customInstructions, '  Be a patient tutor.  ');
  document.getElementById('studio-chat-input').value = 'What is a fraction?';
  await controller.sendCurrentMessage();
  const customCall = calls.filter(call => call.path === '/api/study/ai/general-chat/stream').at(-1);
  assert.equal(customCall.body.instructions, 'Be a patient tutor.');
  assert.equal(customCall.options.headers['X-TOTN-Preset'], 'custom');
  preset.value = 'concise';
  preset.dispatchEvent({ type: 'change' });
  document.getElementById('studio-chat-input').value = 'Second question';
  await controller.sendCurrentMessage();
  const presetCall = calls.filter(call => call.path === '/api/study/ai/general-chat/stream').at(-1);
  assert.equal(presetCall.body.instructions, undefined);
  assert.equal(presetCall.options.headers['X-TOTN-Preset'], 'concise');
});

test('Ink simple tools calculate days between two dates', async t => {
  let streams = 0;
  const { controller, document, calls } = await harness(t, { onFetch: call => {
    if (call.path !== '/api/study/ai/general-chat/stream') return null;
    streams++;
    if (streams === 1) {
      return sse([{ done: true, result: { answer: JSON.stringify({ tool: 'days_between', args: { start_date: '2026-12-31', end_date: '2027-01-10' } }), model: call.body.model, historyExchanges: 0, historyTrimmed: false } }]);
    }
    return sse([{ text: 'Ten days.' }, { done: true, result: { answer: 'Ten days.', model: call.body.model, historyExchanges: 0, historyTrimmed: false } }]);
  } });
  const tools = document.getElementById('studio-use-tools');
  tools.checked = true;
  tools.dispatchEvent({ type: 'change' });
  document.getElementById('studio-chat-input').value = 'How many days from 2026-12-31 to 2027-01-10?';
  await controller.sendCurrentMessage();
  const chats = calls.filter(call => call.path === '/api/study/ai/general-chat/stream');
  assert.equal(chats.length, 2);
  assert.match(chats[0].body.message, /days_between\(start_date, end_date\)/);
  assert.match(chats[1].body.message, /Tool result: 10/);
  assert.equal(controller.conversations[0].messages.at(-1).content, 'Ten days.');
});

test('Ink settings persist useNotes and useTools toggles', async t => {
  const { controller, document, values } = await harness(t);
  document.getElementById('studio-use-notes').checked = true;
  document.getElementById('studio-use-notes').dispatchEvent({ type: 'change' });
  document.getElementById('studio-use-tools').checked = true;
  document.getElementById('studio-use-tools').dispatchEvent({ type: 'change' });
  const saved = JSON.parse(values.get('totn-ink-settings-v1'));
  assert.equal(saved.useNotes, true);
  assert.equal(saved.useTools, true);
});


test('empty installed model list renders a download link that starts the default model download', async t => {
  const { controller, document, calls } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: true, activeId: 'one', activeModel: 'model-one',
        message: 'ready', runtime: { state: 'ready', transitioning: false, activeId: 'one', activeModel: 'model-one', contextSize: 16384, contextSource: 'default-first', diagnostic: '' },
        library: [], downloads: [], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const list = document.getElementById('hub-installed-list');
  assert.match(list.textContent, /No model records are available/);
  function findAnchor(node) { const stack = [node]; while (stack.length) { const current = stack.pop(); if (current.tagName === 'A') return current; stack.push(...(current.children || [])); } return null; }
  const link = findAnchor(list);
  assert.ok(link, 'download link is rendered');
  assert.match(link.textContent, /Download Qwen3 4B model into the app/);
  link.click();
  await new Promise(resolve => setTimeout(resolve, 20));
  const start = calls.find(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.ok(start, 'clicking the link starts a download');
  assert.equal(start.body.repo, 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF');
  assert.equal(start.body.path, 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
  assert.equal(document.getElementById('hub-error').textContent, '');
});

test('download link is visible when no usable model is installed', async t => {
  const unusable = { id: 'missing', alias: 'missing-model', name: 'Missing model', relativePath: 'missing.gguf', size: 1024, sha256: 'm'.repeat(64), source: 'import', default: false, available: false, fit: { label: 'Likely fits', tone: 'ok' } };
  const { controller, document, calls } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: false, activeId: '', activeModel: '',
        message: 'No usable model', runtime: { state: 'stopped', transitioning: false, activeId: '', activeModel: '', contextSize: 0, contextSource: 'default-first', diagnostic: '' },
        library: [unusable], downloads: [], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const list = document.getElementById('hub-installed-list');
  assert.match(list.textContent, /No usable model is installed/);
  function findAnchor(node) { const stack = [node]; while (stack.length) { const current = stack.pop(); if (current.tagName === 'A') return current; stack.push(...(current.children || [])); } return null; }
  const link = findAnchor(list);
  assert.ok(link, 'download link is rendered');
  assert.match(link.textContent, /Download Qwen3 4B model into the app/);
  link.click();
  await new Promise(resolve => setTimeout(resolve, 20));
  const start = calls.find(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.ok(start, 'clicking the link starts a download');
});

test('default download link switches to Resume when a cancelled partial job exists', async t => {
  const unusable = { id: 'missing', alias: 'missing-model', name: 'Missing model', relativePath: 'missing.gguf', size: 1024, sha256: 'm'.repeat(64), source: 'import', default: false, available: false, fit: { label: 'Likely fits', tone: 'ok' } };
  const partialJob = { id: 'job-partial', repo: 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF', path: 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf', revision: 'main', state: 'cancelled', received: 1024 * 1024 * 7, total: 2497280736, percent: 0, message: 'Download cancelled. You can resume from where it stopped.' };
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: false, activeId: '', activeModel: '',
        message: 'No usable model', runtime: { state: 'stopped', transitioning: false, activeId: '', activeModel: '', contextSize: 0, contextSource: 'default-first', diagnostic: '' },
        library: [unusable], downloads: [partialJob], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const list = document.getElementById('hub-installed-list');
  function findAnchor(node) { const stack = [node]; while (stack.length) { const current = stack.pop(); if (current.tagName === 'A') return current; stack.push(...(current.children || [])); } return null; }
  const link = findAnchor(list);
  assert.ok(link, 'download link is rendered');
  assert.match(link.textContent, /Resume Qwen3 4B model into the app/);
});

test('cancelled download activity shows a Resume button with the partial size', async t => {
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: true, activeId: 'one', activeModel: 'model-one',
        message: 'ready', runtime: { state: 'ready', transitioning: false, activeId: 'one', activeModel: 'model-one', contextSize: 16384, contextSource: 'default-first', diagnostic: '' },
        library: Object.values(MODEL), downloads: [{ id: 'job-1', repo: 'owner/repo', path: 'fixture.gguf', revision: 'main', state: 'cancelled', received: 1024 * 1024 * 7, total: 32, percent: 0, message: 'Download cancelled. You can resume from where it stopped.' }], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const downloads = document.getElementById('hub-downloads');
  assert.match(downloads.textContent, /Resume \(/);
});

test('default download link uses a scanned partial file when the job is evicted', async t => {
  const unusable = { id: 'missing', alias: 'missing-model', name: 'Missing model', relativePath: 'missing.gguf', size: 1024, sha256: 'm'.repeat(64), source: 'import', default: false, available: false, fit: { label: 'Likely fits', tone: 'ok' } };
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: false, activeId: '', activeModel: '',
        message: 'No usable model', runtime: { state: 'stopped', transitioning: false, activeId: '', activeModel: '', contextSize: 0, contextSource: 'default-first', diagnostic: '' },
        library: [unusable], downloads: [], partials: [{ relativePath: 'hub/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf', size: 1024 * 1024 * 7 }], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const list = document.getElementById('hub-installed-list');
  function findAnchor(node) { const stack = [node]; while (stack.length) { const current = stack.pop(); if (current.tagName === 'A') return current; stack.push(...(current.children || [])); } return null; }
  const link = findAnchor(list);
  assert.ok(link, 'download link is rendered');
  assert.match(link.textContent, /Resume Qwen3 4B model into the app/);
});

test('evicted partial shows a resume action in download activity', async t => {
  const { controller, document } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: true, activeId: 'one', activeModel: 'model-one',
        message: 'ready', runtime: { state: 'ready', transitioning: false, activeId: 'one', activeModel: 'model-one', contextSize: 16384, contextSource: 'default-first', diagnostic: '' },
        library: Object.values(MODEL), downloads: [], partials: [{ relativePath: 'hub/owner/repo/other.gguf', size: 1024 * 1024 * 3, meta: { repo: 'owner/repo', path: 'other.gguf', revision: 'main', acknowledgeSlow: false } }], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const downloads = document.getElementById('hub-downloads');
  assert.match(downloads.textContent, /Resume \(/);
  assert.match(downloads.textContent, /other\.gguf/);
});

test('evicted partial without sidecar derives repo and path from its path', async t => {
  const { controller, document, calls } = await harness(t, { onFetch: call => {
    if (call.path === '/api/models/status') {
      return json({
        available: true, activeId: 'one', activeModel: 'model-one',
        message: 'ready', runtime: { state: 'ready', transitioning: false, activeId: 'one', activeModel: 'model-one', contextSize: 16384, contextSource: 'default-first', diagnostic: '' },
        library: Object.values(MODEL), downloads: [], partials: [{ relativePath: 'hub/owner/repo/other.gguf', size: 1024 * 1024 * 3 }], cloudInference: false,
      });
    }
    return null;
  } });
  controller.navigate('models');
  const downloads = document.getElementById('hub-downloads');
  function findButton(node) { if (node.tagName === 'BUTTON' && /Resume/.test(node.textContent)) return node; for (const child of node.children || []) { const found = findButton(child); if (found) return found; } return null; }
  const resume = findButton(downloads);
  assert.ok(resume, 'resume button rendered');
  resume.click();
  await new Promise(resolve => setTimeout(resolve, 50));
  const start = calls.find(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.ok(start, 'clicking resume starts a download');
  assert.equal(start.body.repo, 'owner/repo');
  assert.equal(start.body.path, 'other.gguf');
});

const emptyModelStatus = () => ({
  available: false, activeId: '', activeModel: '',
  message: 'No usable model', runtime: { state: 'stopped', transitioning: false, activeId: '', activeModel: '', contextSize: 0, contextSource: 'default-first', diagnostic: '' },
  library: [], downloads: [], cloudInference: false,
});
const noModelHarness = (t, options = {}) => harness(t, {
  ...options,
  onFetch: call => call.path === '/api/models/status' ? json(emptyModelStatus()) : null,
});

test('first-run tutorial leads to a model choice when no usable model is installed, and Download starts the default model', async t => {
  const { document, controller, calls, storage } = await noModelHarness(t);
  assert.equal(document.getElementById('studio-tutorial').open, true);
  document.getElementById('studio-tutorial-start').click();
  assert.equal(document.getElementById('studio-tutorial').open, false);
  assert.equal(storage.getItem('totn-tutorial-seen-v1'), '1');
  assert.equal(document.getElementById('studio-model-choice').open, true);
  assert.equal(storage.getItem('totn-model-choice-seen-v1'), null);
  document.getElementById('studio-model-choice-download').click();
  await waitFor(() => calls.some(call => call.path === '/api/models/downloads' && call.method === 'POST'), 'default model download');
  const start = calls.find(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.equal(start.body.repo, 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF');
  assert.equal(start.body.path, 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
  assert.equal(document.getElementById('studio-model-choice').open, false);
  assert.equal(storage.getItem('totn-model-choice-seen-v1'), '1');
  assert.equal(controller.currentView, 'models');
  assert.equal(document.getElementById('hub-error').textContent, '');
});

test('model choice Import my own file opens Library and the .gguf picker without starting a download', async t => {
  const { document, controller, calls, storage } = await noModelHarness(t);
  let pickerOpened = 0;
  document.getElementById('hub-import-file').addEventListener('click', () => { pickerOpened++; });
  document.getElementById('studio-tutorial-start').click();
  assert.equal(document.getElementById('studio-model-choice').open, true);
  document.getElementById('studio-model-choice-import').click();
  assert.equal(pickerOpened, 1);
  assert.equal(document.getElementById('studio-model-choice').open, false);
  assert.equal(storage.getItem('totn-model-choice-seen-v1'), '1');
  assert.equal(controller.currentView, 'models');
  assert.equal(calls.some(call => call.path === '/api/models/downloads' && call.method === 'POST'), false);
});

test('model choice Later and Escape close without a download, and Escape on the tour still shows the choice', async t => {
  const later = await noModelHarness(t);
  later.document.getElementById('studio-tutorial').dispatchEvent({ type: 'cancel' });
  assert.equal(later.document.getElementById('studio-tutorial').open, false);
  assert.equal(later.document.getElementById('studio-model-choice').open, true);
  later.document.getElementById('studio-model-choice-later').click();
  assert.equal(later.document.getElementById('studio-model-choice').open, false);
  assert.equal(later.storage.getItem('totn-model-choice-seen-v1'), '1');
  assert.equal(later.controller.currentView, 'chat');
  assert.equal(later.calls.some(call => call.path === '/api/models/downloads' && call.method === 'POST'), false);

  const escape = await noModelHarness(t);
  escape.document.getElementById('studio-tutorial-start').click();
  escape.document.getElementById('studio-model-choice').dispatchEvent({ type: 'cancel' });
  assert.equal(escape.document.getElementById('studio-model-choice').open, false);
  assert.equal(escape.storage.getItem('totn-model-choice-seen-v1'), '1');
  assert.equal(escape.controller.currentView, 'chat');
});

test('model choice is skipped when a usable model is already installed', async t => {
  const { document, storage } = await harness(t);
  document.getElementById('studio-tutorial-start').click();
  assert.equal(document.getElementById('studio-tutorial').open, false);
  assert.equal(document.getElementById('studio-model-choice').open, false);
  assert.equal(storage.getItem('totn-model-choice-seen-v1'), '1');
});

test('study.html contains the LAN reconnect banner logic', () => {
  assert.match(html, /lan-reconnect-banner/);
  assert.match(html, /pollHealthAndReload/);
  assert.match(html, /showReconnectBanner/);
  assert.match(html, /api\/health/);
});

test('Library download source selector sends the ModelScope mirror only when chosen', async t => {
  const { controller, document, calls } = await harness(t);
  assert.ok(document.getElementById('hub-download-source'), 'source selector exists');
  await controller.startDownload(FILE);
  const starts = () => calls.filter(call => call.path === '/api/models/downloads' && call.method === 'POST');
  assert.deepEqual(starts().at(-1).body, { repo: 'owner/repo', path: 'fixture.gguf', revision: 'main', acknowledgeSlow: false });
  document.getElementById('hub-download-source').value = 'modelscope';
  await controller.startDownload(FILE);
  assert.equal(starts().at(-1).body.source, 'modelscope');
  assert.equal(starts().at(-1).body.acknowledgeSlow, false);
});

test('study.html lists native multimodal models with the recommended Qwen2.5-VL 3B link and tutorial', () => {
  assert.match(html, /Native multimodal models/);
  assert.match(html, /Qwen2\.5-VL-3B-Instruct-GGUF/);
  assert.match(html, /mmproj-Qwen2\.5-VL-3B-Instruct-Q8_0\.gguf/);
  assert.match(html, /native multimodal model \(short tutorial\)/i);
  assert.match(html, /InternVL3-2B-Instruct-GGUF/);
});


test('reportError sends minimal payload only when enabled', async (t) => {
  const { controller, calls } = await harness(t);
  controller.reportError('Boom', new Error('secret detail'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.filter(call => call.path === '/api/error-report').length, 0, 'no report when disabled');
  controller.settings.errorReporting = true;
  controller.reportError('Boom', new Error('secret detail'));
  await new Promise(resolve => setTimeout(resolve, 0));
  const reports = calls.filter(call => call.path === '/api/error-report');
  assert.equal(reports.length, 1, 'one report when enabled');
  assert.deepEqual(reports[0].body, { title: 'Boom', name: 'Error' }, 'minimal payload');
});

test('GPU settings screen loads saved values, saves, and restarts on request', async t => {
  const { document, calls } = await harness(t, {
    onFetch: call => {
      if (call.path === '/api/runtime/gpu-settings' && call.method === 'GET') {
        return json({ settings: { useGpu: 'auto', gpuLayers: 20 }, gpuAvailable: true, platform: 'win32' });
      }
      if (call.path === '/api/runtime/gpu-settings' && call.method === 'POST') {
        return json({ settings: call.body, gpuAvailable: true, platform: 'win32', restartRequired: true });
      }
      if (call.path === '/api/runtime/restart' && call.method === 'POST') return json({ restarted: true });
      return null;
    },
  });
  const open = document.getElementById('hub-gpu-settings');
  assert.ok(open, 'GPU settings button exists in the Library runtime card');
  open.click();
  await waitFor(() => document.getElementById('studio-gpu-use').value === 'auto', 'GPU settings load');
  assert.equal(document.getElementById('studio-gpu-use').value, 'auto');
  assert.equal(document.getElementById('studio-gpu-layers').value, '20');
  assert.match(document.getElementById('studio-gpu-note').textContent, /Vulkan GPU is available/);
  document.getElementById('studio-gpu-use').value = 'off';
  document.getElementById('studio-gpu-layers').value = '';
  document.getElementById('studio-gpu-save').click();
  await waitFor(() => calls.some(call => call.path === '/api/runtime/restart' && call.method === 'POST'), 'GPU settings restart');
  const saved = calls.find(call => call.path === '/api/runtime/gpu-settings' && call.method === 'POST');
  assert.deepEqual(saved.body, { useGpu: 'off', gpuLayers: 'auto' });
  assert.equal(saved.options.headers['X-TOTN-Local'], '1');
  assert.match(document.getElementById('studio-gpu-status').textContent, /restarting.*Reload/i);
  const before = calls.filter(call => call.path === '/api/runtime/gpu-settings' && call.method === 'POST').length;
  document.getElementById('studio-gpu-layers').value = '1000';
  document.getElementById('studio-gpu-save-only').click();
  assert.match(document.getElementById('studio-gpu-status').textContent, /0 to 999/);
  assert.equal(calls.filter(call => call.path === '/api/runtime/gpu-settings' && call.method === 'POST').length, before);
  document.getElementById('studio-gpu-layers').value = '';
  document.getElementById('studio-gpu-use').value = 'auto';
  document.getElementById('studio-gpu-save-only').click();
  await waitFor(() => /Saved\. Restart TOTN/.test(document.getElementById('studio-gpu-status').textContent), 'save-only message');
  const savedOnly = calls.filter(call => call.path === '/api/runtime/gpu-settings' && call.method === 'POST').at(-1);
  assert.deepEqual(savedOnly.body, { useGpu: 'auto', gpuLayers: 'auto' });
  assert.equal(calls.filter(call => call.path === '/api/runtime/restart').length, 1);
  document.getElementById('studio-gpu-close').click();
});
