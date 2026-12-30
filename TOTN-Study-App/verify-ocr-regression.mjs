// Repeatable OCR regression check against a running TOTN server and an installed vision model.
//   "node/node.exe" verify-ocr-regression.mjs
// It generates a few known images with Windows PowerShell (System.Drawing), sends each to
// /api/study/ai/image with task "ocr", compares the returned text with the expected text,
// and writes .test-output/ocr-regression-last-run.json. Exit code 1 on any failure.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = dirname(fileURLToPath(import.meta.url));
const base = (process.env.TOTN_URL || 'http://127.0.0.1:4317').replace(/\/$/, '');
const managementHeaders = { Origin: base, 'Content-Type': 'application/json', 'X-TOTN-Local': '1' };
const cases = [
  { name: 'simple', lines: ['Hello World Test 123'], expect: ['hello world test 123'] },
  { name: 'multi-line', lines: ['Line one text here.', 'Line two text here.', 'Line three text here.'], expect: ['line one', 'line two', 'line three'] },
  { name: 'invoice', lines: ['Invoice #12345', 'Date: 2026-12-27', 'Amount: $99.99'], expect: ['invoice', '12345', '2026-12-27', '99.99'] },
  { name: 'mixed', lines: ['The quick brown fox jumps over the lazy dog. 0123456789'], expect: ['quick brown fox', 'lazy dog', '0123456789'] },
];

const normalize = value => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

async function getStatus() {
  const response = await fetch(`${base}/api/models/status`, { headers: { 'X-TOTN-Local': '1' } });
  if (!response.ok) throw new Error(`TOTN status failed (${response.status}). Open TOTN and try again.`);
  return response.json();
}

async function activate(id) {
  const response = await fetch(`${base}/api/models/active`, {
    method: 'POST', headers: managementHeaders, body: JSON.stringify({ id }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.runtime?.state !== 'ready' || data?.activeId !== id) {
    throw new Error(data?.error || `Could not load model ${id} (${response.status}).`);
  }
  return data;
}

async function runModel(id, alias, dir) {
  await activate(id);
  const results = [];
  for (const item of cases) {
    const base64 = (await readFile(join(dir, `${item.name}.png`))).toString('base64');
    const started = Date.now();
    const response = await fetch(`${base}/api/study/ai/image`, {
      method: 'POST', headers: managementHeaders,
      body: JSON.stringify({ model: alias, task: 'ocr', question: '', image: `data:image/png;base64,${base64}` }),
    });
    const data = await response.json().catch(() => ({}));
    const elapsedMs = Date.now() - started;
    const actual = String(data.text || data.error || '');
    const normalized = normalize(actual);
    const missing = item.expect.filter(fragment => !normalized.includes(fragment));
    const pass = response.status === 200 && missing.length === 0;
    results.push({
      case: item.name, status: response.status, elapsedMs,
      expected: item.expect, missing, pass, actual: actual.slice(0, 500),
    });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${item.name} (${elapsedMs} ms)` +
      (missing.length ? ` missing: ${missing.join(', ')}` : ''));
  }
  return results;
}

async function main() {
  const status = await getStatus();
  if (!status?.runtime || status.runtime.state !== 'ready') throw new Error('TOTN has no ready local model. Load one in Library first.');
  const originalId = status.activeId;
  const visionModels = (status.library || []).filter(model => model.available && model.vision);
  const target = visionModels.find(model => /qwen2\.5[-\s]?vl[-\s]?3b/i.test(`${model.name || ''} ${model.alias || ''}`)) || visionModels[0];
  if (!target) throw new Error('No installed vision model is available. Download Qwen2.5-VL 3B or another vision model first.');

  const dir = await mkdtemp(join(tmpdir(), 'totn-ocr-regression-'));
  try {
    const psLines = cases.map(item => {
      const quoted = item.lines.map(line => `'${line.replace(/'/g, "''")}'`).join(',');
      const imagePath = join(dir, `${item.name}.png`).replace(/'/g, "''").replace(/\\/g, '\\');
      const height = 52 + item.lines.length * 28;
      return `$bmp = New-Object System.Drawing.Bitmap(600, ${height}); ` +
        `$g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::White); ` +
        `$font = New-Object System.Drawing.Font('Arial', 16); $y = 10; ` +
        `foreach ($line in @(${quoted})) { $g.DrawString($line, $font, [System.Drawing.Brushes]::Black, 10, $y); $y += 28 }; ` +
        `$bmp.Save('${imagePath}'); $g.Dispose(); $bmp.Dispose()`;
    });
    const psScript = `Add-Type -AssemblyName System.Drawing\n${psLines.join('\n')}`;
    const psPath = join(dir, 'make-images.ps1');
    await writeFile(psPath, psScript);
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psPath], { encoding: 'utf8' });

    console.log(`Testing vision model: ${target.name} (${target.alias})`);
    const started = Date.now();
    const results = await runModel(target.id, target.alias, dir);
    const totalMs = Date.now() - started;
    const passed = results.filter(item => item.pass).length;
    const report = {
      status: passed === results.length ? 'PASS' : 'FAIL',
      model: target.alias,
      modelId: target.id,
      finishedAt: new Date().toISOString(),
      totalMs,
      passed,
      total: results.length,
      cases: results,
    };
    const resultPath = join(appRoot, '.test-output', 'ocr-regression-last-run.json');
    await writeFile(resultPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`${report.status}: ${passed}/${results.length} OCR cases passed with ${target.alias}. Wrote ${resultPath}`);
    if (report.status !== 'PASS') process.exitCode = 1;
  } finally {
    if (originalId && originalId !== target.id) {
      try { await activate(originalId); } catch (error) { console.error(`Could not restore the original model: ${error.message}`); }
    }
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
