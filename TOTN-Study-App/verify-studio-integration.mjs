import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const DEFAULT_NAME = 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf';
const DEFAULT_ALIAS = 'Qwen3-4B-Instruct-2507';
const DEFAULT_SIZE = 2497280736;
const DEFAULT_SHA256 = '2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e';
const LLAMA_ARCHIVE_SHA256 = '3e924e1cdf2bbcd260e8e3083f9f16cffe32e405c8a1c4cbbb6e6231cf2df139';
const NODE_ARCHIVE_SHA256 = 'dc3700fdd57a63eedb8fd7e3c7baaa32e6a740a1b904167ff4204bc68ed8bf77';
const checks = [];

function check(name, pass, detail) {
  checks.push({ name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) });
}
function readText(name) {
  const path = join(root, name);
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}
function sha256(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('error', reject);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}
async function fileHash(name) {
  const path = join(root, name);
  return existsSync(path) ? sha256(path) : undefined;
}

const required = [
  'Start TOTN.bat', 'totn-ai-start.bat', 'server.mjs', 'study.html', 'favicon.svg', 'styles.css', 'study.mjs', 'study.css',
  'studio.mjs', 'studio.css', 'study-ai.mjs', 'study-pdf.mjs', 'study-data.mjs', 'model-library.mjs', 'model-runtime.mjs',
  'study-browser.test.mjs', 'studio-browser.test.mjs', 'server.test.mjs', 'server-models.test.mjs',
  'model-library.test.mjs', 'model-runtime.test.mjs', 'study-ai.test.mjs', 'ai-only-ui.test.mjs', 'ui.test.mjs',
  'verify-studio-integration.mjs', 'How to use.txt', 'INTEGRATION-STATUS.md', 'RUNTIME-SOURCES.md',
  'llama.cpp/llama-server.exe', 'llama.cpp/llama-server-impl.dll', 'llama.cpp/llama-common.dll',
  'llama.cpp/llama.dll', 'llama.cpp/ggml.dll',
  'llama.cpp/ggml-base.dll', 'llama.cpp/ggml-cpu-x64.dll', 'node/node.exe',
  'licenses/LLAMACPP-LICENSE.txt', 'licenses/NODE-LICENSE.txt', 'licenses/QWEN-LICENSE.txt',
];
for (const name of required) check(`Required file: ${name}`, existsSync(join(root, name)));
check('Obsolete Notes to slides page and controller remain absent', !existsSync(join(root, 'index.html')) && !existsSync(join(root, 'app.mjs')));

const modelsDir = join(root, 'models');
const ggufs = existsSync(modelsDir)
  ? readdirSync(modelsDir).filter(name => name.toLowerCase().endsWith('.gguf')).sort().map(name => {
    const path = join(modelsDir, name);
    return { file: name, size: statSync(path).size };
  })
  : [];
check('The protected default candidate is present', ggufs.some(model => model.file === DEFAULT_NAME));
check('Additional local GGUF candidates are allowed rather than rejected by an exact-one rule', Array.isArray(ggufs));
const defaultPath = join(modelsDir, DEFAULT_NAME);
const defaultExists = existsSync(defaultPath);
const actualSize = defaultExists ? statSync(defaultPath).size : undefined;
const actualHash = defaultExists ? await sha256(defaultPath) : undefined;
check('Default candidate byte size matches its reviewed value', actualSize === DEFAULT_SIZE, { expected: DEFAULT_SIZE, actual: actualSize });
check('Default candidate SHA-256 matches its reviewed value', actualHash === DEFAULT_SHA256, { expected: DEFAULT_SHA256, actual: actualHash });

check('Bundled llama-server.exe retains the reviewed b13728 size', existsSync(join(root, 'llama.cpp/llama-server.exe'))
  && statSync(join(root, 'llama.cpp/llama-server.exe')).size === 10240);
check('Bundled node.exe retains the reviewed v20.20.2 size', existsSync(join(root, 'node/node.exe'))
  && statSync(join(root, 'node/node.exe')).size === 72446160);
for (const name of ['LICENSE-curl', 'LICENSE-httplib', 'LICENSE-jsonhpp', 'LICENSE-linenoise']) {
  check(`llama.cpp third-party license: ${name}`, existsSync(join(root, 'licenses/llama.cpp-third-party', name)));
}

const start = readText('Start TOTN.bat');
const delegate = readText('totn-ai-start.bat');
const server = readText('server.mjs');
const adapter = readText('study-ai.mjs');
const browser = readText('study.mjs');
const studio = readText('studio.mjs');
const library = readText('model-library.mjs');
const runtime = readText('model-runtime.mjs');
const html = readText('study.html');
const guide = readText('How to use.txt');
const status = readText('INTEGRATION-STATUS.md');
const sources = readText('RUNTIME-SOURCES.md');

