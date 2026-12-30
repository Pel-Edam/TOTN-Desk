import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { posix } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createPptx } from './pptx.mjs';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const COLORS = {
  scholar: ['F1EEFA', '29243B', '7760CF'],
  paper: ['F8F4EA', '37372F', '8B6840'],
  midnight: ['202A3B', 'F4F5F9', 'C8BAFA'],
};

function example(theme = 'scholar') {
  return {
    title: 'Local research notes', theme,
    slides: [
      { id: 'cover', kind: 'title', title: 'A useful question', bullets: [], notes: 'Introduce the question.' },
      { id: 'findings', kind: 'content', title: 'Observations', bullets: ['First observation', 'A second observation', 'Next step'], notes: 'Evidence for the first point.\n\nA reminder for the presenter.' },
    ],
  };
}

// Deliberately independent of the exporter's lookup-table implementation.
function referenceCrc32(data) {
  let value = 0xFFFFFFFF;
  for (const byte of data) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xEDB88320 : 0);
  }
  return (value ^ 0xFFFFFFFF) >>> 0;
}

function unzip(buffer) {
  assert.ok(Buffer.isBuffer(buffer));
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054B50, 'end-of-central-directory signature');
  assert.equal(buffer.readUInt16LE(end + 4), 0, 'single-disk archive');
  assert.equal(buffer.readUInt16LE(end + 6), 0);
  assert.equal(buffer.readUInt16LE(end + 20), 0, 'no trailing archive comment');
  const count = buffer.readUInt16LE(end + 10);
  assert.equal(buffer.readUInt16LE(end + 8), count);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralStart = buffer.readUInt32LE(end + 16);
  assert.equal(centralStart + centralSize, end);
  let position = centralStart;
  let localEnd = 0;
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buffer.readUInt32LE(position), 0x02014B50);
    assert.equal(buffer.readUInt16LE(position + 6), 20);
    const flags = buffer.readUInt16LE(position + 8);
    const method = buffer.readUInt16LE(position + 10);
    assert.equal(flags, 0x0800, 'UTF-8 filenames, not encrypted, no data descriptor');
    assert.equal(method, 8, 'raw DEFLATE');
    const crc = buffer.readUInt32LE(position + 16);
    const compressedSize = buffer.readUInt32LE(position + 20);
    const size = buffer.readUInt32LE(position + 24);
    const nameLength = buffer.readUInt16LE(position + 28);
    const extraLength = buffer.readUInt16LE(position + 30);
    const commentLength = buffer.readUInt16LE(position + 32);
    const local = buffer.readUInt32LE(position + 42);
    const name = buffer.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    assert.ok(name && !entries.has(name), `unique part: ${name}`);
    assert.ok(!name.startsWith('/') && !name.includes('\\') && !name.split('/').includes('..'));
    assert.equal(extraLength, 0);
    assert.equal(commentLength, 0);
    assert.equal(buffer.readUInt16LE(position + 34), 0);
    assert.equal(local, localEnd, 'local entries are contiguous');
    assert.equal(buffer.readUInt32LE(local), 0x04034B50);
    assert.equal(buffer.readUInt16LE(local + 4), 20);
    assert.equal(buffer.readUInt16LE(local + 6), flags);
    assert.equal(buffer.readUInt16LE(local + 8), method);
    assert.equal(buffer.readUInt16LE(local + 10), buffer.readUInt16LE(position + 12));
    assert.equal(buffer.readUInt16LE(local + 12), buffer.readUInt16LE(position + 14));
    assert.equal(buffer.readUInt32LE(local + 14), crc);
    assert.equal(buffer.readUInt32LE(local + 18), compressedSize);
    assert.equal(buffer.readUInt32LE(local + 22), size);
    assert.equal(buffer.readUInt16LE(local + 26), nameLength);
    assert.equal(buffer.readUInt16LE(local + 28), 0);
    assert.equal(buffer.subarray(local + 30, local + 30 + nameLength).toString('utf8'), name);
    const dataStart = local + 30 + nameLength;
    localEnd = dataStart + compressedSize;
    assert.ok(localEnd <= centralStart);
    const data = inflateRawSync(buffer.subarray(dataStart, localEnd));
    assert.equal(data.length, size, `uncompressed size: ${name}`);
    assert.equal(referenceCrc32(data), crc, `CRC32: ${name}`);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    entries.set(name, text);
    position += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(position, end);
  assert.equal(localEnd, centralStart);
  return entries;
}

