import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { createAppServer } from './server.mjs';
import { createStudyAi } from './study-ai.mjs';
import { createPptx } from './pptx.mjs';
import { ModelError } from './model-library.mjs';

// The bundled Node 20 runtime does not expose WebSocket unless this opt-in flag is present. Relaunch only
// the test harness, before either fixture server is created; the application itself never needs this flag.
if (typeof globalThis.WebSocket === 'undefined') {
  if (!process.allowedNodeEnvironmentFlags.has('--experimental-websocket')) {
    throw new Error('This Edge harness requires Node with --experimental-websocket support.');
  }
  const child = spawnSync(process.execPath, [
    '--experimental-websocket', fileURLToPath(import.meta.url), ...process.argv.slice(2),
  ], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

const MODEL = 'Qwen3-4B-Instruct-2507';
const SECOND = 'fixture-local-2';
const MODEL_FILE = 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf';
const GUIDE_TITLE = 'AI-selected Thirty-slide Fixture';
let aiMode = 'offline';
let activeId = 'default';
let activeAlias = MODEL;
let activeFile = MODEL_FILE;
let cancelledGenerations = 0;
const modelCalls = [];
const fixtureBreakdown = {
  plain: 'TEST FIXTURE - plants convert light energy into chemical energy.',
  terms: ['Chlorophyll means the green pigment that catches the light', 'Glucose means the sugar the plant makes'],
  example: 'Analogy - think of a solar-powered kitchen. This analogy is only a learning aid.',
  remember: 'The energy is stored, not created. Literal <img src=x onerror=alert(1)> stays text.',
};

const runtime = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  const reply = (value, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
  if (aiMode === 'offline') return reply({ error: 'Fixture runtime offline' }, 503);
  if (request.url === '/v1/models') {
    return reply({ object: 'list', data: [{ id: activeAlias, object: 'model', owned_by: 'llamacpp', meta: { size: 2_497_280_736, n_params: 4_000_000_000 } }] });
  }
  if (request.url === '/props') return reply({
    model_path: `C:\\TOTN\\models\\${activeFile}`, model_type: 'qwen3', n_layer: 36,
    n_ctx: 16384, total_size: 2_497_280_736,
  });
  if (request.url === '/v1/chat/completions') {
    modelCalls.push({ body, alias: activeAlias });
    const schemaName = body.response_format?.json_schema?.name;
    if (aiMode === 'slow' && schemaName === 'general_chat') {
      response.on('close', () => { if (!response.writableEnded) cancelledGenerations++; });
      return;
    }
    if (aiMode === 'error') return reply({ error: 'Internal fixture error' }, 500);
    const structured = value => reply({ model: activeAlias, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: typeof value === 'string' ? value : JSON.stringify(value) } }] });
    if (schemaName === 'guide_configuration') return structured({
      title: GUIDE_TITLE, includeNotes: true, includeQuestions: true, fontSize: 'large',
    });
    if (schemaName === 'general_chat') return structured({ answer: `GENERAL CHAT FIXTURE — ${activeAlias}. Literal <img src=x onerror=alert(1)> remains text.` });
    if (schemaName === 'breakdown_batch') {
      const payload = JSON.parse(body.messages[1].content.replace(/\n\/no_think$/, ''));
      return structured({ explanations: payload.slides.map(() => fixtureBreakdown) });
    }
    return structured(fixtureBreakdown);
  }
  reply({ error: 'Unknown test endpoint' }, 404);
});
await new Promise(resolve => runtime.listen(0, '127.0.0.1', resolve));
const runtimeOrigin = `http://127.0.0.1:${runtime.address().port}`;