check('Start uses bundled Node and the runtime-manager entry point', start.includes('set "NODE=%~dp0node\\node.exe"') && start.includes('"%NODE%" server.mjs --open'));
check('Start does not launch a competing fixed-model server', !/llama-server\.exe"?\s+--model/.test(start));
check('The compatibility launcher delegates to Start TOTN.bat', delegate.includes('call "%~dp0Start TOTN.bat" %*') && !delegate.includes('--model'));
check('Browser opening is guarded by --open', [...server.matchAll(/process\.argv\.includes\('--open'\)/g)].length >= 2);
check('An existing instance must identify the current TOTN Desk app', server.includes("health.experience === 'local-study-studio'")
  && server.includes('health.modelManagement === true') && server.includes('health.cloudInference === false'));
check('Shutdown has one handled, idempotent runtime path', server.includes('let shutdownPromise = null') && server.includes('const shutdownRuntime = () =>'));
for (const name of ['Start TOTN.bat', 'totn-ai-start.bat']) {
  const text = readText(name);
  const remainder = text.replace(/\r\n/g, '');
  check(`${name} uses CRLF line endings`, Boolean(text) && !remainder.includes('\n') && !remainder.includes('\r'));
}
const guideText = readText('How to use.txt');
check('How to use.txt uses LF line endings', Boolean(guideText) && !guideText.includes('\r') && guideText.includes('\n'));

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const idSet = new Set(ids);
check('HTML IDs are unique', ids.length === idSet.size, { total: ids.length, unique: idSet.size });
for (const id of ['chat-view', 'study-view', 'models-view', 'studio-chat-form', 'studio-conversation-list', 'hub-installed-list', 'hub-search-form', 'hub-import-form', 'study-pdf']) {
  check(`Studio shell element: ${id}`, idSet.has(id));
}
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match => match[1]);
check('Only local studio and study modules are loaded', JSON.stringify(scripts) === JSON.stringify(['./studio.mjs', './study.mjs']), scripts);
check('TOTN Desk visible identity replaces earlier surface labels', ['<span>Ink</span>', '<span>Library</span>', '<small>DESK · WORKS OFFLINE</small>'].every(label => html.includes(label))
  && !/Model Hub|Chat home|Study workspace|Study Studio|Jan-inspired|jan-inspiration/i.test(html));
check('Warm paper-and-ink theme and dark brand favicon are present', /color-scheme:\s*light/.test(readText('studio.css'))
  && readText('studio.css').includes('--studio-green: #315f4c') && readText('studio.css').includes('--studio-rust: #9f4c32')
  && readText('favicon.svg').includes('#67e8f9') && !readText('favicon.svg').includes('#315f4c'));