function decodeEntities(text) {
  assert.doesNotMatch(text, /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\dA-Fa-f]+);)/u);
  return text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\dA-Fa-f]+);/gu, (entity) => {
    const named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
    if (named[entity] !== undefined) return named[entity];
    return String.fromCodePoint(Number.parseInt(entity.slice(entity[2] === 'x' ? 3 : 2, -1), entity[2] === 'x' ? 16 : 10));
  });
}

// A test-only parser for the emitted XML subset, not a general XML/XSD validator.
// Checks tag balance, entities, duplicate attributes, namespace bindings and controls.
function parseXml(xml) {
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8" standalone="yes"\?>/u);
  assert.doesNotMatch(xml, /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u);
  const source = xml.replace(/^<\?xml[^?]+\?>/u, '');
  const stack = [];
  let root;
  for (const token of source.match(/<[^>]*>|[^<]+/gu) ?? []) {
    if (!token.startsWith('<')) {
      if (!stack.length) assert.equal(token.trim(), '');
      else stack.at(-1).text += decodeEntities(token);
      continue;
    }
    if (token.startsWith('</')) {
      assert.equal(stack.pop()?.name, token.slice(2, -1), 'matching close tag');
      continue;
    }
    const match = /^<([A-Za-z_][\w:.-]*)([\s\S]*?)(\/?)>$/u.exec(token);
    assert.ok(match, `supported XML token: ${token}`);
    const [, name, rest, selfClosing] = match;
    const attrs = Object.create(null);
    let remaining = rest;
    while (remaining.trim()) {
      const attribute = /^\s+([A-Za-z_][\w:.-]*)="([^"<]*)"/u.exec(remaining);
      assert.ok(attribute, `well-formed attributes: ${remaining}`);
      assert.ok(!Object.hasOwn(attrs, attribute[1]), 'unique attributes');
      attrs[attribute[1]] = decodeEntities(attribute[2]);
      remaining = remaining.slice(attribute[0].length);
    }
    const namespaces = { xml: 'http://www.w3.org/XML/1998/namespace', ...stack.at(-1)?.namespaces };
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'xmlns') namespaces[''] = value;
      else if (key.startsWith('xmlns:')) namespaces[key.slice(6)] = value;
    }
    for (const key of [name, ...Object.keys(attrs)]) {
      if (key.includes(':') && !key.startsWith('xmlns:')) {
        assert.ok(namespaces[key.split(':')[0]], `declared prefix: ${key}`);
      }
    }
    const parts = name.split(':');
    const node = { name, local: parts.at(-1), ns: namespaces[parts.length === 2 ? parts[0] : ''], attrs, namespaces, text: '', children: [] };
    if (stack.length) stack.at(-1).children.push(node);
    else { assert.equal(root, undefined, 'exactly one root'); root = node; }
    if (!selfClosing) stack.push(node);
  }
  assert.equal(stack.length, 0);
  assert.ok(root);
  return root;
}

function nodes(root, local, ns) {
  return [root, ...root.children.flatMap((child) => nodes(child))].filter((node) => (!local || node.local === local) && (!ns || node.ns === ns));
}

function shape(root, name) {
  const found = nodes(root, 'sp', P).find((candidate) => nodes(candidate, 'cNvPr', P)[0]?.attrs.name === name);
  assert.ok(found, `shape exists: ${name}`);
  return found;
}

function paragraphText(paragraph) {
  return paragraph.children.map((child) => child.ns === A && child.local === 'br' ? '\n' : nodes(child, 't', A).map((item) => item.text).join('')).join('');
}

function shapeText(root, name) {
  return nodes(shape(root, name), 'p', A).map(paragraphText).join('\n');
}

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeDeep(child);
  }
  return value;
}

test('createPptx returns a deterministic Buffer without mutating its input', () => {
  const deck = freezeDeep(example());
  const before = JSON.stringify(deck);
  const first = createPptx(deck);
  assert.ok(Buffer.isBuffer(first));
  assert.deepEqual(first, createPptx(deck));
  assert.equal(JSON.stringify(deck), before);
  assert.equal(first.readUInt32LE(), 0x04034B50);
});

