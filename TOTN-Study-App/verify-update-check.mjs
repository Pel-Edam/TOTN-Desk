// End-to-end check for the optional TOTN_UPDATE_URL update notice.
// Serves update-manifest.example.json locally, starts the installed app with
// TOTN_UPDATE_URL pointing at it, and checks that the newer version is reported.
//
// Usage: node verify-update-check.mjs [--dir="<install folder>"]
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const dirArg = process.argv.slice(2).find(arg => arg.startsWith('--dir='));
const installDir = dirArg ? resolve(dirArg.slice(6)) : join(process.env.LOCALAPPDATA, 'TOTN Desk');
const manifest = JSON.parse(await readFile(join(here, 'update-manifest.example.json'), 'utf8'));
const pause = ms => new Promise(done => setTimeout(done, ms));

async function appIsRunning() {
  try {
    return (await fetch('http://127.0.0.1:4317/api/health', { signal: AbortSignal.timeout(1500) })).ok;
  } catch { return false; }
}

if (await appIsRunning()) {
  console.error('TOTN Desk is already running on port 4317. Close it, then run this script again.');
  process.exit(1);
}

const manifestServer = http.createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(manifest, null, 2));
});
await new Promise(done => manifestServer.listen(0, '127.0.0.1', done));
const manifestUrl = `http://127.0.0.1:${manifestServer.address().port}/update-manifest.json`;
const expected = `TOTN update available: ${manifest.version}`;
console.log(`Serving sample manifest (version ${manifest.version}) at ${manifestUrl}`);
console.log(`Starting installed app from ${installDir} with TOTN_UPDATE_URL set...`);

let output = '';
const child = spawn(join(installDir, 'node', 'node.exe'), ['server.mjs'], {
  cwd: installDir,
  env: { ...process.env, TOTN_UPDATE_URL: manifestUrl },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', chunk => { output += chunk; process.stdout.write(chunk); });
}
child.once('error', error => console.error(`Could not start the app: ${error.message}`));

let passed = false;
const deadline = Date.now() + 20000;
while (Date.now() < deadline && child.exitCode === null) {
  if (output.includes(expected)) { passed = true; break; }
  await pause(200);
}

if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
await pause(500);
manifestServer.close();

if (passed) {
  console.log(`\nPASS: ${expected}.`);
  process.exit(0);
}
console.error(`\nFAIL: did not see "${expected}" in the app log.`);
console.error('Make sure TOTN Desk is installed and the app was not already running.');
process.exit(1);
