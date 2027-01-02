import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import { win32, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderStudyPdf, studyHtml } from './study-pdf.mjs';

const slideText = [
  'The membrane surrounds the cell.',
  'Keep this original line.',
  'And its second line.',
  'The original wording is retained.',
  'PRESENTER_ONLY',
  'On the slide',
  'Presenter notes',
  'Self-check',
];

function guideFixture(settings = {}) {
  return {
    title: 'Biology & revision',
    sourceName: 'Original lecture.pptx',
    sections: [
      {
        id: 'topic-one',
        slideNumber: 3,
        title: 'Cell structure',
        points: ['The membrane surrounds the cell.', 'Keep this original line.\nAnd its second line.'],
        speakerNotes: 'PRESENTER_ONLY: discuss the diagram.\nKeep the next line.',
        explanation: 'MY_EXPLANATION: my own connection.\nA second thought.',
        explanationAi: { model: 'local-test-model' },
        warnings: ['SLIDE_WARNING: diagram text may be incomplete.'],
        hidden: false,
      },
      {
        id: 'topic-two',
        slideNumber: 8,
        title: 'Additional context',
        points: ['The original wording is retained.'],
        speakerNotes: 'PRESENTER_ONLY: the hidden slide has notes too.',
        explanation: 'SECOND_EXPLANATION: additional context.',
        explanationAi: { model: 'local-test-model' },
        warnings: [],
        hidden: true,
      },
    ],
    warnings: ['GLOBAL_WARNING: review the original diagrams.'],
    settings: { includeNotes: true, includeQuestions: true, fontSize: 'comfortable', ...settings },
  };
}

