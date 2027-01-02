import { spawn, execFile } from 'node:child_process';
import { stat, mkdtemp, writeFile, readFile, rm, open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

const EDGE_TIMEOUT_MS = 60_000;
const MAX_DIAGNOSTICS_BYTES = 64 * 1024;
const MAX_PDF_BYTES = 128 * 1024 * 1024;

const STYLES = `
@page { size: A4 portrait; margin: 20mm 22mm 22mm; }
* { box-sizing: border-box; }
html { background: white; color: #1f1e1d; }
body {
  margin: 0;
  font-family: Georgia, "Times New Roman", serif;
  font-size: 11pt;
  line-height: 1.62;
  overflow-wrap: anywhere;
  word-break: normal;
  hyphens: none;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}
body.large { font-size: 13.5pt; line-height: 1.64; }
main { display: block; }
.explanation {
  margin: 0 0 9mm;
  padding: 0 0 8mm;
  border-bottom: 0.5pt solid #e7e1d7;
}
.explanation:last-child { margin-bottom: 0; padding-bottom: 0; border-bottom: none; }
.explanation p { margin: 0 0 3.2mm; }
.explanation > :last-child { margin-bottom: 0; }
.lead {
  font-size: 1.16em;
  line-height: 1.52;
  margin: 0 0 4.2mm;
}
.label {
  font-family: "Segoe UI", Arial, sans-serif;
  font-size: 0.7em;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #b05a3c;
  margin: 0 0 1.6mm;
}
.terms { list-style: none; margin: 0 0 4mm; padding: 0; }
.terms li {
  margin: 0;
  padding: 1.8mm 0;
  border-bottom: 0.4pt solid #ece6dc;
  break-inside: avoid;
}
.terms li:first-child { border-top: 0.4pt solid #ece6dc; }
.terms li strong {
  font-family: "Segoe UI", Arial, sans-serif;
  font-size: 0.92em;
  font-weight: 600;
  color: #1f1e1d;
}
.terms li strong + span::before { content: " — "; color: #a39d92; font-weight: 400; }
.terms li strong + span { color: #55514a; }
.callout {
  margin: 0 0 3.4mm;
  padding: 3.2mm 4.2mm 3.4mm;
  background: #faf6f1;
  border-left: 2.4pt solid #c96442;
  border-radius: 1.2mm;
  break-inside: avoid;
}
.callout p:last-child { margin-bottom: 0; }
.callout .label { color: #a44f31; }
.callout.remember { background: #f2f6f2; border-left-color: #315f4c; }
.callout.remember .label { color: #2c5a46; }
.explanation h2, .explanation h3 {
  font-family: Georgia, "Times New Roman", serif;
  color: #1f1e1d;
  line-height: 1.25;
  margin: 5mm 0 2.4mm;
  break-after: avoid;
}
.explanation h2 { font-size: 1.3em; font-weight: 700; }
.explanation h3 { font-size: 1.12em; font-weight: 700; }
.explanation ul, .explanation ol { margin: 0 0 3.4mm; padding-left: 6mm; }
.explanation li { margin: 0 0 1.4mm; padding-left: 0.8mm; }
.explanation li::marker { color: #b05a3c; }
.explanation blockquote {
  margin: 0 0 3.4mm;
  padding: 0 0 0 4mm;
  border-left: 2pt solid #d8cfc2;
  color: #55514a;
  font-style: italic;
}
.explanation pre {
  margin: 0 0 3.4mm;
  padding: 3mm 4mm;
  background: #f4f1eb;
  border-radius: 1.2mm;
  font-family: Consolas, "Courier New", monospace;
  font-size: 0.86em;
  line-height: 1.45;
  white-space: pre-wrap;
}
.explanation code {
  font-family: Consolas, "Courier New", monospace;
  font-size: 0.88em;
  background: #f4f1eb;
  padding: 0 1mm;
  border-radius: 0.6mm;
}
.explanation pre code { background: none; padding: 0; font-size: 1em; }
.explanation strong { font-weight: 700; }
`;

const STYLE_HASH = createHash('sha256').update(STYLES).digest('base64');
const CSP = `default-src 'none'; base-uri 'none'; object-src 'none'; script-src 'none'; style-src 'sha256-${STYLE_HASH}'; img-src 'none'; font-src 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'`;
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeText(text) {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character]);
}

const PART_LABELS = [
  { key: 'plain', re: /^in plain words\s*:\s*/i, label: 'In plain words' },
  { key: 'terms', re: /^key terms\s*:\s*/i, label: 'Key terms' },
  { key: 'example', re: /^example\s*:\s*/i, label: 'Example' },
  { key: 'remember', re: /^remember\s*:\s*/i, label: 'Remember' },
];

