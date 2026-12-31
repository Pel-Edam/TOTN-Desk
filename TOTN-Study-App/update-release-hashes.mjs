// Update the app-only installer size and SHA-256 in all release documents.
// Run after building the app-only installer: node update-release-hashes.mjs [installer.exe]
//
// The app-only installer hash is recorded in several tracked files. This script
// is the single place that rewrites those values, so they cannot drift apart.
// The full-installer hashes (different lines/files) are left untouched.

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

// Shared building blocks.
const sizeWithAbout = new RegExp(`(- Size: ` + '`' + `)[\\d,]+(` + '`' + ` bytes \\(about )\\d+( MB\\))`, 'g');
const sizePlain = new RegExp(`(- Size: ` + '`' + `)[\\d,]+(` + '`' + ` bytes)`, 'g');
const hashLine = new RegExp(`(- SHA-256: ` + '`' + `)[0-9a-f]{64}(` + '`' + `)`, 'g');
const verifyFence = /(match this hash exactly:\s*\n\n```\n)[0-9a-f]{64}(\n```)/g;

let totalFiles = 0;

// 1. Root README.md: "- Size: `X` bytes" and "- SHA-256: `hash`" (no "about MB").
{
  const name = 'README.md';
  const path = join(root, '..', name);
  const before = await readFile(path, 'utf8');
  let sizeMatches = 0;
  let hashMatches = 0;
  let after = before.replace(sizePlain, (m, start, end) => { sizeMatches += 1; return `${start}${sizeText}${end}`; });
  after = after.replace(hashLine, (m, start, end) => { hashMatches += 1; return `${start}${sha256}${end}`; });
  if (sizeMatches === 0) throw new Error(`${name}: installer size line was not found`);
  if (hashMatches === 0) throw new Error(`${name}: installer SHA-256 value was not found`);
  if (after !== before) await writeFile(path, after);
  totalFiles += 1;
  console.log(`${name}: ${sizeMatches} size line, ${hashMatches} hash value -> ${sizeText} bytes, ${sha256}`);
}

// 2. TOTN-Study-App/README.md: size with "about MB", hash line, and verify fence.
{
  const name = 'TOTN-Study-App/README.md';
  const path = join(root, 'README.md');
  const before = await readFile(path, 'utf8');
  let sizeMatches = 0;
  let hashMatches = 0;
  let fenceMatches = 0;
  let after = before.replace(sizeWithAbout, (m, start, middle, end) => { sizeMatches += 1; return `${start}${sizeText}${middle}${aboutMb}${end}`; });
  after = after.replace(hashLine, (m, start, end) => { hashMatches += 1; return `${start}${sha256}${end}`; });
  after = after.replace(verifyFence, (m, start, end) => { fenceMatches += 1; return `${start}${sha256}${end}`; });
  if (sizeMatches === 0) throw new Error(`${name}: installer size line was not found`);
  if (hashMatches === 0) throw new Error(`${name}: installer SHA-256 value was not found`);
  if (fenceMatches === 0) throw new Error(`${name}: verify fence hash was not found`);
  if (after !== before) await writeFile(path, after);
  totalFiles += 1;
  console.log(`${name}: ${sizeMatches} size line, ${hashMatches} hash line, ${fenceMatches} verify fence -> ${sizeText} bytes, ${sha256}`);
}

// 3. TOTN-Study-App/RELEASE-NOTES.md: size with "about MB", hash line.
{
  const name = 'TOTN-Study-App/RELEASE-NOTES.md';
  const path = join(root, 'RELEASE-NOTES.md');
  const before = await readFile(path, 'utf8');
  let sizeMatches = 0;
  let hashMatches = 0;
  let after = before.replace(sizeWithAbout, (m, start, middle, end) => { sizeMatches += 1; return `${start}${sizeText}${middle}${aboutMb}${end}`; });
  after = after.replace(hashLine, (m, start, end) => { hashMatches += 1; return `${start}${sha256}${end}`; });
  if (sizeMatches === 0) throw new Error(`${name}: installer size line was not found`);
  if (hashMatches === 0) throw new Error(`${name}: installer SHA-256 value was not found`);
  if (after !== before) await writeFile(path, after);
  totalFiles += 1;
  console.log(`${name}: ${sizeMatches} size line, ${hashMatches} hash value -> ${sizeText} bytes, ${sha256}`);
}

// 4. TOTN-Study-App/RUNTIME-SOURCES.md: "`X` bytes (about Y MB), SHA-256 `hash`".
{
  const name = 'TOTN-Study-App/RUNTIME-SOURCES.md';
  const path = join(root, 'RUNTIME-SOURCES.md');
  const before = await readFile(path, 'utf8');
  // Only the app-only installer segment contains both the size and its hash.
  // Other SHA-256 values in this file (models, vulkan build, ...) must stay.
  const combined = /(App-only installer: `[^`]+`, `)[\d,]+(` bytes \(about )\d+( MB\), SHA-256 `)[0-9a-f]{64}(`)/g;
  let matches = 0;
  let after = before.replace(combined, (m, a, b, c, d) => { matches += 1; return `${a}${sizeText}${b}${aboutMb}${c}${sha256}${d}`; });
  if (matches === 0) throw new Error(`${name}: app-only installer size/hash was not found`);
  if (after !== before) await writeFile(path, after);
  totalFiles += 1;
  console.log(`${name}: ${matches} app-only installer size/hash -> ${sizeText} bytes, ${sha256}`);
}

// 5. TOTN-Study-App/site/index.html: "Size: X bytes<br>SHA-256: hash<br>".
{
  const name = 'TOTN-Study-App/site/index.html';
  const path = join(root, 'site', 'index.html');
  const before = await readFile(path, 'utf8');
  const combined = /(Size: )[\d,]+( bytes<br>SHA-256: )[0-9a-f]{64}(<br>)/g;
  let matches = 0;
  let after = before.replace(combined, (m, s, mid, end) => { matches += 1; return `${s}${sizeText}${mid}${sha256}${end}`; });
  if (matches === 0) throw new Error(`${name}: installer size/hash block was not found`);
  if (after !== before) await writeFile(path, after);
  totalFiles += 1;
  console.log(`${name}: ${matches} size/hash block -> ${sizeText} bytes, ${sha256}`);
}

console.log(`Installer: ${installer}`);
console.log(`Updated ${totalFiles} files.`);
