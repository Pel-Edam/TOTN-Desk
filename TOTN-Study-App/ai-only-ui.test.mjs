import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('./study.html', import.meta.url), 'utf8');
const deskCss = await readFile(new URL('./studio.css', import.meta.url), 'utf8');
const favicon = await readFile(new URL('./favicon.svg', import.meta.url), 'utf8');
const study = await readFile(new URL('./study.mjs', import.meta.url), 'utf8');
const studio = await readFile(new URL('./studio.mjs', import.meta.url), 'utf8');
const adapter = await readFile(new URL('./study-ai.mjs', import.meta.url), 'utf8');
const server = await readFile(new URL('./server.mjs', import.meta.url), 'utf8');
const library = await readFile(new URL('./model-library.mjs', import.meta.url), 'utf8');
const start = await readFile(new URL('./Start TOTN.bat', import.meta.url), 'utf8');
const delegate = await readFile(new URL('./totn-ai-start.bat', import.meta.url), 'utf8');
const edgeHarness = await readFile(new URL('./ui.test.mjs', import.meta.url), 'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const idSet = new Set(ids);

test('the desk-based shell exposes one Ink chat section and Library with unique IDs', () => {
  assert.equal(ids.length, idSet.size, 'HTML IDs must be unique');
  for (const id of [
    'chat-view', 'study-view', 'models-view', 'studio-conversation-list', 'studio-chat-form',
    'studio-chat-column', 'studio-attachment', 'studio-attach-image', 'studio-attach-slides',
    'studio-image-file', 'study-back-chat', 'hub-installed-list', 'hub-search-form', 'hub-import-form', 'hub-downloads',
    'study-choose', 'study-ai-status', 'study-ai-notice', 'study-ai-progress',
    'study-ai-all-stop', 'study-new', 'study-open', 'study-save', 'study-pdf',
    'study-edit-dialog', 'study-ai-generate',
  ]) assert.equal(idSet.has(id), true, `${id} must remain`);
  for (const id of ['nav-study', 'nav-image', 'image-view', 'image-form', 'image-file', 'image-send']) {
    assert.equal(idSet.has(id), false, `${id} must be merged into Ink`);
  }
  for (const id of [
    'study-title', 'study-notes', 'study-questions', 'study-size', 'study-ai-model',
    'study-ai-refresh', 'study-ai-all', 'generate-label', 'notes-file', 'export-button', 'study-chat-slide',
  ]) assert.equal(idSet.has(id), false, id);
  assert.doesNotMatch(html, /Notes to slides|study-options|tool-switch|READING STYLE|BREAKDOWN OF EVERY SLIDE/i);
  assert.deepEqual([...html.matchAll(/class="step-number">(\d+)</g)].map(match => match[1]), ['01', '02']);
});

test('TOTN Desk has a distinct visible identity and warm paper-and-ink theme', () => {
  for (const label of ['Ink', 'Library']) assert.match(html, new RegExp(`<span>${label}</span>`));
  assert.match(html, /<small>DESK · WORKS OFFLINE<\/small>/);
  assert.doesNotMatch(html, /Model Hub|Chat home|Study workspace|Study Studio|Jan-inspired|jan-inspiration/i);
  assert.match(deskCss, /color-scheme:\s*light/);
  assert.match(deskCss, /--studio-green:\s*#315f4c/);
  assert.match(deskCss, /--studio-rust:\s*#9f4c32/);
  assert.match(deskCss, /Georgia, "Times New Roman", serif/);
  assert.match(favicon, /#22d3ee|#67e8f9|#0a0f1a/i);
  assert.doesNotMatch(favicon, /#315f4c/i);
});

test('literal browser element, label, and description references resolve in the shell', () => {
  for (const source of [study, studio]) {
    const references = [...source.matchAll(/\$\('([^']+)'\)/g)].map(match => match[1]);
    assert.deepEqual([...new Set(references.filter(id => !idSet.has(id)))], []);
  }
  for (const match of html.matchAll(/\b(?:for|aria-describedby)="([^"]+)"/g)) {
    for (const id of match[1].split(/\s+/)) assert.equal(idSet.has(id), true, `Missing reference target: ${id}`);
  }
});

test('the page loads only local studio/study modules and has no injected external loader', () => {
  const sources = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(sources, ['./studio.mjs', './study.mjs']);
  assert.ok(sources.every(source => html.includes(`<script type="module" src="${source}"></script>`)));
  assert.doesNotMatch(html, /cdn-cgi|cloudflare|rocket-loader/i);
  assert.doesNotMatch(html, /<(?:script|link|img)\b[^>]+(?:src|href)="https?:\/\//i);
});

test('active identity is authoritative and configuration separates full deck count from its bounded sample', () => {
  assert.match(study, /if \(activeModel !== undefined\) return list\.some\(model => model\?\.name === activeModel\) \? activeModel : '';/);
  assert.match(study, /slideCount: imported\.sections\.length/);
  assert.match(study, /slides: imported\.sections\.slice\(0, 8\)/);
  const configuration = adapter.slice(adapter.indexOf('function validateConfigurationInput'), adapter.indexOf('const oneLine'));
  assert.match(configuration, /slideCount > STUDY_LIMITS\.sections/);
  assert.match(configuration, /slides\.length > 8 \|\| slides\.length > slideCount/);
  assert.doesNotMatch(configuration, /slideCount > LIMITS\.slides/);
  assert.match(server, /data\.slides\.length > 8 \|\| data\.slides\.length > data\.slideCount/);
  assert.match(server, /data\.slideCount > 100/);
});

test('Ink persists bounded conversations and model attribution without attaching study data', () => {
  assert.match(studio, /const STORAGE_KEY = 'totn-conversations-v1'/);
  assert.match(studio, /store\.setItem\(STORAGE_KEY, JSON\.stringify\(conversations\)\)/);
  assert.match(studio, /export function boundedHistory/);
  const send = studio.slice(studio.indexOf('async function sendCurrentMessage'), studio.indexOf('\n  function stopChat'));
  assert.match(send, /body: JSON\.stringify\(generalChatBody\(model, message, history\)\)/);
  assert.match(send, /model: result\.model/);
  assert.doesNotMatch(send, /guide\.sections|speakerNotes|slideNumber|points:/);
  assert.match(studio, /const history = boundedHistory\(conversation\.messages\)/);
  // The older study-dialog chat is separate; it must not be mistaken for the persistent Ink store.
  assert.doesNotMatch(study, /localStorage\.setItem\([^\n]*chatMessages/);
});

test('managed AI uses only the active alias and PDF export requires current generation receipts', () => {
  assert.match(server, /modelRuntime\.assertActive\(model\)/);
  assert.match(server, /receiptStore\.issue\(provenanceModel, provenanceVersion\)/);
  assert.match(server, /receiptStore\.matches\(/);
  assert.match(server, /MODEL_IDENTITY_MISMATCH/);
  assert.match(server, /if \(modelTransition \|\| aiActive \|\| pdfActive\)/);
  assert.doesNotMatch(server, /const REQUIRED_MODEL =/);
  assert.doesNotMatch(server, /pathname === '\/api\/export'|\['\/app\.mjs'|\['\/slides\.mjs'/);
  assert.match(study, /explanationAi: editingAi/);
  assert.match(study, /generationId: aiCandidate\.generationId/);
});

test('Library keeps exact download hosts, verified mutations, cancellation, and local-only management', () => {
  assert.match(library, /const APPROVED_DOWNLOAD_HOSTS = new Set\(\[/);
  assert.doesNotMatch(library, /host\.endsWith\('\.hf\.co'\)|host\.endsWith\('\.huggingface\.co'\)/);
  assert.match(library, /HASH_MISMATCH/);
  assert.match(library, /INVALID_GGUF/);
  assert.match(library, /claimFileOperation/);
  assert.match(library, /installed && !registered/);
  assert.match(library, /writeChunkFully/);
  assert.match(library, /linkImpl\(partial, destination\)/);
  assert.match(library, /const digest = await hashFileImpl\(path\)/);
  assert.match(library, /afterIdentity !== identity \|\| digest !== value\.sha256/);
  assert.match(library, /quarantine/);
  assert.match(studio, /'X-TOTN-Local': '1'/);
  assert.match(studio, /async function cancelDownload/);
  assert.match(studio, /async function importFile/);
  assert.match(server, /function jsonBodyAllowed\(\)/);
  assert.match(server, /readJson\(request\)/);
});

test('launchers delegate to the runtime manager and --open is guarded by current-studio health', () => {
  assert.match(start, /"%NODE%" server\.mjs --open/);
  assert.match(start, /set "NODE=%~dp0node\\node\.exe"/);
  assert.doesNotMatch(start, /llama-server\.exe"?\s+--model/);
  assert.match(delegate, /call "%~dp0Start TOTN\.bat" %\*/);
  assert.doesNotMatch(delegate, /set "SERVER=|--model/);
  assert.ok([...server.matchAll(/process\.argv\.includes\('--open'\)/g)].length >= 2);
  assert.match(server, /health\.experience === 'local-study-studio'/);
  assert.match(server, /health\.modelManagement === true/);
  assert.match(server, /health\.cloudInference === false/);
});

// These are portable static guards for the unexecuted Edge harness, not substitutes for a real browser run.
test('Edge harness literal selectors resolve against the current studio shell', () => {
  const references = [
    ...edgeHarness.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g),
    ...edgeHarness.matchAll(/\b(?:click|setInput|fileInput)\(\s*['"]([^'"]+)['"]/g),
  ].map(match => match[1]);
  const missing = [...new Set(references.filter(id => !idSet.has(id) && id !== 'study-document-title'))];
  assert.deepEqual(missing, []);
  assert.match(study, /heading\.id = 'study-document-title'/);
});

test('Edge harness retains Node 20 startup, CDP target, complete-download, and truthful-result guards', () => {
  assert.ok(edgeHarness.includes("'--experimental-websocket'"));
  assert.ok(edgeHarness.includes('process.env.LOCALAPPDATA'));
  assert.ok(edgeHarness.includes('/json/version'));
  assert.ok(edgeHarness.includes("await browserCommand('Browser.setDownloadBehavior'"));
  assert.ok(edgeHarness.includes("await browserCommand('Browser.close')"));
  assert.ok(edgeHarness.includes("socket.addEventListener('close'"));
  assert.ok(edgeHarness.includes('const waitForDownload'));
  assert.ok(edgeHarness.includes('/%%EOF\\s*$/'));
  assert.ok(edgeHarness.includes("status: completed ? 'PASS' : edgeConnected ? 'FAIL' : 'NOT_RUN'"));
  assert.ok(edgeHarness.includes("realInferenceStatus: 'NOT_RUN'"));
  assert.ok(edgeHarness.includes("nativePdfStatus: 'NOT_RUN'"));
  assert.ok(edgeHarness.includes('nativePdfStructureChecked: nativePdfStructureValidated'));
  assert.ok(edgeHarness.includes('releaseAccepted: false'));
});