// The app stores each AI explanation as four labelled lines. Reading them back lets the PDF
// present them as a lead paragraph, a term list, and two callout boxes instead of raw text.
// A hand-edited explanation without those labels still prints through the Markdown reader.
function parseExplanation(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const intro = [];
  const parts = new Map();
  let current = null;
  for (const line of lines) {
    const trimmed = line.trimStart();
    const found = PART_LABELS.map((part) => ({ part, match: part.re.exec(trimmed) })).find((entry) => entry.match);
    if (found) {
      current = found.part.key;
      parts.set(current, [trimmed.slice(found.match[0].length)]);
    } else if (current) {
      parts.get(current).push(line);
    } else {
      intro.push(line);
    }
  }
  return { intro: intro.join('\n').trim(), parts };
}

function inline(text) {
  return escapeText(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
}

function renderLines(lines) {
  return lines.map((line) => inline(line.replace(/\s+$/, ''))).join('<br>');
}

// Small, safe Markdown reader: headings, lists, quotes, fenced code, and inline emphasis.
// Every piece of model text is escaped before any known tag is added.
function renderMarkdown(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let paragraph = [];
  let list = null;
  let quote = [];
  let code = null;
  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${renderLines(paragraph)}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${renderLines(quote)}</blockquote>`);
    quote = [];
  };
  const flushAll = () => { flushParagraph(); flushList(); flushQuote(); };
  for (const line of lines) {
    const trimmed = line.trim();
    if (code !== null) {
      if (/^```/.test(trimmed)) {
        out.push(`<pre><code>${escapeText(code.join('\n'))}</code></pre>`);
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (/^```/.test(trimmed)) { flushAll(); code = []; continue; }
    if (!trimmed) { flushAll(); continue; }
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushAll();
      const tag = heading[1].length <= 2 ? 'h2' : 'h3';
      out.push(`<${tag}>${inline(heading[2])}</${tag}>`);
      continue;
    }
    const quoted = /^>\s?(.*)$/.exec(trimmed);
    if (quoted) { flushParagraph(); flushList(); quote.push(quoted[1]); continue; }
    flushQuote();
    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (bullet || numbered) {
      flushParagraph();
      const kind = bullet ? 'ul' : 'ol';
      if (list !== kind) { flushList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((bullet || numbered)[1])}</li>`);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  if (code !== null) out.push(`<pre><code>${escapeText(code.join('\n'))}</code></pre>`);
  flushAll();
  return out.join('\n');
}

function termsFrom(raw) {
  return raw.join('\n').split(/[;\n\u2022]/).map((item) => item.trim()).filter(Boolean);
}

function renderTerm(item) {
  const split = /^(.{1,90}?)\s*(?::\s+|\s+[—–-]\s+)(.+)$/.exec(item);
  if (split) return `<li><strong>${inline(split[1])}</strong><span>${inline(split[2])}</span></li>`;
  return `<li><span>${inline(item)}</span></li>`;
}

function renderStructured(parsed) {
  const chunks = [];
  if (parsed.intro) chunks.push(renderMarkdown(parsed.intro));
  for (const { key, label } of PART_LABELS) {
    if (!parsed.parts.has(key)) continue;
    const raw = parsed.parts.get(key);
    const text = raw.join('\n').trim();
    if (!text) continue;
    if (key === 'plain') {
      chunks.push(`<p class="lead">${inline(text.replace(/\s*\n\s*/g, ' '))}</p>`);
    } else if (key === 'terms') {
      const items = termsFrom(raw);
      if (items.length) {
        chunks.push(`<div class="terms-block"><p class="label">${label}</p><ul class="terms">${items.map(renderTerm).join('')}</ul></div>`);
      }
    } else {
      const kind = key === 'remember' ? 'callout remember' : 'callout example';
      chunks.push(`<aside class="${kind}"><p class="label">${label}</p>${renderMarkdown(text)}</aside>`);
    }
  }
  return chunks.join('\n');
}

function renderExplanation(text) {
  const parsed = parseExplanation(text);
  return parsed.parts.size ? renderStructured(parsed) : renderMarkdown(text);
}

export function studyHtml(guide) {
  const { title, sections, settings } = guide;
  // The PDF holds AI explanations only: no titles, slide text, notes, warnings, labels, or model names.
  const explanations = sections.filter((section) => typeof section.explanation === 'string'
    && section.explanation.trim() && section.explanationAi && typeof section.explanationAi.model === 'string'
    && section.explanationAi.model.trim());
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${escapeText(title)}</title>
<style>${STYLES}</style>
</head>
<body class="${settings.fontSize === 'large' ? 'large' : 'comfortable'}">
<main>
${explanations.map((section) => {
  const body = renderExplanation(section.explanation);
  return body ? `<section class="explanation">\n${body}\n</section>` : '';
}).filter(Boolean).join('\n')}
</main>
</body>
</html>`;
}

async function findBrowser() {
  const failures = [];
  if (process.env.TOTN_STUDY_PDF_FORCE_NO_BROWSER) {
    failures.push(new Error('forced unavailable for test'));
    const message = process.platform === 'win32'
      ? 'No installed Windows Edge executable was found.'
      : 'No installed Chrome, Chromium, or Edge executable was found.';
    const error = new Error(message, { cause: new AggregateError(failures, 'Browser installation checks') });
    error.code = 'BROWSER_NOT_FOUND';
    throw error;
  }
  if (process.platform === 'win32') {
    const roots = [
      process.env['ProgramFiles(x86)'],
      process.env.ProgramFiles,
      process.env.ProgramW6432,
      process.env.LOCALAPPDATA,
      'C:\\Program Files (x86)',
      'C:\\Program Files',
    ].filter(Boolean);
    const candidates = new Set(roots.map((root) => win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')));
    for (const executable of candidates) {
      try {
        if ((await stat(executable)).isFile()) return executable;
      } catch (error) {
        failures.push(error);
      }
    }
  } else {
    const names = process.platform === 'darwin'
      ? ['Google Chrome', 'Chromium', 'Microsoft Edge']
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'msedge', 'chrome'];
    const dirs = process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS', '/Applications/Chromium.app/Contents/MacOS', '/Applications/Microsoft Edge.app/Contents/MacOS']
      : (process.env.PATH || '').split(':').filter(Boolean).concat(['/usr/bin', '/usr/local/bin', '/opt/google/chrome']);
    const candidates = new Set();
    if (process.platform === 'darwin') {
      for (let i = 0; i < names.length; i++) candidates.add(join(dirs[i], names[i]));
    } else {
      for (const dir of dirs) for (const name of names) candidates.add(join(dir, name));
    }
    for (const executable of candidates) {
      try {
        const info = await stat(executable);
        if (info.isFile()) return executable;
      } catch (error) {
        failures.push(error);
      }
    }
  }
  const message = process.platform === 'win32'
    ? 'No installed Windows Edge executable was found.'
    : 'No installed Chrome, Chromium, or Edge executable was found.';
  const error = new Error(message, {
    cause: new AggregateError(failures, 'Browser installation checks'),
  });
  error.code = 'BROWSER_NOT_FOUND';
  throw error;
}

function isRunning(child) {
  return child.pid && child.exitCode === null && child.signalCode === null;
}

async function terminateOwnedTree(child) {
  if (!isRunning(child)) return;
  if (process.platform === 'win32') {
    // Only this invocation's PID tree is addressed; never kill by image name.
    const taskkill = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    await new Promise((resolve, reject) => {
      execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        timeout: 5_000,
        maxBuffer: 16 * 1024,
      }, (error) => {
        if (error && isRunning(child)) {
          try {
            child.kill();
          } catch (killError) {
            reject(new AggregateError([error, killError], 'Could not stop the PDF browser.'));
            return;
          }
          reject(error);
        } else {
          resolve();
        }
      });
    });
    return;
  }
  // Non-Windows: terminate the owned process directly.
  try { child.kill('SIGTERM'); } catch {}
  if (isRunning(child)) {
    try { child.kill('SIGKILL'); } catch {}
  }
}

async function pdfFileComplete(pdfPath) {
  let handle;
  try {
    handle = await open(pdfPath, 'r');
    const { size } = await handle.stat();
    if (!Number.isSafeInteger(size) || size < 8) return false;
    const head = Buffer.alloc(Math.min(size, 8));
    const tail = Buffer.alloc(Math.min(size, 1024));
    await handle.read(head, 0, head.length, 0);
    await handle.read(tail, 0, tail.length, size - tail.length);
    return /^%PDF-\d\.\d/.test(head.toString('ascii')) && /%%EOF\s*$/.test(tail.toString('ascii'));
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

// On current Windows Edge, the launched process can exit before its detached headless
// print job finishes writing the PDF. When Edge created its profile, wait for the
// complete file until the export deadline instead of failing on a missing file.
async function awaitDetachedOutput(directory, pdfPath, deadline) {
  let profile;
  try { profile = await stat(join(directory, 'profile')); } catch { return; }
  if (!profile.isDirectory()) return;
  while (Date.now() < deadline) {
    if (await pdfFileComplete(pdfPath)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function printWithEdge(executable, directory, htmlPath, pdfPath, { singleProcess = false } = {}) {
  const startedAt = Date.now();
  const args = [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-mode',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--disable-domain-reliability',
    '--disable-client-side-phishing-detection',
    '--disable-breakpad',
    ...(singleProcess ? ['--single-process'] : []),
    '--disable-crash-reporter',
    '--safebrowsing-disable-auto-update',
    '--metrics-recording-only',
    '--disable-features=MediaRouter,OptimizationHints,Translate,msEdgeSidebarV2,msSmartScreenProtection',
    '--host-resolver-rules=MAP * ~NOTFOUND',
    `--user-data-dir=${join(directory, 'profile')}`,
    `--disk-cache-dir=${join(directory, 'cache')}`,
    `--crash-dumps-dir=${join(directory, 'crashes')}`,
    '--no-pdf-header-footer',
    '--export-tagged-pdf',
    `--print-to-pdf=${pdfPath}`,
    pathToFileURL(htmlPath).href,
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      cwd: directory,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const diagnostics = [];
    let diagnosticBytes = 0;
    let failure;
    let termination;
    let finished = false;

    function capture(chunk) {
      const remaining = MAX_DIAGNOSTICS_BYTES - diagnosticBytes;
      if (remaining > 0) {
        const part = Buffer.from(chunk.subarray(0, remaining));
        diagnostics.push(part);
        diagnosticBytes += part.length;
      }
      // Continue draining both pipes even after the retained diagnostic limit.
    }

    async function finish(code, signal) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (termination) {
        try {
          await termination;
        } catch (error) {
          failure.cleanupCause = error;
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
      if (!failure && code === 0) await awaitDetachedOutput(directory, pdfPath, startedAt + EDGE_TIMEOUT_MS);
      if (!failure && code !== 0) {
        failure = new Error(`The browser exited with code ${code} and signal ${signal || 'none'}.`);
      }
      if (failure) {
        failure.diagnostics = Buffer.concat(diagnostics).toString('utf8');
        reject(failure);
      } else {
        resolve();
      }
    }

    const timer = setTimeout(() => {
      failure = new Error('The Edge PDF process exceeded its 60-second time limit.');
      failure.code = 'EDGE_TIMEOUT';
      termination = terminateOwnedTree(child);
      // An inherited pipe may stay open after the owned process tree terminates.
      termination.then(() => finish(null, 'timeout'), () => finish(null, 'timeout'));
    }, EDGE_TIMEOUT_MS);

    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.once('error', (error) => { failure = error; });
    child.once('close', (code, signal) => { void finish(code, signal); });
  });
}

function exportError(cause) {
  const unavailable = cause.code === 'BROWSER_NOT_FOUND' || cause.code === 'EDGE_NOT_FOUND';
  const message = unavailable
    ? (process.platform === 'win32'
      ? 'Guide PDF export requires Microsoft Edge on Windows. Edge was not found in its usual installation folders.'
      : 'Guide PDF export requires Chrome, Chromium, or Microsoft Edge. None was found in the usual installation folders.')
    : cause.code === 'EDGE_TIMEOUT'
      ? 'Guide PDF export took too long. Try exporting fewer sections and try again.'
      : 'The study PDF could not be exported. Close any stuck export, then try again. Your original slides have not been changed.';
  const error = new Error(message, { cause });
  error.code = unavailable ? 'STUDY_PDF_BROWSER_UNAVAILABLE' : 'STUDY_PDF_EXPORT_FAILED';
  return error;
}

export async function renderStudyPdf(guide) {
  let directory;
  let result;
  let failure;
  try {
    const html = studyHtml(guide);
    const browser = await findBrowser();
    directory = await mkdtemp(join(tmpdir(), 'totn-study-pdf-'));
    const htmlPath = join(directory, 'study.html');
    const pdfPath = join(directory, 'study.pdf');
    await writeFile(htmlPath, html, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    // WSL1 on kernel 4.4 crashes the normal headless renderer. On Linux, retry once
    // with --single-process when the first run fails, using a fresh browser profile.
    const attempts = process.platform === 'linux' ? [false, true] : [false];
    for (let index = 0; index < attempts.length; index++) {
      try {
        if (index > 0) {
          for (const name of ['profile', 'cache', 'crashes']) {
            await rm(join(directory, name), { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
          }
          await rm(pdfPath, { force: true });
        }
        await printWithEdge(browser, directory, htmlPath, pdfPath, { singleProcess: attempts[index] });
        const file = await stat(pdfPath);
        if (!file.isFile() || file.size < 8 || file.size > MAX_PDF_BYTES) {
          throw new Error('The browser did not produce a PDF within the 128 MiB output limit.');
        }
        result = await readFile(pdfPath);
        if (!/^%PDF-\d\.\d/.test(result.subarray(0, 8).toString('ascii')) ||
            !/%%EOF\s*$/.test(result.subarray(-1024).toString('ascii'))) {
          throw new Error('The browser produced an incomplete or invalid PDF.');
        }
        break;
      } catch (cause) {
        if (index === attempts.length - 1) throw cause;
      }
    }
  } catch (cause) {
    failure = exportError(cause);
  } finally {
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
      } catch (cause) {
        if (failure) failure.cleanupCause = cause;
        else failure = exportError(cause);
      }
    }
  }
  if (failure) throw failure;
  return result;
}
