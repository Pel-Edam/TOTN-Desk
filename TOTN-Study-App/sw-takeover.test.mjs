import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { createAppServer } from './server.mjs';

// The bundled Node 20 runtime does not expose WebSocket unless this opt-in flag is present. Relaunch only
// the test harness, before any server is created; the application itself never needs this flag.
if (typeof globalThis.WebSocket === 'undefined') {
  const child = spawnSync(process.execPath, [
    '--experimental-websocket', fileURLToPath(import.meta.url), ...process.argv.slice(2),
  ], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

// Regression test for the service worker takeover:
// a legacy cache-first worker installs and activates on a cached old page. Then the same
// origin serves the real new study.html and pass-through sw.js. The page must reload itself
// once, clear the old cache, and end on the new page with no reload loop.

const LEGACY_WORKER = `const CACHE = 'totn-desk-v1';
const ASSETS = ['./study'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
});

self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
`;

const LEGACY_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Old TOTN page</title></head>
<body><h1 id="legacy-page">Old page</h1>
<script>
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
</script></body></html>
`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(action, message, timeout = 30000) {
  const end = Date.now() + timeout;
  let lastError;
  while (Date.now() < end) {
    try { const value = await action(); if (value) return value; } catch (error) { lastError = error; }
    await sleep(100);
  }
  throw new Error(`Timed out: ${message}${lastError ? ` (last: ${lastError.message})` : ''}`);
}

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
  console.log('SKIP service worker takeover: Microsoft Edge was not found');
  process.exit(0);
}

async function launchEdge(profileDir) {
  const portFile = join(profileDir, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  const proc = spawn(edgeExecutable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--metrics-recording-only',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let exited = false;
  let spawnError;
  proc.on('error', error => { spawnError = error; });
  proc.once('exit', () => { exited = true; });
  let wsUrl;
  let ws;
  try {
    wsUrl = await until(async () => {
      if (spawnError) throw spawnError;
      if (exited) throw new Error('Edge exited early');
      const lines = (await readFile(portFile, 'utf8')).trim().split(/\r?\n/);
      return lines.length >= 2 ? `ws://127.0.0.1:${lines[0]}${lines[1]}` : null;
    }, 'Edge DevTools port', 25000);
    await until(async () => {
      if (exited) throw new Error('Edge exited early');
      const socket = new WebSocket(wsUrl);
      const opened = await new Promise(resolve => {
        socket.onopen = () => resolve(true);
        socket.onerror = () => resolve(false);
      }).catch(() => false);
      if (opened) { ws = socket; return true; }
      try { socket.close(); } catch {}
      return false;
    }, 'Edge DevTools socket', 15000);
  } catch (error) {
    if (!exited) proc.kill();
    throw error;
  }
  let nextId = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      return;
    }
    if (message.method) for (const listener of listeners) listener(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return {
    proc, send,
    on: listener => listeners.push(listener),
    async close() {
      try { await send('Browser.close'); } catch {}
      const end = Date.now() + 8000;
      while (!exited && Date.now() < end) await sleep(100);
      if (!exited) proc.kill();
      await sleep(400);
    },
  };
}

