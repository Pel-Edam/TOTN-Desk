import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const MODEL = 'Qwen3-4B-Instruct-2507';
const html = await readFile(new URL('./study.html', import.meta.url), 'utf8');
const browserSource = await readFile(new URL('./study.mjs', import.meta.url), 'utf8');
const studyDataUrl = new URL('./study-data.mjs', import.meta.url).href;
const nativeSetTimeout = globalThis.setTimeout;
const nativeClearTimeout = globalThis.clearTimeout;
const delay = ms => new Promise(resolve => nativeSetTimeout(resolve, ms));
let moduleCounter = 0;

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
    this.checked = false;
    this.value = '';
    this.open = false;
    this.files = [];
    this._id = '';
    this._text = '';
  }
  set id(value) { this._id = String(value); this.ownerDocument.ids.set(this._id, this); }
  get id() { return this._id; }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  set textContent(value) { this.detachChildren(); this._text = String(value ?? ''); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const index = this.parentNode.children.indexOf(this);
    return this.parentNode.children[index + 1] || null;
  }
  detachChildren() { for (const child of this.children) child.parentNode = null; this.children = []; }
  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === 'string') {
        const text = node;
        node = new FakeElement('#text', this.ownerDocument);
        node.textContent = text;
      }
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(child => child !== node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.detachChildren(); this._text = ''; this.append(...nodes); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  insertBefore(node, reference) {
    if (!reference) return this.append(node);
    const index = this.children.indexOf(reference);
    if (index < 0) throw new Error('Reference node is not a child');
    if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(child => child !== node);
    node.parentNode = this;
    this.children.splice(index, 0, node);
    return node;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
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
  requestSubmit() { this.dispatchEvent({ type: 'submit', target: this }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  scrollIntoView() {}
  focus() {}
  matches(selector) {
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector === '[data-pending]') return this.dataset.pending !== undefined;
    return this.tagName === selector.toUpperCase();
  }
  querySelectorAll(selector) {
    const selectors = selector.split(',').map(value => value.trim());
    const found = [];
    const visit = node => {
      for (const child of node.children) {
        if (child.tagName !== '#TEXT' && selectors.some(value => child.matches(value))) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class FakeDocument {
  constructor() { this.ids = new Map(); this.body = new FakeElement('body', this); }
  createElement(tagName) { return new FakeElement(tagName, this); }
  getElementById(id) { return this.ids.get(id) || null; }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }
  querySelector(selector) { return this.body.querySelector(selector); }
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

function fixtureDeck(count = 5) {
  return {
    title: 'Fixture lecture', sourceName: 'fixture.pptx', warnings: [],
    sections: Array.from({ length: count }, (_, index) => ({
      slideNumber: index + 1,
      title: `Fixture slide ${index + 1}`,
      points: [`Readable source point ${index + 1}.`],
      speakerNotes: index === 0 ? 'Fixture speaker note.' : '',
      explanation: '', explanationAi: null, warnings: [], hidden: false,
    })),
  };
}

async function createHarness({ status, configure, explain, generalChat, sectionCount = 5 } = {}) {
  const document = new FakeDocument();
  for (const match of html.matchAll(/<([a-zA-Z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = document.createElement(match[1]);
    element.id = match[2];
    element.hidden = /\shidden(?:\s|=|>|\/)/.test(match[0]);
    element.disabled = /\sdisabled(?:\s|=|>|\/)/.test(match[0]);
    document.body.append(element);
  }
  const storage = new Map();
  const localStorage = {
    getItem: key => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  };
  const windowListeners = new Map();
  const window = {
    addEventListener(type, listener) {
      const list = windowListeners.get(type) || [];
      list.push(listener);
      windowListeners.set(type, list);
    },
  };
  const calls = [];
  const timers = new Set();
  let importerCalls = 0;
  const readPptx = async () => { importerCalls++; return fixtureDeck(sectionCount); };
  const fetch = async (url, options = {}) => {
    const path = String(url);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path, body });
    if (path === '/api/study/ai/status') return json(typeof status === 'function' ? status() : status || {
      available: true, models: [{ name: MODEL }], message: 'Fixture model ready.',
    });
    if (path === '/api/study/sample') return new Response(new Uint8Array([1, 2, 3]));
    if (path === '/api/study/ai/configure') {
      if (configure) return configure(body);
      return json({ title: 'AI fixture title', includeNotes: true, includeQuestions: true, fontSize: 'large', model: body.model });
    }
    if (path === '/api/study/ai/explain') {
      if (explain) return explain(body);
      return json({ explanation: `AI explanation for ${body.title}`, model: body.model });
    }
    if (path === '/api/study/ai/explain-batch') {
      const explanations = [];
      for (const slide of body.slides) {
        if (!explain) { explanations.push({ explanation: `AI explanation for ${slide.title}`, model: body.model }); continue; }
        const result = await explain({ model: body.model, ...slide });
        if (!result.ok) return result;
        explanations.push(await result.json());
      }
      return json({ explanations, model: body.model });
    }
    if (path === '/api/study/ai/general-chat') {
      if (generalChat) return generalChat(body);
      return json({ answer: 'General fixture answer.', model: body.model, historyExchanges: body.history.length / 2, historyTrimmed: false });
    }
    throw new Error(`Unexpected browser fetch: ${path}`);
  };
  const globals = {
    document, window, localStorage, fetch, __totnReadPptx: readPptx,
    matchMedia: () => ({ matches: false }),
    confirm: () => true,
    setTimeout: (callback, ms, ...args) => {
      const timer = nativeSetTimeout(() => { timers.delete(timer); callback(...args); }, ms);
      timer.unref?.();
      timers.add(timer);
      return timer;
    },
    clearTimeout: timer => { nativeClearTimeout(timer); timers.delete(timer); },
  };
  const descriptors = new Map();
  for (const [key, value] of Object.entries(globals)) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const until = async (action, message, timeout = 3000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const value = await action();
      if (value) return value;
      await delay(5);
    }
    throw new Error(`Timed out: ${message}`);
  };
  const load = async () => {
    const source = browserSource
      .replace("import { readPptx, readTextDeck, readPdf } from './pptx-import.mjs';", 'const readPptx = globalThis.__totnReadPptx; const readTextDeck = globalThis.__totnReadTextDeck || ((text, name) => ({ title: name, sourceName: name, sections: [{ id: \'section-1\', slideNumber: 1, title: \'Section 1\', points: [text], speakerNotes: \'\', explanation: \'\', warnings: [], hidden: false, images: [], charts: [], smartArt: [] }], warnings: [] })); const readPdf = globalThis.__totnReadPdf || ((buf, name) => ({ title: name, sourceName: name, sections: [{ id: \'page-1\', slideNumber: 1, title: name, points: [\'pdf text\'], speakerNotes: \'\', explanation: \'\', warnings: [], hidden: false, images: [], charts: [], smartArt: [] }], warnings: [] }));')
      .replace("from './study-data.mjs'", `from ${JSON.stringify(studyDataUrl)}`);
    assert.notEqual(source, browserSource, 'the harness must inject only the importer and absolute data-module URL');
    assert.ok(source.includes('const readPptx = globalThis.__totnReadPptx;'));
    await import(`data:text/javascript;base64,${Buffer.from(`${source}\n// browser harness ${++moduleCounter}`).toString('base64')}`);
    await until(() => calls.some(call => call.path === '/api/study/ai/status') && !document.getElementById('study-sample').disabled, 'initial AI status');
  };
  const save = () => {
    for (const listener of windowListeners.get('pagehide') || []) listener({ type: 'pagehide' });
  };
  const formInput = (id, value) => {
    const element = document.getElementById(id);
    element.value = value;
    document.getElementById('study-edit-form').dispatchEvent({ type: 'input', target: element });
  };
  const chatInput = value => {
    const element = document.getElementById('study-chat-question');
    element.value = value;
    element.dispatchEvent({ type: 'input', target: element });
  };
  const restore = () => {
    save();
    for (const timer of timers) nativeClearTimeout(timer);
    timers.clear();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
  return { document, localStorage, calls, until, load, save, formInput, chatInput, restore, importerCalls: () => importerCalls };
}

test('actual study browser module executes active-local-model workflows with injected deck/AI fixtures', async t => {
  await t.test('offline and wrong-model status refuse import before reading or generation', async () => {
    for (const status of [
      { available: false, models: [], message: 'Offline fixture.' },
      { available: true, models: [{ name: 'fixture:3b' }], message: 'Wrong model fixture.' },
    ]) {
      const h = await createHarness({ status });
      try {
        await h.load();
        h.document.getElementById('study-sample').click();
        await h.until(() => !h.document.getElementById('study-error').hidden, 'offline import error');
        assert.match(h.document.getElementById('study-error').textContent, /Local AI is required/);
        assert.equal(h.document.querySelectorAll('.guide-section').length, 0);
        assert.equal(h.importerCalls(), 0);
        assert.equal(h.calls.filter(call => call.path.includes('/configure') || call.path.includes('/explain')).length, 0);
        assert.equal(h.document.getElementById('study-chat-send').disabled, true);
      } finally { h.restore(); }
    }
  });

  await t.test('exhausted AI configuration creates no guide and starts no explanation', async () => {
    const h = await createHarness({ configure: () => json({ error: 'Fixture settings exhausted retry.' }, 502) });
    try {
      await h.load();
      h.document.getElementById('study-sample').click();
      await h.until(() => h.document.getElementById('study-error').textContent.includes('Fixture settings exhausted retry'), 'configuration error');
      assert.equal(h.importerCalls(), 1);
      assert.equal(h.document.querySelectorAll('.guide-section').length, 0);
      assert.equal(h.calls.filter(call => call.path === '/api/study/ai/explain').length, 0);
    } finally { h.restore(); }
  });

  await t.test('automatic settings/explanations, attribution-preserving review, retry, and slide-free chat execute', async () => {
    const h = await createHarness();
    try {
      await h.load();
      h.document.getElementById('study-sample').click();
      await h.until(() => h.document.querySelectorAll('.guide-explanation').length === 5
        && !h.document.getElementById('study-sample').disabled, 'automatic guide completion');
      assert.equal(h.document.getElementById('study-document-title').textContent, 'AI fixture title');
      assert.equal(h.document.getElementById('study-document').classList.contains('large-reading'), true);
      assert.equal(h.document.querySelectorAll('.guide-questions').length, 0);
      assert.equal(h.document.querySelectorAll('.guide-points').length, 0);
      assert.equal(h.document.querySelectorAll('.guide-context').length, 0);
      assert.doesNotMatch(h.document.getElementById('study-document').textContent, /Key points|Speaker notes|Self-check prompts/);
      assert.equal(h.document.querySelectorAll('.guide-ai-attribution').length, 5);
      const aiCalls = h.calls.filter(call => ['/api/study/ai/configure', '/api/study/ai/explain', '/api/study/ai/explain-batch'].includes(call.path));
      assert.deepEqual(aiCalls.map(call => call.path), ['/api/study/ai/configure', '/api/study/ai/explain-batch', '/api/study/ai/explain-batch']);
      assert.deepEqual(Object.keys(aiCalls[0].body).sort(), ['model', 'slideCount', 'slides', 'title']);
      assert.equal(aiCalls[0].body.slideCount, 5);
      assert.equal(aiCalls[0].body.slides.length, 5);
      assert.deepEqual(aiCalls.slice(1).map(call => call.body.slides.length), [3, 2]);
      for (const call of aiCalls.slice(1)) {
        assert.deepEqual(Object.keys(call.body).sort(), ['model', 'slides']);
        for (const slide of call.body.slides) assert.deepEqual(Object.keys(slide).sort(), ['points', 'speakerNotes', 'title']);
      }
      h.save();
      let saved = JSON.parse(h.localStorage.getItem('totn-study-guide-v1'));
      assert.deepEqual(saved.guide.settings, { includeNotes: true, includeQuestions: true, fontSize: 'large' });
      assert.ok(saved.guide.sections.every(section => section.explanationAi?.model === MODEL));

      h.document.querySelectorAll('.guide-edit-button')[1].click();
      const changed = `${h.document.getElementById('study-edit-points').value}\nReviewed source addition.`;
      h.formInput('study-edit-points', changed);
      assert.match(h.document.getElementById('study-edit-attribution').textContent, /AI-assisted/);
      h.document.getElementById('study-edit-form').requestSubmit();
      assert.match(h.document.querySelectorAll('.guide-explanation')[1].textContent, /AI-assisted explanation/);
      h.save();
      saved = JSON.parse(h.localStorage.getItem('totn-study-guide-v1'));
      assert.equal(saved.guide.sections[1].explanationAi.model, MODEL, 'source editing preserves attribution');

      h.document.querySelectorAll('.guide-ai-button')[1].click();
      h.document.getElementById('study-ai-generate').click();
      await h.until(() => !h.document.getElementById('study-ai-draft').hidden, 'corrective draft');
      h.document.getElementById('study-ai-use').click();
      h.document.getElementById('study-edit-form').requestSubmit();
      assert.match(h.document.querySelectorAll('.guide-explanation')[1].textContent, /AI explanation for Fixture slide 2/);
      assert.match(h.document.querySelectorAll('.guide-explanation')[1].textContent, /AI-assisted explanation/);

      h.document.getElementById('study-new').click();
      h.document.getElementById('study-chat-open').click();
      h.chatInput('Explain a general topic.');
      h.document.getElementById('study-chat-form').requestSubmit();
      await h.until(() => h.document.getElementById('study-chat-log').children.filter(node => node.classList.contains('assistant')).length === 1, 'first general answer');
      h.chatInput('Explain that another way.');
      h.document.getElementById('study-chat-form').requestSubmit();
      await h.until(() => h.document.getElementById('study-chat-log').children.filter(node => node.classList.contains('assistant')).length === 2, 'general follow-up');
      const chatCalls = h.calls.filter(call => call.path === '/api/study/ai/general-chat');
      assert.equal(chatCalls.length, 2);
      assert.deepEqual(Object.keys(chatCalls[0].body).sort(), ['history', 'message', 'model']);
      assert.equal(chatCalls[1].body.history.length, 2);
      assert.doesNotMatch(JSON.stringify(chatCalls), /Fixture slide|Readable source|speakerNotes|slideNumber/);
      h.document.getElementById('study-chat-clear').click();
      assert.equal(h.document.getElementById('study-chat-log').children.length, 0);
      h.save();
      assert.equal(h.localStorage.getItem('totn-study-guide-v1'), null, 'neither an empty guide nor chat is persisted');
      assert.ok(h.calls.every(call => call.path.startsWith('/api/')), 'browser module makes only local relative API requests');
    } finally { h.restore(); }
  });

  await t.test('the active library alias and generation receipts survive automatic and edited explanations', async () => {
    const active = 'fixture:active';
    const generationId = '123e4567-e89b-42d3-a456-426614174000';
    const h = await createHarness({
      status: { available: true, activeModel: active, models: [{ name: MODEL }, { name: active }], message: 'Active fixture ready.' },
      explain: body => json({ explanation: `Active explanation for ${body.title}`, model: body.model, generationId }),
    });
    try {
      await h.load();
      h.document.getElementById('study-sample').click();
      await h.until(() => h.document.querySelectorAll('.guide-explanation').length === 5 && !h.document.getElementById('study-sample').disabled, 'active-model guide');
      const aiCalls = h.calls.filter(call => ['/api/study/ai/configure', '/api/study/ai/explain', '/api/study/ai/explain-batch'].includes(call.path));
      assert.ok(aiCalls.every(call => call.body.model === active));
      h.save();
      let saved = JSON.parse(h.localStorage.getItem('totn-study-guide-v1'));
      assert.ok(saved.guide.sections.every(section => section.explanationAi.model === active && section.explanationAi.generationId === generationId));

      h.document.querySelectorAll('.guide-ai-button')[1].click();
      h.document.getElementById('study-ai-generate').click();
      await h.until(() => !h.document.getElementById('study-ai-draft').hidden, 'active-model draft');
      h.document.getElementById('study-ai-use').click();
      h.document.getElementById('study-edit-form').requestSubmit();
      h.save();
      saved = JSON.parse(h.localStorage.getItem('totn-study-guide-v1'));
      assert.deepEqual(saved.guide.sections[1].explanationAi, { model: active, generationId });

      h.document.getElementById('study-chat-open').click();
      h.chatInput('Use the active model.');
      h.document.getElementById('study-chat-form').requestSubmit();
      await h.until(() => h.document.getElementById('study-chat-log').children.some(node => node.classList.contains('assistant')), 'active-model chat');
      const chat = h.calls.find(call => call.path === '/api/study/ai/general-chat');
      assert.equal(chat.body.model, active);
    } finally { h.restore(); }
  });

  await t.test('a supplied unconfirmed active identity never falls back to the preferred default', async () => {
    for (const activeModel of ['unconfirmed-model', '']) {
      const h = await createHarness({ status: { available: true, activeModel, models: [{ name: MODEL }], message: 'Unconfirmed fixture identity.' } });
      try {
        await h.load();
        assert.match(h.document.getElementById('study-ai-status').textContent, /no active library model was confirmed/i);
        h.document.getElementById('study-sample').click();
        await h.until(() => !h.document.getElementById('study-error').hidden, 'unconfirmed-model import refusal');
        assert.match(h.document.getElementById('study-error').textContent, /Local AI is required/);
        assert.equal(h.importerCalls(), 0);
        assert.equal(h.calls.filter(call => call.path.includes('/configure') || call.path.includes('/explain')).length, 0);
      } finally { h.restore(); }
    }
  });

  await t.test('a 30-slide import sends eight configuration samples but explains all 30 sections', async () => {
    const h = await createHarness({ sectionCount: 30 });
    try {
      await h.load();
      h.document.getElementById('study-sample').click();
      await h.until(() => h.document.querySelectorAll('.guide-explanation').length === 30
        && !h.document.getElementById('study-sample').disabled, '30-slide automatic guide');
      const configuration = h.calls.find(call => call.path === '/api/study/ai/configure');
      assert.equal(configuration.body.slideCount, 30);
      assert.equal(configuration.body.slides.length, 8);
      assert.equal(h.calls.filter(call => call.path === '/api/study/ai/explain-batch').length, 10);
      assert.equal(h.calls.filter(call => call.path === '/api/study/ai/explain').length, 0);
      h.save();
      const saved = JSON.parse(h.localStorage.getItem('totn-study-guide-v1'));
      assert.equal(saved.guide.sections.length, 30);
    } finally { h.restore(); }
  });

  await t.test('study chat omits an over-long earlier answer as a complete pair', async () => {
    let answer = 0;
    const h = await createHarness({ generalChat: body => {
      answer++;
      return json({ answer: answer === 1 ? 'x'.repeat(2001) : 'Short follow-up answer.', model: body.model, historyExchanges: body.history.length / 2, historyTrimmed: false });
    } });
    try {
      await h.load();
      h.document.getElementById('study-chat-open').click();
      h.chatInput('First question');
      h.document.getElementById('study-chat-form').requestSubmit();
      await h.until(() => h.document.getElementById('study-chat-log').children.some(node => node.classList.contains('assistant')), 'long first answer');
      h.chatInput('Follow-up question');
      h.document.getElementById('study-chat-form').requestSubmit();
      await h.until(() => h.document.getElementById('study-chat-log').children.filter(node => node.classList.contains('assistant')).length === 2, 'short follow-up');
      const chats = h.calls.filter(call => call.path === '/api/study/ai/general-chat');
      assert.deepEqual(chats[1].body.history, []);
    } finally { h.restore(); }
  });

  await t.test('four-part AI explanations render as a lead, term list, and callouts in the preview', async () => {
    const explanation = [
      'In plain words: Photosynthesis turns light energy into stored sugar.',
      'Key terms: chloroplast — where photosynthesis happens; chlorophyll: the green pigment; thylakoid',
      'Example: A solar panel captures light the way chlorophyll does.',
      'Remember: Light reactions make ATP and NADPH.',
    ].join('\n');
    const h = await createHarness({ explain: body => json({ explanation, model: body.model }) });
    try {
      await h.load();
      h.document.getElementById('study-sample').click();
      await h.until(() => h.document.querySelectorAll('.guide-explanation').length === 5 && !h.document.getElementById('study-sample').disabled, 'structured preview');
      const first = h.document.querySelectorAll('.guide-explanation')[0];
      assert.ok(first.querySelector('.guide-lead').textContent.includes('Photosynthesis turns light energy'));
      assert.equal(first.querySelectorAll('li').length, 3);
      assert.ok(first.querySelectorAll('.guide-terms')[0].textContent.includes('chlorophyll'));
      assert.equal(first.querySelectorAll('.guide-label').length, 3);
      assert.equal(first.querySelectorAll('.guide-callout').length, 2);
      assert.ok(first.querySelector('.guide-callout').textContent.includes('Example'));
      assert.ok(first.textContent.includes('Remember'));
      assert.ok(first.textContent.includes('AI-assisted explanation'));
      assert.ok(first.textContent.includes('Local model:'));
    } finally { h.restore(); }
  });
});
