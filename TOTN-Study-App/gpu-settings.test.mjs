import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyGpuSettingsToEnv, DEFAULT_GPU_SETTINGS, readGpuSettings, validateGpuSettings, writeGpuSettings,
} from './gpu-settings.mjs';

test('GPU settings validate useGpu and bounded whole-number GPU layers', () => {
  assert.deepEqual(validateGpuSettings({ useGpu: 'auto', gpuLayers: 'auto' }), { useGpu: 'auto', gpuLayers: 'auto' });
  assert.deepEqual(validateGpuSettings({ useGpu: 'off', gpuLayers: 0 }), { useGpu: 'off', gpuLayers: 0 });
  assert.deepEqual(validateGpuSettings({ useGpu: 'auto', gpuLayers: 999 }), { useGpu: 'auto', gpuLayers: 999 });
  for (const value of [
    null, [], {}, { useGpu: 'auto' }, { useGpu: 'auto', gpuLayers: 'auto', extra: true },
    { useGpu: 'on', gpuLayers: 'auto' }, { useGpu: 'auto', gpuLayers: -1 }, { useGpu: 'auto', gpuLayers: 1000 },
    { useGpu: 'auto', gpuLayers: 1.5 }, { useGpu: 'auto', gpuLayers: '20' },
  ]) assert.throws(() => validateGpuSettings(value), /GPU|whole number|Provide only|Choose/);
});

test('GPU settings save, load, and fall back safely for missing or broken files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'totn-gpu-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(await readGpuSettings(dir), null);
  assert.deepEqual(await writeGpuSettings(dir, { useGpu: 'off', gpuLayers: 12 }), { useGpu: 'off', gpuLayers: 12 });
  assert.deepEqual(await readGpuSettings(dir), { useGpu: 'off', gpuLayers: 12 });
  const saved = JSON.parse(await readFile(join(dir, 'gpu-settings.json'), 'utf8'));
  assert.equal(saved.format, 'totn-gpu-settings');
  assert.equal(saved.version, 1);
  await writeFile(join(dir, 'gpu-settings.json'), '{broken', 'utf8');
  assert.equal(await readGpuSettings(dir), null);
  await writeFile(join(dir, 'gpu-settings.json'), JSON.stringify({ format: 'totn-gpu-settings', version: 1, useGpu: 'off', gpuLayers: 2000 }), 'utf8');
  assert.equal(await readGpuSettings(dir), null);
  await rm(join(dir, 'gpu-settings.json'));
  await mkdir(join(dir, 'nested'), { recursive: true });
  assert.equal(await readGpuSettings(join(dir, 'missing')), null);
});

test('GPU settings build runtime environment values without touching defaults', () => {
  const base = { TOTN_USE_GPU: '0', TOTN_GPU_LAYERS: '7', KEEP: 'yes' };
  assert.deepEqual(applyGpuSettingsToEnv(null, base), base);
  assert.deepEqual(DEFAULT_GPU_SETTINGS, { useGpu: 'auto', gpuLayers: 'auto' });
  assert.deepEqual(applyGpuSettingsToEnv({ useGpu: 'auto', gpuLayers: 'auto' }, base), { TOTN_USE_GPU: '1', KEEP: 'yes' });
  assert.deepEqual(applyGpuSettingsToEnv({ useGpu: 'auto', gpuLayers: 24 }, base), { TOTN_USE_GPU: '1', TOTN_GPU_LAYERS: '24', KEEP: 'yes' });
  assert.deepEqual(applyGpuSettingsToEnv({ useGpu: 'off', gpuLayers: 24 }, base), { TOTN_USE_GPU: '0', TOTN_GPU_LAYERS: '0', KEEP: 'yes' });
});