async function openPage(edge, url) {
  const { targetId } = await edge.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await edge.send('Target.attachToTarget', { targetId, flatten: true });
  const navigations = [];
  edge.on(message => {
    if (message.sessionId === sessionId && message.method === 'Page.frameNavigated' && !message.params.frame.parentId) {
      navigations.push(message.params.frame.url);
    }
  });
  await edge.send('Page.enable', {}, sessionId);
  await edge.send('Runtime.enable', {}, sessionId);
  await edge.send('Page.navigate', { url }, sessionId);
  return {
    navigations,
    async evaluate(expression) {
      const result = await edge.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) {
        throw new Error('Page exception: ' + (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
      }
      return result.result.value;
    },
    async close() { try { await edge.send('Target.closeTarget', { targetId }); } catch {} },
  };
}

const profile = await mkdtemp(join(tmpdir(), 'totn-sw-takeover-'));
const legacyAssets = { '/sw.js': LEGACY_WORKER, '/study': LEGACY_PAGE };
let appServer = null;
let front = null;
let edge = null;
let passed = false;

try {
  assert.ok(edgeExecutable, 'Microsoft Edge was not found');

  // Real app server for the new phase, on its own loopback port.
  appServer = createAppServer({});
  await new Promise(resolve => appServer.listen(0, '127.0.0.1', resolve));
  const backendPort = appServer.address().port;

  // Front server on one origin, so the service worker registration stays on the same scope.
  // Legacy mode serves the old worker and old page. New mode forwards to the real app server.
  let mode = 'legacy';
  front = http.createServer(async (request, response) => {
    if (mode === 'legacy' && request.method === 'GET' && legacyAssets[request.url]) {
      response.writeHead(200, { 'Content-Type': request.url.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(legacyAssets[request.url]);
      return;
    }
    if (mode === 'legacy') {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('Not found');
      return;
    }
    const upstream = http.request({ host: '127.0.0.1', port: backendPort, path: request.url, method: request.method, headers: { ...request.headers, host: `127.0.0.1:${backendPort}` } }, up => {
      response.writeHead(up.statusCode, up.headers);
      up.pipe(response);
    });
    upstream.on('error', () => { if (!response.headersSent) response.writeHead(502); response.end('proxy error'); });
    request.pipe(upstream);
  });
  await new Promise(resolve => front.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${front.address().port}`;
  const url = `${origin}/study`;

  // Legacy run: the old worker installs and fills its cache, then activates when the browser closes.
  edge = await launchEdge(profile);
  let page = await openPage(edge, url);
  await until(async () => (await page.evaluate(`document.readyState === 'complete'`)), 'legacy page ready', 10000);
  await until(async () => (await page.evaluate(`caches.keys().then(keys => keys.includes('totn-desk-v1'))`)), 'legacy cache filled', 10000);
  await page.close();
  await edge.close(); edge = null;

  // Switch the same origin to the real new files and open the app again.
  // The active legacy worker serves the cached old page; the new worker then takes over.
  mode = 'new';
  edge = await launchEdge(profile);
  page = await openPage(edge, url);
  await until(() => page.navigations.length >= 2, 'auto reload after takeover', 25000);
  const finalState = await until(async () => {
    const state = await page.evaluate(`(async () => ({
      ready: document.readyState,
      newMigration: [...document.scripts].some(script => (script.textContent || '').includes('reg.update')),
      oldPage: !!document.getElementById('legacy-page'),
      form: !!document.getElementById('studio-chat-form'),
      controller: navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null,
      caches: await caches.keys(),
    }))()`);
    return state.ready === 'complete' && state.newMigration && state.form ? state : null;
  }, 'new page after takeover', 15000);
  await sleep(2500);
  assert.equal(page.navigations.length, 2, 'page must reload itself exactly once');
  assert.equal(finalState.controller, `${origin}/sw.js`, 'new worker must control the page');
  assert.deepEqual(finalState.caches, [], 'old caches must be cleared');
  assert.equal(finalState.newMigration, true, 'new study.html must be loaded');
  assert.equal(finalState.oldPage, false, 'old cached page must be gone');
  assert.equal(finalState.form, true, 'new page must be complete');
  await page.close();
  await edge.close(); edge = null;
  passed = true;
  console.log('PASS service worker takeover: legacy cache-first worker -> new pass-through worker, one reload, cache cleared');
} catch (error) {
  console.error('FAIL service worker takeover:', error.message);
} finally {
  if (edge) await edge.close();
  if (front) {
    front.closeAllConnections?.();
    await new Promise(resolve => front.close(resolve));
  }
  if (appServer) {
    appServer.closeAllConnections?.();
    await new Promise(resolve => appServer.close(resolve));
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {});
}
process.exit(passed ? 0 : 1);