test('ZIP local headers, central directory, raw DEFLATE, UTF-8 and CRC32 agree', () => {
  assert.equal(referenceCrc32(Buffer.from('123456789')), 0xCBF43926);
  const entries = unzip(createPptx(example()));
  assert.equal(entries.size, 13 + 4 * 2);
  for (const expected of ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml', 'ppt/presentation.xml', 'ppt/theme/theme1.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/notesMasters/notesMaster1.xml']) {
    assert.ok(entries.has(expected), expected);
  }
});

test('all XML parts have bound namespaces and a closed, internal relationship graph', () => {
  const entries = unzip(createPptx(example()));
  const roots = new Map([...entries].map(([name, text]) => [name, parseXml(text)]));
  const bySource = new Map();
  for (const [name, root] of roots) {
    for (const node of nodes(root)) {
      if (node.name.startsWith('p:')) assert.equal(node.ns, P);
      if (node.name.startsWith('a:')) assert.equal(node.ns, A);
    }
    if (!name.endsWith('.rels')) continue;
    assert.equal(root.local, 'Relationships');
    assert.equal(root.ns, PACKAGE);
    const source = name === '_rels/.rels' ? '' : name.replace('/_rels/', '/').replace(/\.rels$/u, '');
    assert.ok(!source || entries.has(source), `relationship source exists: ${source}`);
    const relations = new Map();
    for (const relation of root.children) {
      assert.equal(relation.local, 'Relationship');
      assert.equal(relation.ns, PACKAGE);
      const { Id, Type, Target, TargetMode } = relation.attrs;
      assert.match(Id, /^[A-Za-z_][\w.-]*$/u);
      assert.ok(!relations.has(Id));
      assert.equal(TargetMode, undefined, 'no external references');
      assert.ok(Type.startsWith(`${R}/`) || Type === `${PACKAGE}/metadata/core-properties`);
      assert.doesNotMatch(Target, /[\\:#?]/u);
      assert.ok(!Target.startsWith('/'));
      const resolved = posix.normalize(posix.join(posix.dirname(source), Target));
      assert.ok(!resolved.startsWith('../'));
      assert.ok(entries.has(resolved), `relationship target exists: ${resolved}`);
      relations.set(Id, { type: Type, target: resolved });
    }
    bySource.set(source, relations);
  }
  for (const [name, root] of roots) {
    for (const node of nodes(root)) {
      for (const [attribute, value] of Object.entries(node.attrs)) {
        if (attribute.startsWith('r:')) {
          assert.equal(node.namespaces.r, R);
          assert.ok(bySource.get(name)?.has(value), `bound ${attribute}=${value} in ${name}`);
        }
      }
    }
  }
  const seen = new Set();
  function visit(source) {
    if (seen.has(source)) return;
    seen.add(source);
    for (const relation of bySource.get(source)?.values() ?? []) visit(relation.target);
  }
  visit('');
  for (const name of entries.keys()) {
    if (name !== '[Content_Types].xml' && !name.endsWith('.rels')) assert.ok(seen.has(name), `reachable part: ${name}`);
  }
  const presentation = bySource.get('ppt/presentation.xml');
  assert.equal(presentation.get('rId1').type, `${R}/slideMaster`);
  assert.equal(presentation.get('rId2').type, `${R}/notesMaster`);
  for (let i = 1; i <= 2; i++) {
    assert.deepEqual(presentation.get(`rId${i + 2}`), { type: `${R}/slide`, target: `ppt/slides/slide${i}.xml` });
    const slide = bySource.get(`ppt/slides/slide${i}.xml`);
    assert.deepEqual(slide.get('rId1'), { type: `${R}/slideLayout`, target: 'ppt/slideLayouts/slideLayout1.xml' });
    assert.deepEqual(slide.get('rId2'), { type: `${R}/notesSlide`, target: `ppt/notesSlides/notesSlide${i}.xml` });
    const notes = bySource.get(`ppt/notesSlides/notesSlide${i}.xml`);
    assert.deepEqual(notes.get('rId1'), { type: `${R}/notesMaster`, target: 'ppt/notesMasters/notesMaster1.xml' });
    assert.deepEqual(notes.get('rId2'), { type: `${R}/slide`, target: `ppt/slides/slide${i}.xml` });
  }
  const types = roots.get('[Content_Types].xml');
  assert.equal(types.ns, CONTENT);
  const overrides = new Map();
  const defaults = new Map();
  for (const node of types.children) {
    if (node.local === 'Override') {
      assert.ok(node.attrs.PartName.startsWith('/'));
      assert.ok(entries.has(node.attrs.PartName.slice(1)));
      assert.ok(!overrides.has(node.attrs.PartName));
      overrides.set(node.attrs.PartName, node.attrs.ContentType);
    } else {
      assert.equal(node.local, 'Default');
      assert.ok(!defaults.has(node.attrs.Extension));
      defaults.set(node.attrs.Extension, node.attrs.ContentType);
    }
  }
  assert.equal(defaults.get('rels'), 'application/vnd.openxmlformats-package.relationships+xml');
  for (const name of entries.keys()) {
    if (name === '[Content_Types].xml' || name.endsWith('.rels')) continue;
    assert.match(overrides.get(`/${name}`) ?? '', /^application\/vnd\.openxmlformats-[\w.+-]+\+xml$/u);
  }
  assert.equal(overrides.get('/ppt/presentation.xml'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml');
});

test('presentation, master, blank layout and notes master satisfy structural obligations', () => {
  const entries = unzip(createPptx(example()));
  const presentation = parseXml(entries.get('ppt/presentation.xml'));
  assert.equal(presentation.ns, P);
  assert.deepEqual(presentation.children.map((node) => node.local), ['sldMasterIdLst', 'notesMasterIdLst', 'sldIdLst', 'sldSz', 'notesSz', 'defaultTextStyle']);
  const size = nodes(presentation, 'sldSz', P)[0].attrs;
  assert.equal(Number(size.cx) / Number(size.cy), 16 / 9);
  assert.equal(size.type, 'screen16x9');
  const ids = nodes(presentation, 'sldId', P).map((node) => Number(node.attrs.id));
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every((id) => id >= 256 && id < 2147483648));
  assert.ok(Number(nodes(presentation, 'sldMasterId', P)[0].attrs.id) >= 2147483648);
  const master = parseXml(entries.get('ppt/slideMasters/slideMaster1.xml'));
  assert.deepEqual(master.children.map((node) => node.local), ['cSld', 'clrMap', 'sldLayoutIdLst', 'txStyles']);
  assert.equal(nodes(master, 'sldLayoutId', P).length, 1);
  assert.deepEqual(nodes(master, 'txStyles', P)[0].children.map((node) => node.local), ['titleStyle', 'bodyStyle', 'otherStyle']);
  const layout = parseXml(entries.get('ppt/slideLayouts/slideLayout1.xml'));
  assert.equal(layout.attrs.type, 'blank');
  assert.equal(nodes(layout, 'sp', P).length, 0);
  const notesMaster = parseXml(entries.get('ppt/notesMasters/notesMaster1.xml'));
  assert.deepEqual(notesMaster.children.map((node) => node.local), ['cSld', 'clrMap', 'notesStyle']);
  assert.deepEqual(nodes(notesMaster, 'ph', P).map((node) => node.attrs.type), ['sldImg', 'body']);
  for (const [name, text] of entries) {
    if (!/^ppt\/(?:slides|slideMasters|slideLayouts|notesSlides|notesMasters)\/[^/]+\.xml$/u.test(name)) continue;
    const root = parseXml(text);
    const tree = nodes(root, 'spTree', P)[0];
    assert.deepEqual(tree.children.slice(0, 2).map((node) => node.local), ['nvGrpSpPr', 'grpSpPr']);
    const shapeIds = nodes(root, 'cNvPr', P).map((node) => node.attrs.id);
    assert.equal(new Set(shapeIds).size, shapeIds.length, `unique shape IDs: ${name}`);
    for (const body of nodes(root, 'txBody', P)) {
      assert.deepEqual(body.children.slice(0, 2).map((node) => node.local), ['bodyPr', 'lstStyle']);
      assert.ok(body.children.slice(2).every((node) => node.local === 'p' && node.ns === A));
      assert.ok(body.children.length >= 3);
    }
  }
});

for (const [theme, [bg, fg, accent]] of Object.entries(COLORS)) {
  test(`${theme} has its exact palette, complete theme lists, editable text, bullets, footers and notes`, () => {
    const deck = example(theme);
    const entries = unzip(createPptx(deck));
    const themeRoot = parseXml(entries.get('ppt/theme/theme1.xml'));
    const scheme = nodes(themeRoot, 'clrScheme', A)[0];
    assert.deepEqual(scheme.children.map((node) => node.local), ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']);
    assert.equal(scheme.children.find((node) => node.local === 'dk1').children[0].attrs.val, fg);
    assert.equal(scheme.children.find((node) => node.local === 'lt1').children[0].attrs.val, bg);
    assert.equal(scheme.children.find((node) => node.local === 'accent1').children[0].attrs.val, accent);
    for (const list of ['fillStyleLst', 'lnStyleLst', 'effectStyleLst', 'bgFillStyleLst']) {
      assert.equal(nodes(themeRoot, list, A)[0].children.length, 3, `${list} has three required styles`);
    }
    assert.ok(nodes(themeRoot, 'latin', A).every((node) => ['Arial', 'Aptos'].includes(node.attrs.typeface)));
    for (const [i, slide] of deck.slides.entries()) {
      const root = parseXml(entries.get(`ppt/slides/slide${i + 1}.xml`));
      assert.equal(nodes(nodes(root, 'bg', P)[0], 'srgbClr', A)[0].attrs.val, bg);
      assert.equal(shapeText(root, 'Slide title'), slide.title);
      assert.equal(shapeText(root, 'Deck title footer'), deck.title);
      assert.equal(shapeText(root, 'Page number'), String(i + 1));
      assert.equal(nodes(root, 'fld', A)[0].attrs.type, 'slidenum');
      assert.match(nodes(root, 'fld', A)[0].attrs.id, /^\{[\dA-F-]{36}\}$/iu);
      const bulletNodes = nodes(root, 'buChar', A);
      assert.equal(bulletNodes.length, slide.bullets.length);
      assert.ok(bulletNodes.every((node) => node.attrs.char === '\u2022'));
      if (slide.bullets.length) {
        const body = shape(root, 'Bullet content');
        assert.deepEqual(nodes(body, 'p', A).map(paragraphText), slide.bullets);
        assert.ok(nodes(body, 'pPr', A).every((node) => Number(node.attrs.marL) > 0 && Number(node.attrs.indent) < 0));
        assert.ok(nodes(body, 'buClr', A).every((node) => node.children[0].attrs.val === accent));
      }
      assert.equal(nodes(root, 'pic', P).length, 0, 'text is not flattened to images');
      const notes = parseXml(entries.get(`ppt/notesSlides/notesSlide${i + 1}.xml`));
      assert.equal(shapeText(notes, 'Speaker notes'), slide.notes);
      assert.equal(nodes(shape(notes, 'Speaker notes'), 'ph', P)[0].attrs.type, 'body');
      assert.equal(nodes(root, 't', A).map((node) => node.text).join('|'), [slide.title, ...slide.bullets, deck.title, String(i + 1)].join('|'), 'no invented slide prose');
    }
    const core = parseXml(entries.get('docProps/core.xml'));
    assert.equal(nodes(core, 'title')[0].text, deck.title);
    const app = parseXml(entries.get('docProps/app.xml'));
    assert.equal(nodes(app, 'Slides')[0].text, '2');
    assert.equal(nodes(app, 'Notes')[0].text, '2');
    assert.deepEqual(nodes(nodes(app, 'TitlesOfParts')[0], 'lpstr').map((node) => node.text), deck.slides.map((slide) => slide.title));
  });
}

test('XML escaping preserves Unicode and whitespace, strips invalid controls, and cannot inject markup', () => {
  const safe = `A & B <research> "quote" 'café' 中文 العربية e\u0301 \u{1D11E}\tend`;
  const dirty = `${safe}\u0000\u0001\u0008\u000B\u000C\u000E\u001F\uD800\uDC00\uFFFE\uFFFF`;
  // Adjacent surrogate pairs are valid astral text, so isolate the invalid halves.
  const invalid = `${safe}\u0000\u0001\u0008\u000B\u000C\u000E\u001F\uD800x\uDC00\uFFFE\uFFFF`;
  const deck = {
    title: invalid, theme: 'scholar', slides: [{
      id: '../../ignored & <id>', kind: 'content', title: invalid,
      bullets: ['</a:t><p:sp>injection & "quotes"', `${safe}\r\nSecond line\rThird line`],
      notes: `${invalid}\r\n\r\n  preserved indent\tand tab\rLast line`,
    }],
  };
  const entries = unzip(createPptx(deck));
  for (const xml of entries.values()) parseXml(xml);
  const slide = parseXml(entries.get('ppt/slides/slide1.xml'));
  assert.equal(shapeText(slide, 'Slide title'), `${safe}x`);
  assert.equal(shapeText(slide, 'Deck title footer'), `${safe}x`);
  assert.deepEqual(nodes(shape(slide, 'Bullet content'), 'p', A).map(paragraphText), [deck.slides[0].bullets[0], `${safe}\nSecond line\nThird line`]);
  assert.match(entries.get('ppt/slides/slide1.xml'), /&amp; B &lt;research&gt; &quot;quote&quot; &apos;café&apos;/u);
  assert.equal(nodes(slide, 'sp', P).length, 6, 'injected shape tags are only text');
  const notes = parseXml(entries.get('ppt/notesSlides/notesSlide1.xml'));
  assert.equal(shapeText(notes, 'Speaker notes'), `${safe}x\n\n  preserved indent\tand tab\nLast line`);
  const core = parseXml(entries.get('docProps/core.xml'));
  assert.equal(nodes(core, 'title')[0].text, `${safe}x`);
  deck.slides[0].title = dirty;
  const validPair = parseXml(unzip(createPptx(deck)).get('ppt/slides/slide1.xml'));
  assert.equal(shapeText(validPair, 'Slide title'), `${safe}\u{10000}`);
});

test('empty strings, blank bullets, title-slide bullets and empty notes remain editable', () => {
  const deck = { title: '', theme: 'paper', slides: [
    { id: '', kind: 'title', title: '', bullets: [''], notes: '' },
    { id: '', kind: 'content', title: '', bullets: [], notes: '' },
  ] };
  const entries = unzip(createPptx(deck));
  for (let i = 1; i <= 2; i++) {
    const slide = parseXml(entries.get(`ppt/slides/slide${i}.xml`));
    assert.equal(shapeText(slide, 'Slide title'), '');
    assert.equal(shapeText(slide, 'Deck title footer'), '');
    assert.equal(nodes(slide, 'buChar', A).length, i === 1 ? 1 : 0);
    const notes = parseXml(entries.get(`ppt/notesSlides/notesSlide${i}.xml`));
    assert.equal(shapeText(notes, 'Speaker notes'), '');
    assert.equal(nodes(shape(notes, 'Speaker notes'), 'p', A).length, 1);
  }
});

test('seven maximum-length bullets stay in bounded, wide-margin text boxes without truncation', () => {
  const deck = { title: 'Dense notes', theme: 'midnight', slides: [
    { id: 'dense-latin', kind: 'content', title: 'Long observations', bullets: Array.from({ length: 7 }, () => 'Research observations and supporting evidence. '.repeat(7).slice(0, 260)), notes: 'All text stays editable.' },
    { id: 'dense-cjk', kind: 'title', title: '中文研究', bullets: Array.from({ length: 7 }, () => '研究'.repeat(130)), notes: '' },
  ] };
  const entries = unzip(createPptx(deck));
  for (const [i, data] of deck.slides.entries()) {
    const root = parseXml(entries.get(`ppt/slides/slide${i + 1}.xml`));
    const bulletShape = shape(root, 'Bullet content');
    assert.deepEqual(nodes(bulletShape, 'p', A).map(paragraphText), data.bullets);
    for (const textShape of nodes(root, 'sp', P)) {
      const transform = nodes(textShape, 'xfrm', A)[0];
      const off = nodes(transform, 'off', A)[0].attrs;
      const ext = nodes(transform, 'ext', A)[0].attrs;
      assert.ok(Number(off.x) >= 0.9 * 914400);
      assert.ok(Number(off.y) >= 0);
      assert.ok(Number(off.x) + Number(ext.cx) <= 12192000 - 0.9 * 914400);
      assert.ok(Number(off.y) + Number(ext.cy) <= 6858000);
    }
    const transform = nodes(bulletShape, 'xfrm', A)[0];
    assert.ok(Number(nodes(transform, 'off', A)[0].attrs.y) + Number(nodes(transform, 'ext', A)[0].attrs.cy) < 6.73 * 914400);
    assert.equal(nodes(bulletShape, 'normAutofit', A).length, 1);
    const sizes = nodes(bulletShape, 'rPr', A).map((node) => Number(node.attrs.sz));
    assert.ok(sizes.every((size) => size >= 900 && size < 2500), 'dense text receives smaller editable fonts');
    if (i === 1) {
      // A separate conservative bound for the full-width CJK stress case.
      const fontSize = sizes[0] / 100;
      const availablePoints = (Number(nodes(transform, 'ext', A)[0].attrs.cx) / 914400 - 0.27) * 72;
      const charactersPerLine = Math.floor(availablePoints / (fontSize * 1.05));
      const lines = Math.ceil(260 / charactersPerLine) * 7;
      const spacing = nodes(bulletShape, 'spcAft', A).reduce((total, node) => total + Number(node.children[0].attrs.val) / 100, 0);
      const heightPoints = Number(nodes(transform, 'ext', A)[0].attrs.cy) / 914400 * 72;
      assert.ok(lines * fontSize * 1.12 + spacing <= heightPoints, 'dense CJK text has a sufficient estimated line budget');
    }
  }
});

test('slide order, opaque IDs and speaker-note pairing are preserved across multiple slides', () => {
  const deck = example();
  deck.slides = Array.from({ length: 12 }, (_, i) => ({ id: `../arbitrary-${12 - i}`, kind: i % 2 ? 'content' : 'title', title: `Slide ${i + 1}`, bullets: [`Point ${i + 1}`], notes: `Note ${i + 1}` }));
  const entries = unzip(createPptx(deck));
  assert.equal(entries.size, 13 + 4 * 12);
  for (let i = 1; i <= 12; i++) {
    const slide = parseXml(entries.get(`ppt/slides/slide${i}.xml`));
    assert.equal(shapeText(slide, 'Slide title'), `Slide ${i}`);
    assert.equal(shapeText(slide, 'Page number'), String(i));
    assert.equal(shapeText(parseXml(entries.get(`ppt/notesSlides/notesSlide${i}.xml`)), 'Speaker notes'), `Note ${i}`);
  }
});

test('invalid contracts fail explicitly instead of silently dropping content', () => {
  for (const value of [undefined, null, [], 'deck', {}]) assert.throws(() => createPptx(value), TypeError);
  for (const theme of ['unknown', 'toString', '__proto__', undefined, null, { toString: () => 'scholar' }]) {
    assert.throws(() => createPptx({ ...example(), theme }), TypeError);
  }
  assert.throws(() => createPptx({ ...example(), title: null }), TypeError);
  assert.throws(() => createPptx({ ...example(), slides: [] }), TypeError);
  assert.throws(() => createPptx({ ...example(), slides: {} }), TypeError);
  for (const patch of [{ id: null }, { kind: 'other' }, { title: 1 }, { notes: undefined }, { bullets: null }, { bullets: [1] }]) {
    const deck = example();
    Object.assign(deck.slides[0], patch);
    assert.throws(() => createPptx(deck), TypeError);
  }
  const tooMany = example();
  tooMany.slides[0].bullets = Array(8).fill('point');
  assert.throws(() => createPptx(tooMany), /at most 7 bullets/u);
  const tooLong = example();
  tooLong.slides[0].bullets = ['x'.repeat(261)];
  assert.throws(() => createPptx(tooLong), /260 Unicode code points/u);
  tooLong.slides[0].bullets = ['\u{1D11E}'.repeat(260)];
  assert.doesNotThrow(() => createPptx(tooLong), 'character limit counts Unicode code points, not UTF-16 units');
  const huge = { ...example(), slides: Array(17000) };
  assert.throws(() => createPptx(huge), /ZIP32/u);
});
