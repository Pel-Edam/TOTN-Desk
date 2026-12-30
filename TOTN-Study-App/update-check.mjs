export function compareVersions(left, right) {
  const a = String(left).split('.').map(Number);
  const b = String(right).split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

export async function checkForUpdate({ manifestUrl, currentVersion, fetchImpl = fetch, log = console.log, timeout = 5000 }) {
  try {
    const response = await fetchImpl(manifestUrl, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) return null;
    const manifest = await response.json();
    if (!manifest?.version || compareVersions(manifest.version, currentVersion) <= 0) return null;
    log(`TOTN update available: ${manifest.version} (this build is ${currentVersion}).`);
    if (manifest.notes) log(`Update notes: ${manifest.notes}`);
    log(`Update link: ${manifest.url || manifestUrl}`);
    return manifest;
  } catch {
    return null;
  }
}