const runtimeStatus = () => ({
  state: 'ready', transitioning: false, activeId, activeModel: activeAlias, activeName: activeAlias,
  contextSize: 16384, contextSource: 'default-first', port: 4318, threads: 4,
  runtime: 'fixture', localOnly: true, message: `${activeAlias} fixture ready`, error: null, diagnostic: '',
});
const modelRuntime = {
  status: runtimeStatus,
  assertActive(alias) {
    if (alias !== activeAlias) throw new ModelError(409, `The active fixture is ${activeAlias}.`, 'MODEL_NOT_ACTIVE');
    return { id: activeId, alias: activeAlias };
  },
  async activate(id) {
    if (!['default', 'two'].includes(id)) throw new ModelError(404, 'Unknown fixture model.', 'MODEL_NOT_FOUND');
    activeId = id;
    activeAlias = id === 'two' ? SECOND : MODEL;
    activeFile = id === 'two' ? 'fixture-local-2.gguf' : MODEL_FILE;
    return runtimeStatus();
  },
  get activeId() { return activeId; },
  get transitioning() { return false; },
};
const records = [
  { id: 'default', alias: MODEL, name: 'TOTN default fixture', relativePath: MODEL_FILE, fileName: MODEL_FILE, size: 2_497_280_736, sha256: '1'.repeat(64), source: 'bundled', default: true, origin: null, available: true, fit: { label: 'Likely fits', tone: 'ok' } },
  { id: 'two', alias: SECOND, name: 'Local model two', relativePath: 'imported/fixture-local-2.gguf', fileName: 'fixture-local-2.gguf', size: 32, sha256: '2'.repeat(64), source: 'import', default: false, origin: null, available: true, fit: { label: 'Likely fits', tone: 'ok' } },
];
const modelLibrary = {
  async list() { return records.map(record => ({ ...record })); },
  listDownloads() { return []; },
  async searchHub() { return []; },
  async searchHubResult() { return { repositories: [], cached: false, cachedAt: null }; },
  async hubFiles() { return []; },
  async hubFilesResult() { return { files: [], cached: false, cachedAt: null }; },
  startDownload() { throw new ModelError(409, 'Not used in this UI fixture.', 'FIXTURE'); },
  getDownload() { throw new ModelError(404, 'Not used in this UI fixture.', 'FIXTURE'); },
  cancelDownload() { throw new ModelError(409, 'Not used in this UI fixture.', 'FIXTURE'); },
  async importStream() { throw new ModelError(409, 'Not used in this UI fixture.', 'FIXTURE'); },
  async remove() { throw new ModelError(409, 'Not used in this UI fixture.', 'FIXTURE'); },
};
const studyAi = createStudyAi({ fetchImpl: (url, options) => {
  assert.ok(url.startsWith('http://127.0.0.1:4318/'));
  return fetch(url.replace('http://127.0.0.1:4318', runtimeOrigin), options);
} });
const app = createAppServer({ studyAi, modelRuntime, modelLibrary });
await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.address().port}`;

const outputRoot = fileURLToPath(new URL('./.test-output/', import.meta.url));
await mkdir(outputRoot, { recursive: true });
const resultPath = join(outputRoot, 'studio-ui-last-run.json');
const output = await mkdtemp(join(outputRoot, 'studio-ui-'));
const samplePath = join(output, 'Thirty-slide fixture.pptx');
const sampleBytes = createPptx({
  title: 'Thirty-slide fixture', theme: 'paper',
  slides: Array.from({ length: 30 }, (_, index) => ({
    id: `fixture-${index + 1}`, kind: 'content', title: `Fixture slide ${index + 1}`,
    bullets: [`Readable source point ${index + 1}.`], notes: `Fixture speaker note ${index + 1}.`,
  })),
});
await writeFile(samplePath, sampleBytes);
let runPassed = false;
let edgeConnected = false;
let nativePdfStructureValidated = false;
let failure;
const profile = await mkdtemp(join(tmpdir(), 'totn-studio-ui-'));
const edgeRoots = [
  process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.ProgramW6432, process.env.LOCALAPPDATA,
  'C:\\Program Files (x86)', 'C:\\Program Files',
].filter(Boolean);
const edgeCandidates = [...new Set(edgeRoots.map(root => win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')))];
let edgeExecutable = null;
for (const candidate of edgeCandidates) {
  try { if ((await stat(candidate)).isFile()) { edgeExecutable = candidate; break; } } catch {}
}
if (!edgeExecutable) {
  console.log('SKIP studio UI: Microsoft Edge was not found');
  process.exit(0);
}
const browser = spawn(edgeExecutable, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--metrics-recording-only',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let browserError;
let browserClosed = false;
browser.on('error', error => { browserError = error; });
browser.once('close', () => { browserClosed = true; });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(action, message, timeout = 30000) {
  const end = Date.now() + timeout;
  let lastError;
  while (Date.now() < end) {
    if (browserError) throw browserError;
    try { const result = await action(); if (result) return result; } catch (error) { lastError = error; }
    await pause(80);
  }
  throw new Error(`Timed out: ${message}${lastError ? ` (last error: ${lastError.message})` : ''}`);
}
let ws;
let browserWs;
const pending = new Map();
const browserPending = new Map();
let counter = 0;
const exceptions = [];
const requests = [];
const rejectPending = (pendingRequests, error) => {
  for (const request of pendingRequests.values()) { clearTimeout(request.timer); request.reject(error); }
  pendingRequests.clear();
};
const sendCommand = (socket, pendingRequests, method, params = {}) => new Promise((resolve, reject) => {
  const id = ++counter;
  const timer = setTimeout(() => { pendingRequests.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 30000);
  pendingRequests.set(id, { resolve, reject, timer });
  try { socket.send(JSON.stringify({ id, method, params })); }
  catch (error) { clearTimeout(timer); pendingRequests.delete(id); reject(error); }
});
const command = (method, params) => sendCommand(ws, pending, method, params);
const browserCommand = (method, params) => sendCommand(browserWs, browserPending, method, params);
const openSocket = socket => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('CDP WebSocket connection timed out')), 30000);
  socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
  socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket connection failed')); }, { once: true });
  socket.addEventListener('close', () => { clearTimeout(timer); reject(new Error('CDP WebSocket closed before opening')); }, { once: true });
});
const closeSocket = socket => {
  if (!socket || socket.readyState === WebSocket.CLOSED) return;
  try { socket.close(); } catch {}
};
const attachSocket = (socket, pendingRequests, pageEvents = false) => {
  socket.addEventListener('message', event => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.id) {
      const request = pendingRequests.get(data.id);
      if (!request) return;
      clearTimeout(request.timer);
      pendingRequests.delete(data.id);
      if (data.error) request.reject(new Error(data.error.message));
      else request.resolve(data.result);
      return;
    }
    if (!pageEvents) return;
    if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails);
    else if (data.method === 'Network.requestWillBeSent') requests.push(data.params.request.url);
    else if (data.method === 'Page.javascriptDialogOpening') command('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });
  socket.addEventListener('close', () => rejectPending(pendingRequests, new Error('CDP socket closed')));
  socket.addEventListener('error', () => rejectPending(pendingRequests, new Error('CDP socket error')));
};
const evaluate = async expression => {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
};
const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
const setInput = (id, value) => evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', {bubbles:true})); })()`);
const fileInput = async (id, files) => {
  const root = await command('DOM.getDocument');
  const node = await command('DOM.querySelector', { nodeId: root.root.nodeId, selector: `#${id}` });
  await command('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
};
const sendStudioMessage = async text => {
  await setInput('studio-chat-input', text);
  await evaluate("document.getElementById('studio-chat-form').requestSubmit()");
};
const clickInstalledModel = name => until(() => evaluate(`(() => {
  const card = Array.from(document.querySelectorAll('#hub-installed-list .hub-model-card')).find(item => item.textContent.includes(${JSON.stringify(name)}));
  const button = card?.querySelector('button');
  if (!button || button.disabled) return false;
  button.click();
  return true;
})()`), `enabled Load button for ${name}`);
const waitForStudyModel = alias => until(() => evaluate(`(() => {
  const readyText = ${JSON.stringify(`${alias} is ready`)};
  return !document.getElementById('study-choose').disabled && document.getElementById('study-ai-status').textContent.includes(readyText);
})()`), `Guide ready for ${alias}`);
const waitForStudioModel = alias => until(() => evaluate(`(() => {
  const input = document.getElementById('studio-chat-input');
  return !input.disabled && document.getElementById('studio-chat-status').textContent.includes(${JSON.stringify(`${alias} is ready`)});
})()`), `Chat workspace ready for ${alias}`);
const waitForDownload = (name, validate, timeout = 120000) => until(async () => {
  const names = await readdir(output);
  if (!names.includes(name) || names.some(file => file.endsWith('.crdownload'))) return null;
  const bytes = await readFile(join(output, name));
  return await validate(bytes) ? bytes : null;
}, `completed download ${name}`, timeout);
const screenshot = async (name, fullPage = false) => {
  const result = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage, fromSurface: true });
  await writeFile(join(output, name), Buffer.from(result.data, 'base64'));
};

