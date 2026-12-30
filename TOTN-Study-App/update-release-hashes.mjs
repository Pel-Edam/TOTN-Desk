// Update the installer size and SHA-256 in release documents.
// Run after building the app-only installer: node update-release-hashes.mjs [installer.exe]

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const installer = process.argv[2]
  ? resolve(process.argv[2])
  : join(root, 'release-apponly', 'TOTN-Desk-Setup-1.0.0.exe');

const data = await readFile(installer);
const sizeText = data.length.toLocaleString('en-US');
const aboutMb = Math.round(data.length / (1024 * 1024));
const sha256 = createHash('sha256').update(data).digest('hex');

const sizePattern = /(- Size: `)[\d,]+(` bytes \(about )\d+( MB\))/g;
// Only the app-only installer hash lines and its verify block are rewritten.
// A separately recorded full-installer hash stays untouched.
const hashPatterns = [/(- SHA-256: `)[0-9a-f]{64}(`)/g, /(match this hash exactly:\s*```\s*)[0-9a-f]{64}/g];

for (const name of ['README.md', 'RELEASE-NOTES.md']) {
  const path = join(root, name);
  const before = await readFile(path, 'utf8');
  let sizeMatches = 0;
  let hashMatches = 0;
  let after = before.replace(sizePattern, (match, start, middle, end) => {
    sizeMatches += 1;
    return `${start}${sizeText}${middle}${aboutMb}${end}`;
  });
  after = after.replace(hashPatterns[0], (match, start, end) => {
    hashMatches += 1;
    return `${start}${sha256}${end}`;
  });
  after = after.replace(hashPatterns[1], (match, start) => {
    hashMatches += 1;
    return `${start}${sha256}`;
  });
  if (sizeMatches === 0) throw new Error(`${name}: installer size line was not found`);
  if (hashMatches === 0) throw new Error(`${name}: installer SHA-256 value was not found`);
  if (after !== before) await writeFile(path, after);
  console.log(`${name}: ${sizeMatches} size line, ${hashMatches} hash value -> ${sizeText} bytes, ${sha256}`);
}
console.log(`Installer: ${installer}`);
