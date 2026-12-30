// Repeatable speed benchmark for the installed local models. Run it while TOTN is open:
//   "node/node.exe" benchmark.mjs
// It switches models through TOTN's own Library API, measures load time, time to first token,
// decode speed (llama.cpp predicted_per_second), and the llama-server process peak RAM.
// Results are saved to models/benchmarks.json so Library can show them next to each model.
import { execFileSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = dirname(fileURLToPath(import.meta.url));
const base = (process.env.TOTN_URL || 'http://127.0.0.1:4317').replace(/\/$/, '');
const managementHeaders = { Origin: base, 'Content-Type': 'application/json', 'X-TOTN-Local': '1' };
const PROMPT = 'Explain in three short sentences why the sky is blue.';
const MAX_TOKENS = 64;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getStatus() {
  const response = await fetch(`${base}/api/models/status`, { headers: { 'X-TOTN-Local': '1' } });
  if (!response.ok) throw new Error(`TOTN status failed (${response.status}). Open TOTN and try again.`);
  return response.json();
}

async function activate(id) {
  const started = Date.now();
  const response = await fetch(`${base}/api/models/active`, {
    method: 'POST', headers: managementHeaders, body: JSON.stringify({ id }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.runtime?.state !== 'ready' || data?.activeId !== id) {
    throw new Error(data?.error || `Could not load model ${id} (${response.status}).`);
  }
  return { loadMs: Date.now() - started, status: data };
}

function peakRamMb() {
  if (process.platform !== 'win32') return null;
  try {
    const output = execFileSync('powershell.exe', [
      '-NoProfile', '-Command',
      "(Get-Process -Name llama-server -ErrorAction SilentlyContinue | Measure-Object -Property PeakWorkingSet64 -Maximum).Maximum",
    ], { encoding: 'utf8', timeout: 15000 }).trim();
    const bytes = Number(output);
    return Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes / 1024 / 1024) : null;
  } catch { return null; }
}

async function measureGeneration(modelAlias) {
  const body = {
    model: modelAlias,
    messages: [{ role: 'user', content: PROMPT }],
    max_tokens: MAX_TOKENS,
    temperature: 0,
    stream: true,
    stream_options: { include_usage: true },
  };
  const started = Date.now();
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) throw new Error(`Benchmark request failed (${response.status}).`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let firstTokenAt = null;
  let finishAt = null;
  let usage = null;
  let timings = null;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const event = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
      for (const line of event.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let parsed;
        try { parsed = JSON.parse(payload); } catch { continue; }
        const delta = parsed.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length) {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          text += delta;
        }
        if (parsed.usage) usage = parsed.usage;
        if (parsed.timings) timings = parsed.timings;
        if (parsed.choices?.[0]?.finish_reason) finishAt = Date.now();
      }
    }
  }
  finishAt = finishAt ?? Date.now();
  const completionTokens = Number.isFinite(usage?.completion_tokens) ? usage.completion_tokens : null;
  const predictedPerSecond = Number.isFinite(timings?.predicted_per_second) ? timings.predicted_per_second : null;
  const fallbackTps = completionTokens && firstTokenAt && finishAt > firstTokenAt
    ? completionTokens / ((finishAt - firstTokenAt) / 1000) : null;
  return {
    timeToFirstTokenMs: firstTokenAt === null ? null : firstTokenAt - started,
    tokensPerSecond: predictedPerSecond ?? fallbackTps,
    completionTokens,
    totalMs: finishAt - started,
    answerChars: text.length,
  };
}

async function main() {
  const status = await getStatus();
  if (!status?.runtime || status.runtime.state !== 'ready') throw new Error('TOTN has no ready local model. Load one in Library first.');
  const models = (status.library || []).filter(model => model.available && !model.projector);
  if (!models.length) throw new Error('No usable local models are installed.');
  const originalId = status.activeId;
  const results = {};

  try {
    for (const model of models) {
      console.log(`\nBenchmarking ${model.name}…`);
      const { loadMs, status: afterLoad } = await activate(model.id);
      await delay(1500);
      const generation = await measureGeneration(afterLoad.activeModel);
      const ram = peakRamMb();
      results[model.id] = {
        sha256: model.sha256,
        size: model.size,
        loadMs,
        timeToFirstTokenMs: generation.timeToFirstTokenMs,
        tokensPerSecond: generation.tokensPerSecond === null ? null : Math.round(generation.tokensPerSecond * 100) / 100,
        peakRamMb: ram,
        completionTokens: generation.completionTokens,
        totalMs: generation.totalMs,
        measuredAt: new Date().toISOString(),
      };
      console.log(`  load ${(loadMs / 1000).toFixed(1)} s · first token ${generation.timeToFirstTokenMs === null ? 'n/a' : `${(generation.timeToFirstTokenMs / 1000).toFixed(1)} s`} · ${generation.tokensPerSecond === null ? 'n/a' : `${generation.tokensPerSecond.toFixed(2)} tok/s`} · peak RAM ${ram === null ? 'n/a' : `${ram} MB`}`);
    }
  } finally {
    if (originalId) {
      try { await activate(originalId); } catch (error) { console.error(`Could not restore the original model: ${error.message}`); }
    }
  }

  const record = {
    format: 'totn-model-benchmarks',
    version: 1,
    engine: status.runtime?.runtime || 'llama.cpp',
    contextSize: status.runtime?.contextSize ?? null,
    threads: status.runtime?.threads ?? null,
    cpu: cpus()[0]?.model || null,
    totalMemoryGb: Math.round(totalmem() / 1024 / 1024 / 1024 * 10) / 10,
    prompt: PROMPT,
    maxTokens: MAX_TOKENS,
    measuredAt: new Date().toISOString(),
    results,
  };
  const outputPath = join(appRoot, 'models', 'benchmarks.json');
  await writeFile(outputPath, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`\nSaved ${outputPath}`);
  console.log('Reload TOTN Library to see the benchmark tags next to each model.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
