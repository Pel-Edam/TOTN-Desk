import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createErrorLog } from './error-log.mjs';
import { createAppServer } from './server.mjs';
import { ModelError } from './model-library.mjs';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'totn-error-log-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('error log writes readable entries with time, title, reason and details', async t => {
  const dir = await tempDir(t);
  const file = join(dir, 'TOTN-Desk-errors.log');
  const log = createErrorLog({ filePath: file, now: () => new Date('2026-12-25T20:00:00.000Z') });
  assert.equal(await log.write('Model failed to load', new Error('The model file is missing.'), 'Model id: bundled-qwen3-4b-instruct-2507'), true);
  assert.equal(await log.write('Second problem', 'A plain text reason'), true);
  const text = await readFile(file, 'utf8');
  assert.match(text, /\[2026-12-25T20:00:00\.000Z\] Model failed to load/);
  assert.match(text, /Reason: Error: The model file is missing\./);
  assert.match(text, /Model id: bundled-qwen3-4b-instruct-2507/);
  assert.match(text, /Second problem/);
  assert.match(text, /Reason: A plain text reason/);
  assert.match(text, /\r\n\r\n\[2026-12-25T20:00:00\.000Z\] Second problem/);
});

test('error log accepts missing or odd values without crashing', async t => {
  const dir = await tempDir(t);
  const file = join(dir, 'TOTN-Desk-errors.log');
  const log = createErrorLog({ filePath: file });
  assert.equal(await log.write('', undefined, { code: 'X' }), true);
  const text = await readFile(file, 'utf8');
  assert.match(text, /TOTN Desk error/);
  assert.match(text, /Details: \{"code":"X"\}/);
});

test('error log never throws when the log folder cannot be written', async t => {
  const dir = await tempDir(t);
  const blocker = join(dir, 'not-a-folder');
  await writeFile(blocker, 'file blocks the folder');
  const log = createErrorLog({ filePath: join(blocker, 'TOTN-Desk-errors.log') });
  assert.equal(await log.write('Model failed to load', new Error('Should not throw')), false);
  assert.equal(await log.flush(), false);
});

test('error log keeps one older file and stays small', async t => {
  const dir = await tempDir(t);
  const file = join(dir, 'TOTN-Desk-errors.log');
  const log = createErrorLog({ filePath: file, maxBytes: 1024 });
  assert.equal(await log.write('First problem', 'a'.repeat(600)), true);
  assert.equal(await log.write('Second problem', 'b'.repeat(600)), true);
  const current = await readFile(file, 'utf8');
  const older = await readFile(join(dir, 'TOTN-Desk-errors.old.log'), 'utf8');
  assert.match(current, /Second problem/);
  assert.doesNotMatch(current, /First problem/);
  assert.match(older, /First problem/);
  assert.ok((await stat(file)).size <= 1024);
  assert.ok((await stat(join(dir, 'TOTN-Desk-errors.old.log'))).size <= 1024);
  // The older copy is replaced on each rotation, so two files remain.
  assert.equal(await log.write('Third problem', 'c'.repeat(600)), true);
  assert.match(await readFile(file, 'utf8'), /Third problem/);
  assert.match(await readFile(join(dir, 'TOTN-Desk-errors.old.log'), 'utf8'), /Second problem/);
});

test('server writes a failed model load to the error log but not a user mistake', async t => {
  const dir = await tempDir(t);
  const file = join(dir, 'TOTN-Desk-errors.log');
  const log = createErrorLog({ filePath: file });
  const runtime = {
    status: () => ({ state: 'stopped', transitioning: false, activeId: 'one', activeModel: '', activeName: '', message: '' }),
    async activate(id) {
      if (id === 'unknown') throw new ModelError(404, 'Unknown model id.', 'MODEL_NOT_FOUND');
      throw new ModelError(503, 'The model file is missing.', 'MODEL_MISSING');
    },
    get activeId() { return 'one'; },
    get transitioning() { return false; },
    assertActive() {},
  };
  const modelLibrary = { async list() { return []; }, listDownloads() { return []; }, async listPartials() { return []; } };
  const studyAi = { async status() { return { available: false, models: [] }; } };
  const server = createAppServer({ studyAi, modelRuntime: runtime, modelLibrary, errorLog: log });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = id => fetch(origin + '/api/models/active', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'X-TOTN-Local': '1' },
    body: JSON.stringify({ id }),
  });
  const unknown = await request('unknown');
  assert.equal(unknown.status, 404);
  await log.flush();
  await assert.rejects(readFile(file, 'utf8'), { code: 'ENOENT' });
  const failed = await request('bundled-qwen3-4b-instruct-2507');
  assert.equal(failed.status, 503);
  await log.flush();
  const text = await readFile(file, 'utf8');
  assert.match(text, /Model failed to load/);
  assert.match(text, /Reason: .*The model file is missing\./);
  assert.match(text, /Model id: bundled-qwen3-4b-instruct-2507/);
  assert.doesNotMatch(text, /Unknown model id/);
});