try {
  const port = await until(async () => Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]), 'browser startup');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(10000) })).json();
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(10000) })).json();
  const pageTarget = targets.find(target => target.type === 'page');
  if (!pageTarget?.webSocketDebuggerUrl || !version.webSocketDebuggerUrl) throw new Error('Edge did not expose both page and browser CDP targets.');
  ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  attachSocket(ws, pending, true);
  await openSocket(ws);
  edgeConnected = true;
  browserWs = new WebSocket(version.webSocketDebuggerUrl);
  attachSocket(browserWs, browserPending);
  await openSocket(browserWs);
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Network.enable');
  await command('DOM.enable');
  await browserCommand('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output });
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });

  await command('Page.navigate', { url: origin + '/' });
  await until(() => evaluate("document.readyState === 'complete' && Boolean(document.getElementById('studio-chat-form'))"), 'root redirect and studio load');
  await until(() => evaluate("document.getElementById('studio-tutorial').open === true"), 'first-run tutorial shown');
  await click('studio-tutorial-start');
  await until(() => evaluate("document.getElementById('studio-tutorial').open === false"), 'tutorial dismissed');
  assert.ok(await evaluate("localStorage.getItem('totn-tutorial-seen-v1') === '1'"), 'tutorial marked seen');
  assert.equal(await evaluate('location.pathname'), '/study');
  assert.equal(await evaluate("document.getElementById('chat-view').hidden"), false);
  assert.equal(await evaluate("document.getElementById('study-view').hidden"), true);
  assert.equal(await evaluate("document.getElementById('models-view').hidden"), true);
  assert.equal(await evaluate("(() => { const ids = Array.from(document.querySelectorAll('[id]')).map(el => el.id); return new Set(ids).size === ids.length; })()"), true);
  await until(() => evaluate("!document.getElementById('studio-connection-text').textContent.includes('Checking')"), 'initial offline status');

  await click('studio-attach-slides');
  await until(() => evaluate("!document.getElementById('study-sample').disabled && !document.getElementById('study-ai-status').textContent.includes('Checking local AI')"), 'offline Study status settled');
  await click('study-sample');
  await until(() => evaluate("!document.getElementById('study-choose').disabled && !document.getElementById('study-error').hidden"), 'offline import refusal');
  assert.match(await evaluate("document.getElementById('study-error').textContent"), /Local AI is required/);
  assert.equal(await evaluate("document.querySelectorAll('.guide-section').length"), 0);
  assert.equal(modelCalls.length, 0, 'offline import never reaches generation');
  await click('study-ai-setup-open');
  const setup = await evaluate("document.getElementById('study-ai-setup').textContent");
  assert.match(setup, /Library/);
  assert.match(setup, /Start TOTN\.bat/);
  assert.doesNotMatch(setup, /required exact|Do not start with a different/i);
  await click('study-ai-setup-close');

  aiMode = 'ready';
  await click('nav-chat');
  await until(() => evaluate("document.getElementById('studio-chat-status').textContent.startsWith('Qwen3-4B-Instruct-2507 is ready.')"), 'chat status ready');
  await sendStudioMessage('Explain quantum computing in simple terms.');
  await until(() => evaluate("document.querySelectorAll('#studio-chat-log .assistant').length === 1 && document.getElementById('studio-chat-stop').hidden"), 'persistent general chat');
  let general = modelCalls.findLast(call => call.body.response_format?.json_schema?.name === 'general_chat');
  assert.equal(general.alias, MODEL);
  assert.doesNotMatch(JSON.stringify(general.body.messages), /Fixture slide|speakerNotes|slideNumber/);
  assert.equal(await evaluate("document.querySelector('#studio-chat-log img') === null"), true);
  await command('Page.reload');
  await until(() => evaluate("document.readyState === 'complete' && document.querySelectorAll('#studio-chat-log .assistant').length === 1"), 'conversation restored after reload');
  assert.match(await evaluate("document.getElementById('studio-chat-log').textContent"), /GENERAL CHAT FIXTURE/);
  assert.ok(await evaluate("localStorage.getItem('totn-conversations-v1').includes('quantum computing')"));

  await click('nav-models');
  await until(() => evaluate("document.querySelectorAll('#hub-installed-list .hub-model-card').length === 2"), 'installed model cards');
  await clickInstalledModel('Local model two');
  await until(() => evaluate("document.getElementById('studio-model-name').textContent === 'fixture-local-2' && document.getElementById('hub-retry-model').disabled === false"), 'active model switch');
  await click('nav-chat');
  await waitForStudioModel(SECOND);
  await sendStudioMessage('Explain that another way.');
  await until(() => evaluate("document.querySelectorAll('#studio-chat-log .assistant').length === 2 && document.getElementById('studio-chat-stop').hidden"), 'switched-model follow-up');
  general = modelCalls.findLast(call => call.body.response_format?.json_schema?.name === 'general_chat');
  assert.equal(general.alias, SECOND);
  assert.deepEqual(general.body.messages.slice(1, 3).map(message => message.role), ['user', 'assistant']);
  assert.match(await evaluate("document.getElementById('studio-chat-log').textContent"), new RegExp(MODEL));
  assert.match(await evaluate("document.getElementById('studio-chat-log').textContent"), new RegExp(SECOND));

  await click('studio-attach-slides');
  await waitForStudyModel(SECOND);
  const batchStart = modelCalls.filter(call => call.body.response_format?.json_schema?.name === 'breakdown_batch').length;
  await fileInput('study-file', [samplePath]);
  await until(() => evaluate("document.querySelectorAll('.guide-section').length === 30 && document.querySelectorAll('.guide-explanation').length === 30 && document.getElementById('study-ai-progress').hidden && !document.getElementById('study-choose').disabled"), '30-slide configuration and explanations', 120000);
  const configuration = modelCalls.findLast(call => call.body.response_format?.json_schema?.name === 'guide_configuration');
  const configurationPayload = JSON.parse(configuration.body.messages[1].content.replace(/\n\/no_think$/, ''));
  assert.equal(configurationPayload.slideCount, 30);
  assert.equal(configurationPayload.slides.length, 8);
  assert.equal(modelCalls.filter(call => call.body.response_format?.json_schema?.name === 'breakdown_batch').length - batchStart, 10);
  assert.equal(await evaluate("document.getElementById('study-document-title').textContent"), GUIDE_TITLE);
  assert.equal(await evaluate("document.querySelectorAll('.guide-ai-attribution').length"), 30);

  await click('study-save');
  const guideName = `${GUIDE_TITLE}.totn-study.json`;
  const guideBytes = await waitForDownload(guideName, bytes => {
    try {
      const value = JSON.parse(bytes.toString('utf8'));
      return value.format === 'totn-study-guide' && value.version === 1 && value.guide?.sections?.length === 30;
    } catch { return false; }
  });
  const saved = JSON.parse(guideBytes.toString('utf8'));
  assert.equal(saved.guide.sections.length, 30);
  assert.ok(saved.guide.sections.every(section => section.explanationAi?.model === SECOND && section.explanationAi?.generationId));

  await evaluate("document.querySelectorAll('.guide-edit-button')[0].click()");
  await setInput('study-edit-explanation', `${saved.guide.sections[0].explanation}\nMy reviewed correction.`);
  await evaluate("document.getElementById('study-edit-form').requestSubmit()");
  assert.match(await evaluate("document.querySelectorAll('.guide-section')[0].querySelector('.guide-explanation').textContent"), /AI-assisted/);
  assert.match(await evaluate("document.querySelectorAll('.guide-section')[0].querySelector('.guide-explanation').textContent"), /My reviewed correction/);
  await until(() => evaluate("document.getElementById('study-edit-dialog').open === false && !document.getElementById('study-pdf').disabled"), 'edited guide ready for PDF');
  await click('study-pdf');
  const pdfName = `${GUIDE_TITLE} - study guide.pdf`;
  const pdfBytes = await waitForDownload(pdfName, bytes => bytes.length >= 8
    && /^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString('ascii'))
    && /%%EOF\s*$/.test(bytes.subarray(-1024).toString('ascii')), 120000);
  assert.ok(pdfBytes.length > 8);
  nativePdfStructureValidated = true;
  assert.deepEqual(await readFile(samplePath), sampleBytes, 'import and PDF export never change the source PowerPoint');

  await click('nav-models');
  await until(() => evaluate("document.querySelectorAll('#hub-installed-list .hub-model-card').length === 2"), 'model cards before stale-receipt switch');
  await clickInstalledModel('TOTN default fixture');
  await until(() => evaluate("document.getElementById('studio-model-name').textContent === 'Qwen3-4B-Instruct-2507'"), 'switch away from receipt model');
  await click('studio-attach-slides');
  await waitForStudyModel(MODEL);
  await click('study-pdf');
  await until(() => evaluate("document.getElementById('study-error').textContent.includes('receipt') && !document.getElementById('study-pdf').disabled"), 'stale receipt refusal');
  assert.match(await evaluate("document.getElementById('study-error').textContent"), /Generate fresh explanations/);

  await click('nav-chat');
  await waitForStudioModel(MODEL);
  aiMode = 'slow';
  const callCount = modelCalls.length;
  const cancelCount = cancelledGenerations;
  await sendStudioMessage('Stop this general question.');
  await until(() => modelCalls.length > callCount, 'slow general chat');
  await click('studio-chat-stop');
  await until(() => cancelledGenerations > cancelCount, 'general Stop cancellation');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('totn-conversations-v1'))[0].messages.at(-1).content"), 'Stop this general question.');
  aiMode = 'ready';
  await waitForStudioModel(MODEL);
  await sendStudioMessage('Recover general chat.');
  await until(() => evaluate("document.querySelectorAll('#studio-chat-log .assistant').length === 3 && document.getElementById('studio-chat-stop').hidden"), 'general chat recovery');
  general = modelCalls.findLast(call => call.body.response_format?.json_schema?.name === 'general_chat');
  assert.doesNotMatch(JSON.stringify(general.body.messages), /Stop this general question/);
  await click('studio-chat-clear');
  assert.equal(await evaluate("document.getElementById('studio-chat-log').children.length"), 0);

  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  for (const view of ['chat', 'models']) {
    await click(`nav-${view}`);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `${view} fits mobile`);
  }
  await click('nav-chat');
  await screenshot('studio-mobile-chat.png');
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  assert.equal(requests.filter(url => /^https?:/.test(url) && !url.startsWith(origin + '/')).length, 0, 'no external app requests');
  console.log('PASS: real Edge studio shell, offline refusal, persistent Ink, active-model switching, real 30-slide PPTX parsing with injected AI, attribution/receipt preservation, native PDF download with header/EOF structure check, stale-receipt refusal, Stop, Clear, and mobile layout. Real GGUF inference, model downloads, Windows runtime management, PDF visual quality, answer quality, speed, RAM, and compatibility were not tested.');
  runPassed = true;
} catch (error) {
  failure = error;
  console.error(error);
} finally {
  try {
    if (browserWs?.readyState === WebSocket.OPEN) await browserCommand('Browser.close').catch(() => {});
    closeSocket(browserWs);
    closeSocket(ws);
    rejectPending(pending, new Error('Browser closed'));
    rejectPending(browserPending, new Error('Browser closed'));
    const waitForBrowserClose = () => new Promise(resolve => {
      if (browserClosed) return resolve();
      const timer = setTimeout(resolve, 3000);
      browser.once('close', () => { clearTimeout(timer); resolve(); });
    });
    if (!browserClosed) await waitForBrowserClose();
    if (!browserClosed && browser.pid && browser.exitCode === null && browser.signalCode === null) {
      browser.kill();
      await waitForBrowserClose();
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {});
    app.closeAllConnections();
    runtime.closeAllConnections();
    await Promise.all([new Promise(resolve => app.close(resolve)), new Promise(resolve => runtime.close(resolve))]);
    if (runPassed && !failure) await rm(output, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {});
    else console.log(`Screenshots and downloads: ${output}`);
  } catch (error) {
    failure ||= error;
    console.error('Edge harness cleanup failed:', error);
  }
}

const completed = runPassed && !failure;
const result = {
  status: completed ? 'PASS' : edgeConnected ? 'FAIL' : 'NOT_RUN',
  realEdgeStatus: completed ? 'PASS' : edgeConnected ? 'FAIL' : 'NOT_RUN',
  nativePdfStatus: 'NOT_RUN',
  nativePdfStructureChecked: nativePdfStructureValidated,
  realInferenceStatus: 'NOT_RUN',
  realDownloadStatus: 'NOT_RUN',
  realWindowsStatus: 'NOT_RUN',
  releaseAccepted: false,
  aiData: 'INJECTED_FIXTURE',
  cdpConnected: edgeConnected,
  edgeExecutable,
  error: failure ? { name: failure.name, message: failure.message, code: failure.code } : null,
  artifacts: completed ? null : output,
  resultPath,
  finishedAt: new Date().toISOString(),
};
await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
if (!completed) process.exitCode = 1;
