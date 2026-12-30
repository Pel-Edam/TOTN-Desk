import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('default app font is the bundled compact sans-serif and stays in sync', async () => {
  const studio = await readFile(new URL('./studio.mjs', import.meta.url), 'utf8');
  const theme = await readFile(new URL('./theme.css', import.meta.url), 'utf8');
  const html = await readFile(new URL('./study.html', import.meta.url), 'utf8');

  assert.match(studio, /font\(source\.fonts\?\.body,\s*'inter'\)/);
  assert.match(studio, /font\(source\.fonts\?\.heading,\s*'inter'\)/);
  assert.match(theme, /--font-body:\s*"Inter"/);
  assert.match(theme, /--font-heading:\s*"Inter"/);
  assert.match(html, /value="inter">Inter \(default, compact\)</);
});