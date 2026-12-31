import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const GPU_SETTINGS_FORMAT = 'totn-gpu-settings';
export const GPU_SETTINGS_VERSION = 1;
export const DEFAULT_GPU_SETTINGS = Object.freeze({ useGpu: 'auto', gpuLayers: 'auto' });

export class GpuSettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GpuSettingsError';
    this.code = 'INVALID_GPU_SETTINGS';
  }
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new GpuSettingsError(message); };

export function validateGpuSettings(value) {
  if (!record(value)) fail('Choose GPU acceleration and GPU layers.');
  const keys = Object.keys(value);
  if (keys.length !== 2 || !Object.hasOwn(value, 'useGpu') || !Object.hasOwn(value, 'gpuLayers')) {
    fail('Provide only GPU acceleration and GPU layers.');
  }
  if (!['auto', 'off'].includes(value.useGpu)) fail('Choose automatic GPU use or CPU only.');
  if (value.gpuLayers !== 'auto' && (!Number.isInteger(value.gpuLayers) || value.gpuLayers < 0 || value.gpuLayers > 999)) {
    fail('GPU layers must be automatic or a whole number from 0 to 999.');
  }
  return { useGpu: value.useGpu, gpuLayers: value.gpuLayers };
}

// Returns null when no valid saved file exists, so the runtime keeps its environment defaults.
export async function readGpuSettings(modelsDir) {
  let text;
  try { text = await readFile(resolve(modelsDir, 'gpu-settings.json'), 'utf8'); }
  catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
  let parsed;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!record(parsed) || parsed.format !== GPU_SETTINGS_FORMAT || parsed.version !== GPU_SETTINGS_VERSION) return null;
  try { return validateGpuSettings({ useGpu: parsed.useGpu, gpuLayers: parsed.gpuLayers }); }
  catch { return null; }
}

export async function writeGpuSettings(modelsDir, value) {
  const settings = validateGpuSettings(value);
  const directory = resolve(modelsDir);
  await mkdir(directory, { recursive: true });
  const target = resolve(directory, 'gpu-settings.json');
  const temporary = `${target}.${randomUUID()}.tmp`;
  const saved = { format: GPU_SETTINGS_FORMAT, version: GPU_SETTINGS_VERSION, ...settings };
  try {
    await writeFile(temporary, `${JSON.stringify(saved, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
  return settings;
}

// Saved screen settings override the matching environment values. With no saved file, env stays untouched.
export function applyGpuSettingsToEnv(settings, env = process.env) {
  const result = { ...env };
  if (!settings) return result;
  if (settings.useGpu === 'off') {
    result.TOTN_USE_GPU = '0';
    result.TOTN_GPU_LAYERS = '0';
  } else {
    result.TOTN_USE_GPU = '1';
    if (settings.gpuLayers === 'auto') delete result.TOTN_GPU_LAYERS;
    else result.TOTN_GPU_LAYERS = String(settings.gpuLayers);
  }
  return result;
}