function escaped(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function stylesIn(html) {
  const match = html.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(match, 'the document has its own static stylesheet');
  return match[1];
}

function assertNoSlideText(html) {
  for (const text of slideText) assert.ok(!html.includes(text), `slide text must stay out of the PDF: ${text}`);
  assert.doesNotMatch(html, /<ul class="points|class="notes|class="check/);
  assert.doesNotMatch(stylesIn(html), /\.points|\.notes|\.check/);
}

function restoreBuiltinsAfter(t) {
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

const actualStat = fs.stat;
const actualSpawn = childProcess.spawn;
const edgePathPattern = /[\\/]Microsoft[\\/]Edge[\\/]Application[\\/]msedge\.exe$/i;

async function installedEdge() {
  if (process.platform !== 'win32') return undefined;
  const roots = [
    'C:\\Program Files (x86)', 'C:\\Program Files',
    process.env['ProgramFiles(x86)'], process.env.ProgramFiles,
    process.env.ProgramW6432, process.env.LOCALAPPDATA,
  ].filter(Boolean);
  for (const root of roots) {
    const executable = win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    try {
      if ((await actualStat(executable)).isFile()) return executable;
    } catch { /* An absent installation is an explicit native-test skip. */ }
  }
  return undefined;
}

function pretendEdgeExists(t) {
  t.mock.method(fs, 'stat', async (path, ...args) => {
    if (edgePathPattern.test(String(path))) return { isFile: () => true };
    return actualStat(path, ...args);
  });
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  // No OS process is created, so there is deliberately no real PID to kill.
  return child;
}

test('the PDF holds AI explanations only and nothing else', () => {
  const guide = guideFixture();
  const before = structuredClone(guide);
  const html = studyHtml(guide);
  assert.match(html, /^<!doctype html>/);
  assert.equal((html.match(/<section class="explanation">/g) || []).length, 2);
  assert.ok(html.includes(escaped('MY_EXPLANATION: my own connection.')));
  assert.ok(html.includes(escaped('A second thought.')));
  assert.ok(html.includes(escaped('SECOND_EXPLANATION: additional context.')));
  const body = html.slice(html.indexOf('<body'), html.indexOf('</body>'));
  for (const excluded of [
    'Biology &amp; revision', 'Original lecture.pptx', 'Cell structure', 'Additional context', 'Source slide',
    'Your explanation', 'AI-assisted explanation', 'Local model', 'local-test-model', 'No explanation was generated',
    'SLIDE_WARNING', 'GLOBAL_WARNING', 'Hidden slide', 'class="contents"', 'PRESENTER_ONLY', 'Self-check',
  ]) assert.ok(!body.includes(excluded), `excluded PDF content: ${excluded}`);
  assert.doesNotMatch(body, /<(?:h1|nav|header)\b/i);
  assert.doesNotMatch(body, /class="label"|class="callout|class="terms/, 'no fixed labels are invented when the explanation has none');
  assert.equal((body.match(/<section class="explanation">/g) || []).length, 2, 'only the two AI explanations are printed');
  assert.deepEqual(guide, before, 'rendering must not mutate the guide');
});

test('slide bullets, speaker notes, warnings, and self-check prompts never reach the PDF', () => {
  const html = studyHtml(guideFixture());
  assertNoSlideText(html);
  assert.doesNotMatch(html, /The membrane surrounds the cell\./);
  assert.doesNotMatch(html, /PRESENTER_ONLY/);
  assert.doesNotMatch(html, /The original wording is retained\./);
  assert.doesNotMatch(html, /SLIDE_WARNING|GLOBAL_WARNING|Hidden slide|Original lecture\.pptx/);
  assert.doesNotMatch(html, /Explain this slide in your own words|recall its points without looking/);
  assert.ok(html.includes('MY_EXPLANATION'), 'the AI explanation is the content that is printed');
});

test('all AI explanations print in order without titles, contents, or slide labels', () => {
  const guide = guideFixture();
  guide.sections = Array.from({ length: 5 }, (_, index) => ({
    ...guide.sections[0], slideNumber: index + 1, title: `Topic ${index + 1}`,
    explanation: `EXPLANATION_${index + 1}`, warnings: [],
  }));
  guide.sections[2].title = 'Topic <img src=x onerror=alert(1)> three';
  const html = studyHtml(guide);
  assert.doesNotMatch(html, /class="contents"|Source slide|Topic (?:\d|<img)/);
  assert.doesNotMatch(html, /<img\b|<script|<a\b/);
  assert.equal((html.match(/<section class="explanation">/g) || []).length, 5);
  assert.doesNotMatch(html, /class="label"|class="callout|class="terms/, 'no extra formatting labels are added');
  let previous = -1;
  for (let index = 1; index <= 5; index++) {
    const position = html.indexOf(`EXPLANATION_${index}`);
    assert.ok(position > previous, `explanation ${index} is in order`);
    previous = position;
  }
  assertNoSlideText(html);
});

test('only AI-attributed explanations are included and model names stay out', () => {
  const guide = guideFixture();
  guide.sections[0].explanationAi = { model: '<img src=x onerror=alert(1)>' };
  guide.sections[0].explanation = 'A generated example with <literal> text.';
  guide.sections[1].explanationAi = null;
  guide.sections[1].explanation = 'HUMAN_ONLY_TEXT: this must not print.';
  const html = studyHtml(guide);
  assert.match(html, /A generated example with &lt;literal&gt; text/);
  assert.ok(!html.includes('HUMAN_ONLY_TEXT'));
  assert.doesNotMatch(html, /<img\b|Local model|local-test-model|AI-assisted explanation|Your explanation|not AI-rewritten/);
  assert.equal((html.match(/<section class="explanation">/g) || []).length, 1);
  assertNoSlideText(html);
});

test('untrusted text is escaped everywhere and cannot create links, scripts, or resources', () => {
  const payload = '</title></style><script>alert("x")</script><img src="https://example.invalid/x" onerror=\'x\'>&\nCafé e\u0301 Ελληνικά 中文 العربية\r\n\tsecond line';
  const guide = guideFixture();
  guide.title = `TITLE ${payload}`;
  guide.sourceName = `SOURCE file:///C:/private/secret.pptx ${payload}`;
  guide.warnings = [`GLOBAL ${payload}`];
  const section = {
    id: '" onclick="alert(1)', slideNumber: 5, title: `TOPIC ${payload}`,
    points: [`POINT ${payload}`, 'Literal &lt;markup&gt; stays literal.'],
    speakerNotes: `NOTES ${payload}`, explanation: `EXPLANATION ${payload}`,
    explanationAi: { model: `MODEL ${payload}` },
    warnings: [`WARNING ${payload}`], hidden: true,
  };
  guide.sections = [section, { ...section, slideNumber: 6 }, { ...section, slideNumber: 7 }, { ...section, slideNumber: 8 }];
  const html = studyHtml(guide);
  assert.ok(html.includes(escaped('EXPLANATION </title></style><script>alert("x")</script>')), 'the AI explanation survives escaping');
  assert.ok(html.includes(escaped(guide.title)), 'the document title is escaped');
  for (const text of [escaped(guide.sourceName), escaped(section.title), escaped(section.explanationAi.model),
    escaped(section.points[0]), escaped(section.speakerNotes), ...section.warnings.map(escaped), ...guide.warnings.map(escaped)]) {
    assert.ok(!html.includes(text), 'non-explanation content is not in the PDF as escaped text');
  }
  assert.doesNotMatch(html, /<(?:script|img|iframe|svg|a|link|form)\b/i);
  assert.doesNotMatch(html, /\bid="[^"]*onclick/i);
  assert.doesNotMatch(html, /\bid="topic-/);
  assert.ok(!html.includes(section.id));
  assert.equal((html.match(/<section class="explanation">/g) || []).length, 4);
  assert.equal((html.match(/<style>/g) || []).length, 1);
  assert.equal((html.match(/<\/title>/g) || []).length, 1);
  const style = stylesIn(html);
  const hash = createHash('sha256').update(style).digest('base64');
  assert.ok(html.includes(`style-src 'sha256-${hash}'`));
  for (const directive of ['default-src', 'script-src', 'connect-src', 'font-src', 'img-src', 'object-src', 'base-uri', 'form-action']) {
    assert.ok(html.includes(`${directive} 'none'`));
  }
  assert.doesNotMatch(html, /'unsafe-inline'|'unsafe-eval'/);
  assert.doesNotMatch(style, /@import|url\s*\(/i);
});

test('reading settings change the PDF only through its font size', () => {
  const bySize = {};
  for (const includeNotes of [false, true]) {
    for (const includeQuestions of [false, true]) {
      for (const fontSize of ['comfortable', 'large']) {
        const html = studyHtml(guideFixture({ includeNotes, includeQuestions, fontSize }));
        assert.ok(html.includes(`<body class="${fontSize}">`));
        assertNoSlideText(html);
        assert.ok(html.includes('MY_EXPLANATION'));
        assert.ok(html.includes('SECOND_EXPLANATION'));
        assert.ok(!html.includes('SLIDE_WARNING'));
        assert.ok(!html.includes('GLOBAL_WARNING'));
        assert.ok(!html.includes('Hidden slide'));
        assert.ok(!html.includes('No explanation was generated for this slide.'));
        (bySize[fontSize] ??= new Set()).add(html);
      }
    }
  }
  assert.equal(bySize.comfortable.size, 1, 'notes and self-check settings never reach the PDF');
  assert.equal(bySize.large.size, 1);
  assert.equal([...bySize.comfortable][0].replace('class="comfortable"', 'class="large"'), [...bySize.large][0],
    'font size is the only settings difference in the PDF');
});

test('a slide without an AI explanation is left out instead of inventing content', () => {
  const guide = guideFixture();
  guide.sections = [{
    ...guide.sections[0], slideNumber: 4, title: 'Diagram only', explanation: '',
    explanationAi: { model: 'test-model' }, warnings: [], hidden: false,
  }];
  const html = studyHtml(guide);
  assert.doesNotMatch(html, /class="explanation"|No explanation was generated|Local model:|test-model|MY_EXPLANATION|SLIDE_WARNING/);
  assert.equal((html.match(/<section class="explanation">/g) || []).length, 0);
  assertNoSlideText(html);
});

test('empty optional content is omitted without inventing study material', () => {
  const guide = guideFixture();
  guide.warnings = [];
  guide.sections = [{ id: 'empty', slideNumber: 1, title: '', points: [], speakerNotes: '', explanation: '', warnings: [], hidden: false }];
  const html = studyHtml(guide);
  assert.match(html, /<main>\s*<\/main>/);
  assert.doesNotMatch(html, /class="explanation"|No explanation|Extraction warnings|Source warnings|Hidden slide|Local model:|<aside\b|<ul\b|<li\b/);
});

test('an explanation with a long unbroken string wraps inside its block', () => {
  const unbroken = `UNBROKEN_START${'UnbrokenSource'.repeat(400)}UNBROKEN_END`;
  const guide = guideFixture();
  guide.sections = [{ ...guide.sections[0], explanation: unbroken }];
  const html = studyHtml(guide);
  const block = html.slice(html.indexOf('<section class="explanation">'), html.indexOf('</section>'));
  assert.match(block, /^<section class="explanation">\s*<p>UNBROKEN_START/);
  assert.ok(block.includes(`${unbroken}</p>`), 'the unbroken string is printed whole, not truncated');
  assert.doesNotMatch(block, /<(?:ul|li)\b|<br\b/);
  const style = stylesIn(html);
  assert.match(style, /overflow-wrap:\s*anywhere/);
  assert.match(style, /word-break:\s*normal/);
  assert.match(style, /\.callout\s*\{[^}]*break-inside:\s*avoid/);
  assert.doesNotMatch(style, /\.explanation\s*\{[^}]*(?:max-height|overflow\s*:|height\s*:)/);
});

test('A4 typography lets long explanations and warnings flow without clipping', () => {
  const guide = guideFixture();
  const longExplanation = `FIRST_LINE\n${'Explanation text stays unchanged.\n'.repeat(6000)}LAST_LINE`;
  const unbroken = `UNBROKEN_START${'Ω'.repeat(120000)}UNBROKEN_END`;
  const warning = `WARNING_START\n${'Review this against the original slide.\n'.repeat(200)}WARNING_END`;
  guide.sections = [
    { ...guide.sections[0], explanation: longExplanation, warnings: [warning] },
    { ...guide.sections[1], explanation: unbroken },
  ];
  assert.ok(longExplanation.length + unbroken.length + warning.length < 350000);
  const html = studyHtml(guide);
  for (const text of ['FIRST_LINE', 'LAST_LINE', 'Explanation text stays unchanged.', unbroken]) assert.ok(html.includes(text), 'long explanations are not shortened or split semantically');
  assert.ok(!html.includes(warning), 'warnings are not printed in the PDF');
  assert.doesNotMatch(html, /The membrane surrounds the cell\.|PRESENTER_ONLY/);
  const style = stylesIn(html);
  assert.match(style, /@page\s*\{\s*size:\s*A4 portrait;\s*margin:\s*20mm 22mm 22mm;/);
  assert.match(style, /font-size:\s*11pt/);
  assert.match(style, /body\.large\s*\{\s*font-size:\s*13\.5pt/);
  assert.match(style, /white-space:\s*pre-wrap/);
  assert.match(style, /overflow-wrap:\s*anywhere/);
  assert.match(style, /word-break:\s*normal/);
  assert.doesNotMatch(style, /(?:^|[;{])\s*(?:max-height|height|overflow(?:-[xy])?)\s*:/);
  assert.doesNotMatch(style, /text-overflow|line-clamp|position:\s*(?:fixed|absolute)/);
});

test('all 100 validated sections appear in original order, including the last content', () => {
  const guide = guideFixture({ includeNotes: false, includeQuestions: false });
  guide.sections = Array.from({ length: 100 }, (_, index) => ({
    ...guide.sections[0], id: `source-${index}`, slideNumber: index + 1,
    title: `TOPIC_${index + 1}_TITLE`, explanation: index % 25 === 0 ? '' : `EXPLANATION_${index + 1}_TEXT`,
    speakerNotes: `NOTES_${index + 1}_TEXT`, points: [`POINT_${index + 1}_TEXT`],
    warnings: [], hidden: index === 99,
  }));
  const html = studyHtml(guide);
  const expected = guide.sections.filter((entry) => entry.explanation);
  assert.equal(expected.length, 96, 'four sections have no explanation and are left out');
  assert.equal((html.match(/<section class="explanation">/g) || []).length, 96);
  assert.doesNotMatch(html, /class="label"|class="callout|class="terms/, 'no extra formatting labels are added');
  let previous = -1;
  for (const section of expected) {
    const position = html.indexOf(section.explanation);
    assert.ok(position > previous, `explanation of slide ${section.slideNumber} follows the previous one`);
    previous = position;
  }
  assert.doesNotMatch(html, /TOPIC_\d+_TITLE|POINT_1_TEXT|NOTES_100_TEXT|The membrane surrounds the cell\.|PRESENTER_ONLY|Hidden slide|No explanation/);
});

test('unavailable browser produces a friendly error and never starts another browser', { skip: process.platform !== 'win32' }, async (t) => {
  restoreBuiltinsAfter(t);
  t.mock.method(fs, 'stat', async (path, ...args) => {
    if (edgePathPattern.test(String(path))) throw Object.assign(new Error('missing test executable'), { code: 'ENOENT' });
    return actualStat(path, ...args);
  });
  t.mock.method(childProcess, 'spawn', () => assert.fail('No browser should start without a browser.'));
  syncBuiltinESMExports();
  await assert.rejects(renderStudyPdf(guideFixture()), (error) => {
    assert.equal(error.code, 'STUDY_PDF_BROWSER_UNAVAILABLE');
    assert.match(error.message, /Microsoft Edge on Windows/);
    assert.ok(error.cause instanceof Error);
    assert.doesNotMatch(error.message, /missing test executable|ENOENT/);
    return true;
  });
});

test('unavailable browser produces a friendly error on non-Windows', { skip: process.platform === 'win32' }, async (t) => {
  restoreBuiltinsAfter(t);
  process.env.TOTN_STUDY_PDF_FORCE_NO_BROWSER = '1';
  t.after(() => { delete process.env.TOTN_STUDY_PDF_FORCE_NO_BROWSER; });
  t.mock.method(childProcess, 'spawn', () => assert.fail('No browser should start without a browser.'));
  syncBuiltinESMExports();
  await assert.rejects(renderStudyPdf(guideFixture()), (error) => {
    assert.equal(error.code, 'STUDY_PDF_BROWSER_UNAVAILABLE');
    assert.match(error.message, /Chrome, Chromium, or Microsoft Edge/);
    assert.ok(error.cause instanceof Error);
    return true;
  });
});

test('unexpected input errors are wrapped and never return pretend PDF content', async () => {
  await assert.rejects(renderStudyPdf(null), (error) => {
    assert.equal(error.code, 'STUDY_PDF_EXPORT_FAILED');
    assert.match(error.message, /could not be exported/);
    assert.ok(error.cause instanceof TypeError);
    return true;
  });
});

test('browser launch and exit failures retain bounded diagnostics and remove owned files on non-Windows', { skip: process.platform === 'win32' }, async (t) => {
  restoreBuiltinsAfter(t);
  const browserPathPattern = /\/(google-chrome|google-chrome-stable|chromium|chromium-browser|microsoft-edge|microsoft-edge-stable|msedge|chrome|microsoft edge|edge)$/i;
  t.mock.method(fs, 'stat', async (path, ...args) => {
    if (browserPathPattern.test(String(path))) return { isFile: () => true };
    return actualStat(path, ...args);
  });
  const directories = [];
  let emitLaunchError = true;
  t.mock.method(childProcess, 'spawn', (_file, _args, options) => {
    directories.push(options.cwd);
    const child = fakeChild();
    queueMicrotask(() => {
      child.stderr.write(Buffer.alloc(100000, 'x'));
      if (emitLaunchError) child.emit('error', new Error('PRIVATE_LAUNCH_FAILURE'));
      child.exitCode = 1;
      child.emit('close', 1, null);
    });
    return child;
  });
  syncBuiltinESMExports();
  for (const launchError of [true, false]) {
    emitLaunchError = launchError;
    await assert.rejects(renderStudyPdf(guideFixture()), (error) => {
      assert.equal(error.code, 'STUDY_PDF_EXPORT_FAILED');
      assert.ok(error.cause instanceof Error);
      assert.equal(Buffer.byteLength(error.cause.diagnostics), 64 * 1024);
      assert.doesNotMatch(error.message, /PRIVATE_LAUNCH_FAILURE|xxxx/);
      return true;
    });
  }
  for (const directory of directories) await assert.rejects(actualStat(directory), { code: 'ENOENT' });
});

test('on Linux, a failed first run retries once with --single-process and a fresh profile', async (t) => {
  restoreBuiltinsAfter(t);
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  t.after(() => Object.defineProperty(process, 'platform', originalPlatform));
  const browserPathPattern = /[\\/](google-chrome|google-chrome-stable|chromium|chromium-browser|microsoft-edge|microsoft-edge-stable|msedge|chrome|microsoft edge|edge)$/i;
  t.mock.method(fs, 'stat', async (path, ...args) => {
    if (browserPathPattern.test(String(path))) return { isFile: () => true };
    return actualStat(path, ...args);
  });
  const launches = [];
  const directories = [];
  t.mock.method(childProcess, 'spawn', (_file, args, options) => {
    directories.push(options.cwd);
    launches.push(args);
    const attempt = launches.length;
    const child = fakeChild();
    setImmediate(async () => {
      try {
        if (attempt === 1) {
          child.exitCode = 1;
          child.emit('close', 1, null);
          return;
        }
        const profile = args.find((arg) => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
        await assert.rejects(actualStat(profile), { code: 'ENOENT' }, 'the retry uses a fresh profile');
        const pdfPath = args.find((arg) => arg.startsWith('--print-to-pdf=')).slice('--print-to-pdf='.length);
        await fs.writeFile(pdfPath, '%PDF-1.4\nretry output\n%%EOF\n');
        child.exitCode = 0;
        child.emit('close', 0, null);
      } catch (error) {
        child.emit('error', error);
        child.emit('close', 1, null);
      }
    });
    return child;
  });
  syncBuiltinESMExports();
  const pdf = await renderStudyPdf(guideFixture());
  assert.match(pdf.toString('latin1'), /^%PDF-1\.4/);
  assert.equal(launches.length, 2, 'one normal run and one retry');
  assert.ok(!launches[0].includes('--single-process'));
  assert.ok(launches[1].includes('--single-process'));
  for (const directory of new Set(directories)) await assert.rejects(actualStat(directory), { code: 'ENOENT' });
});

test('browser launch and exit failures retain bounded diagnostics and remove owned files', { skip: process.platform !== 'win32' }, async (t) => {
  restoreBuiltinsAfter(t);
  pretendEdgeExists(t);
  const directories = [];
  let emitLaunchError = true;
  t.mock.method(childProcess, 'spawn', (_file, _args, options) => {
    directories.push(options.cwd);
    const child = fakeChild();
    queueMicrotask(() => {
      child.stderr.write(Buffer.alloc(100000, 'x'));
      if (emitLaunchError) child.emit('error', new Error('PRIVATE_LAUNCH_FAILURE'));
      child.exitCode = 1;
      child.emit('close', 1, null);
    });
    return child;
  });
  syncBuiltinESMExports();
  for (const launchError of [true, false]) {
    emitLaunchError = launchError;
    await assert.rejects(renderStudyPdf(guideFixture()), (error) => {
      assert.equal(error.code, 'STUDY_PDF_EXPORT_FAILED');
      assert.ok(error.cause instanceof Error);
      assert.equal(Buffer.byteLength(error.cause.diagnostics), 64 * 1024);
      assert.doesNotMatch(error.message, /PRIVATE_LAUNCH_FAILURE|xxxx/);
      return true;
    });
  }
  for (const directory of directories) await assert.rejects(actualStat(directory), { code: 'ENOENT' });
});

test('a successful process with missing or incomplete output still fails without a fallback', { skip: process.platform !== 'win32' }, async (t) => {
  restoreBuiltinsAfter(t);
  pretendEdgeExists(t);
  let output;
  const directories = [];
  t.mock.method(childProcess, 'spawn', (_file, args, options) => {
    directories.push(options.cwd);
    const child = fakeChild();
    setImmediate(async () => {
      try {
        if (output !== undefined) {
          const pdfPath = args.find((arg) => arg.startsWith('--print-to-pdf=')).slice('--print-to-pdf='.length);
          await fs.writeFile(pdfPath, output);
        }
        child.exitCode = 0;
        child.emit('close', 0, null);
      } catch (error) {
        child.emit('error', error);
        child.emit('close', 1, null);
      }
    });
    return child;
  });
  syncBuiltinESMExports();
  for (const invalid of [undefined, '<html>not a PDF</html>', '%PDF-1.7\ntruncated output']) {
    output = invalid;
    await assert.rejects(renderStudyPdf(guideFixture()), { code: 'STUDY_PDF_EXPORT_FAILED' });
  }
  for (const directory of directories) await assert.rejects(actualStat(directory), { code: 'ENOENT' });
});

test('timeout terminates only the owned PID tree and removes its temporary profile', { skip: process.platform !== 'win32' }, async (t) => {
  restoreBuiltinsAfter(t);
  pretendEdgeExists(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = fakeChild();
  child.pid = 123456789;
  let launchResolved;
  const launched = new Promise((resolve) => { launchResolved = resolve; });
  let directory;
  let termination;
  t.mock.method(childProcess, 'spawn', (_file, _args, options) => {
    directory = options.cwd;
    launchResolved();
    return child;
  });
  t.mock.method(childProcess, 'execFile', (executable, args, options, callback) => {
    termination = { executable, args, options };
    queueMicrotask(() => {
      child.exitCode = 1;
      child.emit('close', 1, null);
      callback(null);
    });
  });
  syncBuiltinESMExports();
  const result = renderStudyPdf(guideFixture());
  await launched;
  t.mock.timers.tick(60_000);
  await assert.rejects(result, (error) => {
    assert.equal(error.code, 'STUDY_PDF_EXPORT_FAILED');
    assert.equal(error.cause.code, 'EDGE_TIMEOUT');
    assert.match(error.message, /took too long/);
    return true;
  });
  assert.match(termination.executable, /[\\/]System32[\\/]taskkill\.exe$/i);
  assert.deepEqual(termination.args, ['/PID', String(child.pid), '/T', '/F']);
  assert.equal(termination.options.shell, false);
  assert.equal(termination.options.timeout, 5000);
  assert.equal(termination.options.maxBuffer, 16 * 1024);
  await assert.rejects(actualStat(directory), { code: 'ENOENT' });
});

function inspectPdf(buffer) {
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1000);
  const raw = buffer.toString('latin1');
  // Structural signatures only; printableText checks what a student can actually read.
  assert.match(raw, /^%PDF-\d\.\d/);
  assert.match(raw, /%%EOF\s*$/);
  assert.match(raw, /\/Title \(Study PDF Native Text Check\)/);
  assert.match(raw, /\/Type\s*\/Font\b/);
  assert.match(raw, /\/ToUnicode\b/, 'the text has Unicode font mappings');
  assert.doesNotMatch(raw, /\/Subtype\s*\/Image\b/, 'this guide must not be rasterized screenshots');
  const pages = (raw.match(/\/Type\s*\/Page\b/g) || []).length;
  assert.ok(pages >= 3, `long explanations should flow over multiple pages, got ${pages}`);
  const boxes = [...raw.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
  assert.ok(boxes.length > 0, 'PDF declares its paper dimensions');
  for (const box of boxes) {
    const width = Number(box[3]) - Number(box[1]);
    const height = Number(box[4]) - Number(box[2]);
    assert.ok(Math.abs(width - 595.28) < 2, `A4 width: ${width}`);
    assert.ok(Math.abs(height - 841.89) < 2, `A4 height: ${height}`);
  }
  return { pages, bytes: buffer.length, text: printableText(raw) };
}

// Edge prints each glyph as a code from a subsetted font, so the only way to read
// what a student actually sees is to decode the runs with their ToUnicode maps.
function printableText(raw) {
  const code = (hex) => parseInt(hex, 16);
  const chars = (hex) => (hex.match(/.{1,4}/g) || []).map(code);
  const object = (id) => {
    const start = raw.indexOf(`\n${id} 0 obj`);
    assert.notEqual(start, -1, `PDF object ${id} is missing`);
    return raw.slice(start, raw.indexOf('endobj', start));
  };
  const stream = (body) => {
    let start = body.indexOf('stream') + 6;
    if (body[start] === '\r') start++;
    if (body[start] === '\n') start++;
    return zlib.inflateSync(Buffer.from(body.slice(start, body.indexOf('endstream', start)), 'latin1')).toString('latin1');
  };
  function toUnicode(fontBody) {
    const map = new Map();
    const cmap = stream(object(Number(/\/ToUnicode (\d+) 0 R/.exec(fontBody)[1])));
    for (const block of cmap.matchAll(/begin(bfchar|bfrange)([\s\S]*?)end\1/g)) {
      if (block[1] === 'bfchar') {
        for (const pair of block[2].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
          map.set(code(pair[1]), String.fromCharCode(...chars(pair[2])));
        }
      } else {
        for (const range of block[2].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
          const [low, high] = [code(range[1]), code(range[2])];
          if (range[3] === undefined) {
            [...range[4].matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((dst, offset) => map.set(low + offset, String.fromCharCode(...chars(dst[1]))));
          } else {
            for (let glyph = low, unicode = code(range[3]); glyph <= high; glyph++, unicode++) map.set(glyph, String.fromCharCode(unicode));
          }
        }
      }
    }
    return map;
  }
  const fonts = new Map();
  for (const dict of raw.matchAll(/\/Font <<([\s\S]*?)>>/g)) {
    for (const reference of dict[1].matchAll(/\/(\w+) (\d+) 0 R/g)) fonts.set(reference[1], toUnicode(object(Number(reference[2]))));
  }
  const lines = [];
  for (const page of raw.matchAll(/\/Type \/Page\b[\s\S]*?\/Contents (\d+) 0 R/g)) {
    const content = stream(object(Number(page[1])));
    for (const block of content.matchAll(/BT([\s\S]*?)ET/g)) {
      let line = '';
      let map;
      const shown = (hex) => (hex.match(/.{1,4}/g) || []).map((glyph) => map.get(code(glyph)) ?? '').join('');
      for (const token of block[1].matchAll(/\/(\w+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>\s+Tj|\[([\s\S]*?)\]\s*TJ/g)) {
        if (token[1]) map = fonts.get(token[1]);
        else if (token[2]) line += shown(token[2]);
        else line += [...token[3].matchAll(/<([0-9A-Fa-f]+)>/g)].map((part) => shown(part[1])).join('');
      }
      if (line) lines.push(line);
    }
  }
  return lines.join('\n');
}

test('a four-part AI explanation prints as a lead, a term list, and two callouts', () => {
  const guide = guideFixture();
  guide.sections = [{
    ...guide.sections[0],
    explanation: [
      'In plain words: Photosynthesis turns light energy into stored sugar.',
      'Key terms: chloroplast — where photosynthesis happens; chlorophyll: the green pigment that captures light; thylakoid',
      'Example: A solar panel stores no energy itself, just as chlorophyll captures light for the plant to store.',
      'Remember: Light reactions make ATP and NADPH; the Calvin cycle fixes carbon dioxide.',
    ].join('\n'),
    explanationAi: { model: 'local-test-model' },
  }];
  const html = studyHtml(guide);
  const body = html.slice(html.indexOf('<main>'), html.indexOf('</main>'));
  assert.match(body, /<p class="lead">Photosynthesis turns light energy into stored sugar\.<\/p>/);
  assert.match(body, /<p class="label">Key terms<\/p>/);
  assert.equal((body.match(/<li>/g) || []).length, 3);
  assert.match(body, /<li><strong>chloroplast<\/strong><span>where photosynthesis happens<\/span><\/li>/);
  assert.match(body, /<li><strong>chlorophyll<\/strong><span>the green pigment that captures light<\/span><\/li>/);
  assert.match(body, /<li><span>thylakoid<\/span><\/li>/);
  assert.match(body, /<aside class="callout example"><p class="label">Example<\/p>/);
  assert.match(body, /<aside class="callout remember"><p class="label">Remember<\/p>/);
  assert.ok(!body.includes('In plain words:'), 'the plain field label becomes the lead paragraph, not printed text');
  assert.ok(!body.includes('Key terms:'), 'the term list label is shown once, not duplicated');
  assert.doesNotMatch(body, /Cell structure|Additional context|MY_EXPLANATION|SECOND_EXPLANATION|SLIDE_WARNING|PRESENTER_ONLY/);
});

test('edited explanations using Markdown print with readable headings, lists, and emphasis', () => {
  const guide = guideFixture();
  guide.sections = [{
    ...guide.sections[0],
    explanation: '## Osmosis\nWater moves through a **semi-permeable** membrane.\n\n- From high water potential\n- To low water potential\n\n> Isotonic means equal concentration.\n\n<script>alert(1)</script>',
    explanationAi: { model: 'local-test-model' },
  }];
  const html = studyHtml(guide);
  const body = html.slice(html.indexOf('<main>'), html.indexOf('</main>'));
  assert.match(body, /<h2>Osmosis<\/h2>/);
  assert.match(body, /<strong>semi-permeable<\/strong>/);
  assert.equal((body.match(/<li>/g) || []).length, 2);
  assert.match(body, /<blockquote>Isotonic means equal concentration\.<\/blockquote>/);
  assert.doesNotMatch(body, /<script>/);
  assert.ok(body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.doesNotMatch(body, /Cell structure|MY_EXPLANATION|SLIDE_WARNING|local-test-model/);
});

test('native Edge prints overlapping, isolated exports as real multipage A4 text PDFs', { timeout: 100_000 }, async (t) => {
  const edge = await installedEdge();
  if (!edge) {
    t.skip('Installed Windows Edge is unavailable; no browser is downloaded.');
    return;
  }
  restoreBuiltinsAfter(t);
  const launches = [];
  t.mock.method(childProcess, 'spawn', (executable, args, options) => {
    launches.push({ executable, args, options });
    return actualSpawn(executable, args, options);
  });
  syncBuiltinESMExports();
  const guide = guideFixture();
  guide.title = 'Study PDF Native Text Check';
  guide.sourceName = 'C:\\Original slides\\lecture & revision.pptx';
  guide.sections[0].title = 'Cell structure — Café, Ελληνικά, 中文';
  guide.sections[0].explanation = `PDF_EXPLANATION_MARKER Café Ελληνικά 中文\n${Array.from({ length: 70 }, (_, index) =>
    `${index + 1}. The cell membrane controls movement into and out of the cell, and the nucleus holds the instructions the cell reads when it makes proteins.\nRetain this full second line and check the original diagram for context.`).join('\n')}
UNBROKEN_SOURCE: ${'UnbrokenSource'.repeat(120)}`;
  guide.sections[0].warnings = ['PDF_SLIDE_WARNING: diagram text may be incomplete.'];
  guide.sections[0].points = ['The membrane surrounds the cell.', ...Array.from({ length: 180 }, (_, index) =>
    `PDF_BULLET_${index + 1}: The cell membrane controls movement into and out of the cell.\nRetain this full second line and check the original diagram for context.`)];
  guide.sections[0].speakerNotes = `PRESENTER_ONLY: ${'Presenter detail about the diagram. '.repeat(300)}`;
  guide.sections[1].explanation = 'FINAL_PDF_EXPLANATION: the final slide remains in the study PDF.';
  guide.sections[1].points = ['FINAL_SOURCE_POINT: the final slide remains in the study guide.'];
  const large = structuredClone(guide);
  large.settings.fontSize = 'large';
  const settled = await Promise.allSettled([renderStudyPdf(guide), renderStudyPdf(large)]);
  assert.equal(launches.length, 2);
  const profiles = new Set();
  for (const { executable, args, options } of launches) {
    assert.match(executable, edgePathPattern);
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
    assert.ok(args.includes('--headless=new'));
    assert.ok(args.includes('--disable-background-networking'));
    assert.ok(args.includes('--host-resolver-rules=MAP * ~NOTFOUND'));
    assert.ok(args.includes('--no-pdf-header-footer'));
    assert.ok(!args.some((arg) => /no-sandbox|remote-debugging|disable-web-security/.test(arg)));
    assert.ok(!args.includes(guide.sourceName));
    const profile = args.find((arg) => arg.startsWith('--user-data-dir='));
    assert.equal(profile, `--user-data-dir=${join(options.cwd, 'profile')}`);
    profiles.add(profile);
    assert.equal(fileURLToPath(args.at(-1)), join(options.cwd, 'study.html'));
    assert.equal(args.find((arg) => arg.startsWith('--print-to-pdf=')), `--print-to-pdf=${join(options.cwd, 'study.pdf')}`);
    await assert.rejects(actualStat(options.cwd), { code: 'ENOENT' }, 'each owned temporary directory is removed');
  }
  assert.equal(profiles.size, 2, 'overlapping requests must never share a browser profile');
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason;
  }
  const comfortable = inspectPdf(settled[0].value);
  const largeInfo = inspectPdf(settled[1].value);
  assert.ok(largeInfo.pages > comfortable.pages, 'larger text must reflow rather than shrink or clip');
  const { text } = comfortable;
  assert.match(text, /PDF_EXPLANATION_MARKER/, 'the AI explanation is printed');
  assert.match(text, /FINAL_PDF_EXPLANATION/, 'the last AI explanation is printed');
  assert.match(text, /Café/);
  assert.match(text, /Ελληνικά/);
  assert.match(text, /中文/);
  assert.match(text, /UNBROKEN_SOURCE/);
  assert.doesNotMatch(text, /PDF_SLIDE_WARNING|PDF_BULLET_|FINAL_SOURCE_POINT|PRESENTER_ONLY|Presenter detail/);
  assert.doesNotMatch(text, /Cell structure|Hidden slide|Study PDF Native Text Check|Original slides|AI-assisted|Local model|Study guide/i);
  assert.doesNotMatch(text, /The membrane surrounds the cell\./, 'slide bullets are not printed');
  t.diagnostic(`Native Edge: comfortable ${comfortable.pages} pages / ${comfortable.bytes} bytes; large ${largeInfo.pages} pages / ${largeInfo.bytes} bytes.`);
});