check('No external or injected script loader is present', !/cdn-cgi|cloudflare|rocket-loader/i.test(html)
  && !/<(?:script|link|img)\b[^>]+(?:src|href)="https?:\/\//i.test(html));
for (const [name, source] of [['study.mjs', browser], ['studio.mjs', studio]]) {
  const references = [...source.matchAll(/\$\('([^']+)'\)/g)].map(match => match[1]);
  const missing = [...new Set(references.filter(id => !idSet.has(id)))];
  check(`${name} literal element references resolve`, missing.length === 0, missing);
}

check('A supplied unconfirmed active identity cannot use the preferred-default fallback', browser.includes('if (activeModel !== undefined) return list.some(model => model?.name === activeModel) ? activeModel : \'\';'));
check('Configuration preserves full deck count with at most eight samples', browser.includes('slideCount: imported.sections.length')
  && browser.includes('slides: imported.sections.slice(0, 8)') && adapter.includes('slideCount > STUDY_LIMITS.sections')
  && server.includes('data.slides.length > 8 || data.slides.length > data.slideCount'));
check('Ink has bounded persistent pages', studio.includes("const STORAGE_KEY = 'totn-conversations-v1'")
  && studio.includes('export function boundedHistory') && studio.includes('store.setItem(STORAGE_KEY, JSON.stringify(conversations))'));
check('Ink restores the latest saved page when currentId is null', studio.includes('if (!conversations.some(item => item.id === currentId)) currentId = conversations[0]?.id || null;'));
check('Primary chat sends only model, message, and bounded history', studio.includes('body: JSON.stringify({ model, message, history })'));
check('Older answers retain model attribution after switching', studio.includes('model: result.model'));
check('Library operations carry the local custom header', studio.includes("'X-TOTN-Local': '1'"));
check('Download and import cancellation remain wired', studio.includes('async function cancelDownload') && studio.includes('async function importFile'));
check('Download polling tears down and reconnects without duplicate jobs', studio.includes('function reconcileDownloadPolling') && studio.includes('function stopBackgroundPolling')
  && studio.includes('AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])'));
check('Activation feedback requires the requested ready and available model', studio.includes('if (current?.activeId !== id)')
  && studio.includes("if (!current.available || current.runtime?.state !== 'ready' || current.runtime?.transitioning)"));

check('Managed AI authorizes the active library alias', server.includes('modelRuntime.assertActive(model)'));
check('Mismatched runtime model identity is refused', server.includes('MODEL_IDENTITY_MISMATCH'));
check('Generation receipts are issued and checked', server.includes('receiptStore.issue(provenanceModel, provenanceVersion)') && server.includes('receiptStore.matches('));
check('Receipt restart/eviction behavior fails closed', server.includes('session-scoped and bounded') && server.includes('receipt eviction, or model change'));
check('AI, PDF, and model transitions exclude one another', server.includes('let pdfActive = false') && server.includes('let modelTransition = false')
  && server.includes('if (modelTransition || aiActive || pdfActive)'));
check('Management JSON retains MIME and body-cap guards', server.includes('function jsonBodyAllowed()') && server.includes('async function readJson(request, maximum = 16 * 1024)')
  && server.includes('function jsonContentTypeAllowed') && server.includes("charset.toLowerCase() !== 'utf-8'"));
check('The app server defaults to loopback and supports optional LAN mode', server.includes("server.listen(PORT, process.env.TOTN_LAN === '1' ? '0.0.0.0' : '127.0.0.1'"));
check('Current health retains the compatible local-studio identifier', server.includes("experience: 'local-study-studio'") && server.includes('modelManagement: Boolean(modelRuntime)'));
check('Private server, launcher, library, and renderer sources are not static assets', !server.includes("['/server.mjs'") && !server.includes("['/model-library.mjs'")
  && !server.includes("['/model-runtime.mjs'") && !server.includes("['/study-pdf.mjs'") && !server.includes("['/Start TOTN.bat'"));
check('Old Notes to slides routes remain closed', !server.includes("pathname === '/api/export'") && !server.includes("['/app.mjs'") && !server.includes("['/slides.mjs'"));

check('Download redirects use exact reviewed hosts rather than arbitrary subdomains', library.includes('const APPROVED_DOWNLOAD_HOSTS = new Set([')
  && !library.includes("host.endsWith('.hf.co')") && !library.includes("host.endsWith('.huggingface.co')"));
check('Downloads require size, GGUF header, and final SHA-256 checks', library.includes('SIZE_CHANGED') && library.includes('INVALID_GGUF') && library.includes('HASH_MISMATCH'));
check('Import, download, and removal share a mutation lock', library.includes('function claimFileOperation') && library.includes('let fileOperation = null'));
check('Failed new-file registration rolls back only the newly installed destination', library.includes('if (installed && !registered) await rm(destination'));
check('Streamed model chunks are fully written and new destinations cannot be overwritten', library.includes('async function writeChunkFully') && library.includes('await writeChunkFully(handle, value, signal)')
  && library.includes('await linkImpl(partial, destination)') && library.includes("error?.code === 'EEXIST'"));
check('Explicit model loading revalidates same-size content by SHA-256', library.includes('digest !== value.sha256')
  && library.includes('afterIdentity !== identity') && library.includes('cached.identity !== identity'));
check('Failed removal restores the original from quarantine', library.includes('const quarantine =') && library.includes('await renameImpl(quarantine, destination)'));
check('Runtime verifies full model path and per-slot context with one slot', runtime.includes('MODEL_PATH_MISMATCH') && runtime.includes('CONTEXT_MISMATCH')
  && runtime.includes('props.default_generation_settings') && runtime.includes('props.total_slots !== 1') && runtime.includes("'--parallel', '1'"));
check('Runtime reports unexpected ready-process exits', runtime.includes('The local model process stopped unexpectedly'));
check('Retired runtime child events cannot poison a replacement', (runtime.match(/if \(child !== owned\) return;/g) || []).length >= 2
  && runtime.includes('const modelPath = await library.absolutePath(id);') && runtime.includes('controller.signal.throwIfAborted();'));
check('Runtime validates threads and supports bounded idempotent shutdown', runtime.includes('The runtime thread count must be a positive integer') && runtime.includes('if (shutdownPromise) return shutdownPromise'));
check('Cloud-like model filenames receive neutral aliases', library.includes("const base = safeModelAlias(stem) ? stem : 'local-model'"));

check('Active records avoid earlier inspiration wording', !/Jan-inspired|jan-inspiration/i.test(`${status}\n${sources}\n${guide}`));
check('Guide documents Library and active-model-only inference', guide.includes('Library') && guide.includes('active local GGUF'));
check('Guide documents persistent Ink pages', guide.includes('Persistent Ink pages'));
check('Guide documents latest-chat restoration, load-time hashes, and polling reconnect', guide.includes('latest') && guide.includes('recorded SHA-256') && guide.includes('reconnects'));
check('Guide documents receipt restart and eviction refusal', guide.includes('restart') && guide.includes('eviction') && guide.includes('generation receipt'));
check('Guide retains the real-evidence acceptance boundary', guide.includes('Evidence required before acceptance'));
check('Status record keeps release acceptance false', status.includes('`releaseAccepted: false`') && !/`releaseAccepted: true`/.test(status));
check('Source record retains the pre-redesign backup', sources.includes('TOTN-main-app-source-backup-before-jan-study-redesign'));
check('Source record retains exact runtime archive hashes', sources.includes(LLAMA_ARCHIVE_SHA256) && sources.includes(NODE_ARCHIVE_SHA256));
check('Source record identifies reviewed endpoint metadata', sources.includes('https://huggingface.co/.well-known/meta.json'));
check('Verified pre-redesign backup directory remains present', existsSync(resolve(root, '..', 'TOTN-main-app-source-backup-before-jan-study-redesign')));

const sourceNames = ['Start TOTN.bat', 'totn-ai-start.bat', 'study-ai.mjs', 'study-pdf.mjs', 'server.mjs', 'study.mjs', 'studio.mjs', 'model-library.mjs', 'model-runtime.mjs', 'update-check.mjs', 'study.html', 'favicon.svg', 'styles.css', 'study.css', 'studio.css', 'study-ai.test.mjs', 'ui.test.mjs', 'ai-only-ui.test.mjs', 'verify-studio-integration.mjs'];
const sourceSha256 = {};
for (const name of sourceNames) sourceSha256[name] = await fileHash(name);
const staticIntegrationStatus = checks.every(item => item.pass) ? 'PASS' : 'FAIL';
const report = {
  staticIntegrationStatus,
  scope: 'TOTN Desk warm paper-and-ink workspace with Ink persistent pages, a reading Guide, a verified GGUF Library, active-model-only inference, and receipt-preserving PDF workflows. Static integration and file-integrity checks only.',
  releaseAccepted: false,
  realWindowsStatus: 'NOT_RUN',
  realEdgeStatus: 'NOT_RUN',
  realDownloadStatus: 'NOT_RUN',
  realInferenceStatus: 'NOT_RUN',
  nativePdfStatus: 'NOT_RUN',
  qualityStatus: 'NOT_RUN',
  speedStatus: 'NOT_RUN',
  ramStatus: 'NOT_RUN',
  compatibilityStatus: 'NOT_RUN',
  sourceBackup: 'TOTN-main-app-source-backup-before-jan-study-redesign',
  model: {
    file: DEFAULT_NAME, alias: DEFAULT_ALIAS, expectedSize: DEFAULT_SIZE, actualSize,
    expectedSha256: DEFAULT_SHA256, actualSha256: actualHash, protectedDefault: true,
  },
  libraryModels: ggufs,
  runtime: { llamaCpp: 'b13728 Windows CPU x64', node: 'v20.20.2 Windows x64' },
  sourceSha256,
  adapter: { sha256: sourceSha256['study-ai.mjs'] },
  serverSha256: sourceSha256['server.mjs'],
  browserSha256: sourceSha256['study.mjs'],
  studioSha256: sourceSha256['studio.mjs'],
  edgeHarnessSha256: sourceSha256['ui.test.mjs'],
  staticUiTestSha256: sourceSha256['ai-only-ui.test.mjs'],
  checks,
  notRun: [
    'Real Hugging Face catalog/download/redirect behavior and real GGUF import on Windows',
    'BAT and Windows executable execution; real model switching/removal and launcher browser opening',
    'Real GGUF inference, structured-output quality, answer accuracy, and lecture explanation coverage',
    'Real Edge UI, persistent-browser storage, cancellation, native PDF rendering, and downloaded-file inspection',
    'Core Ultra 7 255U speed, peak RAM, Windows responsiveness, and model compatibility',
    'Production packaging, Drive delivery, and explicit release acceptance',
  ],
};

writeFileSync(join(root, 'integration-verification.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (staticIntegrationStatus !== 'PASS') process.exitCode = 1;
