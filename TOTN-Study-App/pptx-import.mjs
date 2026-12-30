const LIMIT = Object.freeze({ input: 25 * 1024 * 1024, entries: 6000, part: 2 * 1024 * 1024, xml: 24 * 1024 * 1024, slides: 100, section: 12000, text: 350000 });
const NS = Object.freeze({
  p: ['http://schemas.openxmlformats.org/presentationml/2006/main', 'http://purl.oclc.org/ooxml/presentationml/main'],
  a: ['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'],
  r: ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships'],
  pkg: ['http://schemas.openxmlformats.org/package/2006/relationships', 'http://purl.oclc.org/ooxml/package/relationships'],
  content: ['http://schemas.openxmlformats.org/package/2006/content-types', 'http://purl.oclc.org/ooxml/package/content-types'],
  core: ['http://schemas.openxmlformats.org/package/2006/metadata/core-properties', 'http://purl.oclc.org/ooxml/package/metadata/core-properties'],
  dc: ['http://purl.org/dc/elements/1.1/'],
  mc: ['http://schemas.openxmlformats.org/markup-compatibility/2006'],
  math: ['http://schemas.openxmlformats.org/officeDocument/2006/math', 'http://purl.oclc.org/ooxml/officeDocument/math'],
  chart: ['http://schemas.openxmlformats.org/drawingml/2006/chart', 'http://purl.oclc.org/ooxml/drawingml/chart', 'http://schemas.microsoft.com/office/drawing/2014/chartex'],
  diagram: ['http://schemas.openxmlformats.org/drawingml/2006/diagram', 'http://purl.oclc.org/ooxml/drawingml/diagram'],
});
const PRESENTATION_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml';
const PART_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.';
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xEDB88320 : 0);
  return value >>> 0;
});

function fail(message) { throw new Error(message); }
function updateCrc(crc, bytes) {
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255];
  return crc;
}

function unescapePath(path) {
  if (/%(?:2f|5c)/iu.test(path)) fail('Unsafe ZIP/package path: encoded path separator.');
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { fail('Invalid encoding in a ZIP/package path.'); }
  if (/[\\\u0000-\u001f\u007f:#?%]/u.test(decoded)) fail('Unsafe ZIP/package path.');
  return decoded;
}

function archivePath(path) {
  if (typeof path !== 'string' || !path) fail('Invalid empty ZIP part name.');
  const name = unescapePath(path);
  const pieces = name.endsWith('/') ? name.slice(0, -1).split('/') : name.split('/');
  if (pieces.some((piece) => !piece || piece === '.' || piece === '..')) fail('Unsafe ZIP path: absolute paths and path traversal are not allowed.');
  return name;
}

function relationshipPath(source, target) {
  if (!target || target.startsWith('//')) fail('Unsafe or empty internal relationship target.');
  const path = unescapePath(target);
  const parts = path.startsWith('/') ? [] : source.split('/').slice(0, -1);
  for (const piece of path.replace(/^\//u, '').split('/')) {
    if (!piece) fail('Unsafe internal relationship path.');
    if (piece === '.') continue;
    if (piece === '..') {
      if (!parts.length) fail('Relationship path traversal outside the presentation package is not allowed.');
      parts.pop();
    } else parts.push(piece);
  }
  return archivePath(parts.join('/'));
}

function decodeXml(bytes, name) {
  let encoding = 'utf-8';
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0)) encoding = 'utf-16le';
  if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c)) encoding = 'utf-16be';
  let xml;
  try { xml = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { fail(`Invalid XML text encoding in ${name}.`); }
  const declared = /^<\?xml\s[^?]*\bencoding\s*=\s*['"]([^'"]+)['"]/iu.exec(xml)?.[1].toLowerCase();
  if (declared && declared !== encoding && !(declared === 'utf-16' && encoding.startsWith('utf-16'))) {
    fail(`Unsupported or mismatched XML encoding in ${name}; UTF-8 or UTF-16 is required.`);
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) fail(`Unsafe XML in ${name}: DTD and entity declarations are not allowed.`);
  if (xml.includes('\u0000')) fail(`Invalid XML containing null characters in ${name}.`);
  return xml;
}

export function readZipXml(arrayBuffer) {
  let byteLength;
  try { byteLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(arrayBuffer); }
  catch { throw new TypeError('PPTX input must be an ArrayBuffer.'); }
  if (byteLength > LIMIT.input) fail('The PowerPoint file exceeds the 25 MB input limit.');
  let bytes;
  try { bytes = new Uint8Array(arrayBuffer).slice(); } catch { fail('The PowerPoint ArrayBuffer is detached or unreadable.'); }
  if (bytes.length >= 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((byte, index) => bytes[index] === byte)) {
    fail('Encrypted PowerPoint or legacy .ppt files cannot be imported. Save an unencrypted .pptx file in PowerPoint first.');
  }
  const view = new DataView(bytes.buffer);
  if (bytes.length < 22 || ![0x04034b50, 0x06054b50].includes(view.getUint32(0, true))) {
    fail('This is not a ZIP-based .pptx file. Save an unencrypted PowerPoint .pptx file first.');
  }
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      end = offset;
      break;
    }
  }
  if (end < 0) fail('Invalid ZIP: the central directory is missing or truncated.');
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralStart = view.getUint32(end + 16, true);
  if (count === 0xffff || view.getUint16(end + 8, true) === 0xffff || centralSize === 0xffffffff || centralStart === 0xffffffff || (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50)) {
    fail('ZIP64 presentations are not supported.');
  }
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count) fail('Multi-disk ZIP presentations are not supported.');
  if (count > LIMIT.entries) fail('The presentation exceeds the 6000 ZIP entry limit.');
  if (centralStart + centralSize !== end) fail('Invalid ZIP central-directory bounds.');
  const entries = new Map();
  const ranges = [];
  const range = (offset, length, bound, label) => {
    if (offset < 0 || length < 0 || offset + length > bound) fail(`Invalid ZIP: ${label} is truncated or out of bounds.`);
  };
  const extras = (start, length) => {
    const stop = start + length;
    for (let offset = start; offset < stop;) {
      range(offset, 4, stop, 'extra field');
      const id = view.getUint16(offset, true);
      const size = view.getUint16(offset + 2, true);
      range(offset + 4, size, stop, 'extra field');
      if (id === 1) fail('ZIP64 presentations are not supported.');
      if (id === 0x9901 || id === 0x0017) fail('Encrypted ZIP presentations are not supported. Save an unencrypted .pptx file first.');
      offset += 4 + size;
    }
  };
  let cursor = centralStart;
  for (let i = 0; i < count; i++) {
    range(cursor, 46, end, 'central-directory entry');
    if (view.getUint32(cursor, true) !== 0x02014b50) fail('Invalid ZIP central-directory entry signature.');
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const local = view.getUint32(cursor + 42, true);
    if ((flags & 0x2041) !== 0) fail('Encrypted ZIP presentations are not supported. Save an unencrypted .pptx file first.');
    if (size === 0xffffffff || compressedSize === 0xffffffff || local === 0xffffffff || view.getUint16(cursor + 6, true) >= 45) fail('ZIP64 or newer ZIP features are not supported.');
    if (flags & ~0x080e) fail('Unsupported ZIP entry flags.');
    if (method !== 0 && method !== 8) fail('Unsupported ZIP compression; only stored and deflate entries are allowed.');
    if (view.getUint16(cursor + 34, true)) fail('Multi-disk ZIP presentations are not supported.');
    if (((view.getUint32(cursor + 38, true) >>> 16) & 0xf000) === 0xa000) fail('ZIP symbolic links are not allowed.');
    range(cursor + 46, nameLength + extraLength + commentLength, end, 'central-directory name/extra/comment');
    const rawName = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    if (!(flags & 0x0800) && rawName.some((byte) => byte >= 128)) fail('Unsupported legacy ZIP filename encoding; UTF-8 part names are required.');
    let decodedName;
    try { decodedName = new TextDecoder('utf-8', { fatal: true }).decode(rawName); }
    catch { fail('Invalid UTF-8 ZIP part name.'); }
    const name = archivePath(decodedName);
    if (entries.has(name)) fail(`Duplicate ZIP part name: ${name}.`);
    extras(cursor + 46 + nameLength, extraLength);
    range(local, 30, centralStart, 'local header');
    if (view.getUint32(local, true) !== 0x04034b50) fail('Invalid ZIP local-header signature.');
    if (view.getUint16(local + 4, true) >= 45) fail('ZIP64 or newer ZIP features are not supported.');
    if (view.getUint16(local + 6, true) !== flags || view.getUint16(local + 8, true) !== method) fail('ZIP local and central headers disagree about flags or compression.');
    const localNameLength = view.getUint16(local + 26, true);
    const localExtraLength = view.getUint16(local + 28, true);
    range(local + 30, localNameLength + localExtraLength, centralStart, 'local name/extra');
    if (localNameLength !== nameLength || rawName.some((byte, index) => byte !== bytes[local + 30 + index])) fail('ZIP local and central part names do not match.');
    extras(local + 30 + localNameLength, localExtraLength);
    for (const [offset, expected] of [[14, crc], [18, compressedSize], [22, size]]) {
      const actual = view.getUint32(local + offset, true);
      if ((offset !== 14 && actual === 0xffffffff) || (actual !== expected && (!(flags & 8) || actual !== 0))) fail('ZIP local and central CRC/size fields do not match.');
    }
    if (method === 0 && compressedSize !== size) fail('Invalid stored ZIP entry: compressed and uncompressed sizes differ.');
    const start = local + 30 + localNameLength + localExtraLength;
    range(start, compressedSize, centralStart, 'compressed data');
    let stop = start + compressedSize;
    if (flags & 8) {
      const matches = (offset) => offset + 12 <= centralStart && view.getUint32(offset, true) === crc && view.getUint32(offset + 4, true) === compressedSize && view.getUint32(offset + 8, true) === size;
      if (stop + 16 <= centralStart && view.getUint32(stop, true) === 0x08074b50 && matches(stop + 4)) stop += 16;
      else if (matches(stop)) stop += 12;
      else fail('Invalid ZIP data descriptor: CRC or sizes do not match.');
    }
    entries.set(name, { name, start, compressedSize, size, crc, method });
    ranges.push([local, stop]);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end) fail('Invalid ZIP central-directory size or entry count.');
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) fail('Overlapping ZIP entries are not allowed.');
  }
  let extracted = 0;
  const cache = new Map();
  async function extract(entry) {
    if (entry.size > LIMIT.part) fail(`XML part ${entry.name} exceeds the 2 MB limit.`);
    if (extracted + entry.size > LIMIT.xml) fail('The presentation exceeds the 24 MB total extracted XML limit.');
    extracted += entry.size;
    const output = new Uint8Array(entry.size);
    let written = 0;
    let crc = 0xffffffff;
    const consume = (chunk) => {
      if (written + chunk.byteLength > LIMIT.part) fail(`Decompressed XML part ${entry.name} exceeds the 2 MB limit.`);
      if (written + chunk.byteLength > entry.size) fail(`Decompressed XML part ${entry.name} exceeds its declared size (possible ZIP bomb).`);
      output.set(chunk, written);
      written += chunk.byteLength;
      crc = updateCrc(crc, chunk);
    };
    if (entry.method === 0) consume(bytes.subarray(entry.start, entry.start + entry.compressedSize));
    else {
      let decompressor;
      try { decompressor = new DecompressionStream('deflate-raw'); }
      catch { fail('This browser needs DecompressionStream("deflate-raw") support. Open the app in an updated installed Microsoft Edge.'); }
      let offset = entry.start;
      const stop = offset + entry.compressedSize;
      const source = new ReadableStream({
        pull(controller) {
          if (offset === stop) { controller.close(); return; }
          // Bound native inflater buffering before the next output-size check.
          const next = Math.min(stop, offset + 1024);
          controller.enqueue(bytes.subarray(offset, next));
          offset = next;
        },
      }, { highWaterMark: 0 });
      const reader = source.pipeThrough(decompressor).getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          consume(value);
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        fail(`Unable to decompress ${entry.name}: ${error.message || 'invalid deflate data'}`);
      } finally { reader.releaseLock(); }
    }
    if (written !== entry.size) fail(`ZIP size mismatch in ${entry.name}.`);
    if (((crc ^ 0xffffffff) >>> 0) !== entry.crc) fail(`ZIP CRC32 mismatch in ${entry.name}; the file is damaged.`);
    return decodeXml(output, entry.name);
  }
  const IMAGE_LIMIT = 4 * 1024 * 1024;
  let imageBytesExtracted = 0;
  const IMAGE_TOTAL_LIMIT = 20 * 1024 * 1024;
  async function extractImageBytes(entry) {
    if (entry.size > IMAGE_LIMIT) fail(`Image part ${entry.name} exceeds the 4 MB image limit.`);
    if (imageBytesExtracted + entry.size > IMAGE_TOTAL_LIMIT) fail('The presentation exceeds the 20 MB total image limit.');
    const output = new Uint8Array(entry.size);
    let written = 0;
    let crc = 0xffffffff;
    const consume = (chunk) => {
      if (written + chunk.byteLength > entry.size) fail(`Image part ${entry.name} exceeds its declared size.`);
      output.set(chunk, written);
      written += chunk.byteLength;
      crc = updateCrc(crc, chunk);
    };
    if (entry.method === 0) consume(bytes.subarray(entry.start, entry.start + entry.compressedSize));
    else {
      let decompressor;
      try { decompressor = new DecompressionStream('deflate-raw'); }
      catch { fail('This browser needs DecompressionStream("deflate-raw") support. Open the app in an updated installed Microsoft Edge.'); }
      let offset = entry.start;
      const stop = offset + entry.compressedSize;
      const source = new ReadableStream({
        pull(controller) {
          if (offset === stop) { controller.close(); return; }
          const next = Math.min(stop, offset + 1024);
          controller.enqueue(bytes.subarray(offset, next));
          offset = next;
        },
      }, { highWaterMark: 0 });
      const reader = source.pipeThrough(decompressor).getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          consume(value);
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        fail(`Unable to decompress image ${entry.name}: ${error.message || 'invalid deflate data'}`);
      } finally { reader.releaseLock(); }
    }
    if (written !== entry.size) fail(`ZIP size mismatch in image ${entry.name}.`);
    if (((crc ^ 0xffffffff) >>> 0) !== entry.crc) fail(`ZIP CRC32 mismatch in image ${entry.name}; the file is damaged.`);
    imageBytesExtracted += entry.size;
    return output;
  }
  return Object.freeze({
    has(name) { return entries.has(archivePath(name)); },
    async read(name) {
      const key = archivePath(name);
      if (!/\.(?:xml|rels)$/iu.test(key) || /(?:^|\/)(?:media|embeddings)\//iu.test(key)) fail('Only selected XML and relationship parts may be read; media and embedded files are never extracted.');
      const entry = entries.get(key);
      if (!entry) fail(`Missing required PowerPoint XML part: ${key}.`);
      if (!cache.has(key)) cache.set(key, extract(entry));
      return cache.get(key);
    },
    async readImage(name) {
      const key = archivePath(name);
      if (!/\.(?:png|jpe?g|gif|webp|bmp|svg)$/iu.test(key)) fail(`Unsupported or non-image media part: ${key}.`);
      const entry = entries.get(key);
      if (!entry) fail(`Missing image media part: ${key}.`);
      return extractImageBytes(entry);
    },
  });
}

function is(node, family, local) {
  return !!node && NS[family].includes(node.namespaceURI) && (!local || node.localName === local);
}
function children(node, family, local) { return Array.from(node.children).filter((child) => is(child, family, local)); }
function first(node, family, local) { return children(node, family, local)[0]; }

function alternateBranch(node) {
  const supported = [...NS.p, ...NS.a];
  return children(node, 'mc', 'Choice').find((choice) => {
    const prefixes = (choice.getAttribute('Requires') || '').trim().split(/\s+/u);
    return prefixes.every((prefix) => prefix && supported.includes(choice.lookupNamespaceURI(prefix)));
  }) || first(node, 'mc', 'Fallback');
}

function* walk(root, prune = () => false, alternatives = true) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (alternatives && is(node, 'mc', 'AlternateContent')) {
      const branch = alternateBranch(node);
      if (branch) stack.push(branch);
      continue;
    }
    yield node;
    if (prune(node)) continue;
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
}

function parseXml(xml, name) {
  if (typeof DOMParser !== 'function') fail('PowerPoint XML parsing requires DOMParser in the browser. Open the app in Microsoft Edge.');
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) fail(`Unsafe XML declarations in ${name}.`);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (!document.documentElement || document.doctype || Array.from(document.getElementsByTagName('*')).some((node) => node.localName === 'parsererror')) fail(`Invalid XML in ${name}.`);
  return document.documentElement;
}

async function xmlPart(zip, name, family, local) {
  const root = parseXml(await zip.read(name), name);
  if (!is(root, family, local)) fail(`Invalid PowerPoint XML root in ${name}; expected ${local}.`);
  return root;
}

function relationsName(source) {
  const slash = source.lastIndexOf('/');
  return `${source.slice(0, slash + 1)}_rels/${source.slice(slash + 1)}.rels`;
}

async function relationships(zip, source, required = false) {
  const name = source ? relationsName(source) : '_rels/.rels';
  if (!required && !zip.has(name)) return new Map();
  const root = await xmlPart(zip, name, 'pkg', 'Relationships');
  const result = new Map();
  for (const node of children(root, 'pkg', 'Relationship')) {
    const id = node.getAttribute('Id');
    const type = node.getAttribute('Type');
    const target = node.getAttribute('Target');
    const mode = node.getAttribute('TargetMode') || 'Internal';
    if (!id || !type || !target || result.has(id)) fail(`Invalid or duplicate relationship in ${name}.`);
    if (mode !== 'Internal' && mode !== 'External') fail(`Invalid relationship TargetMode in ${name}.`);
    result.set(id, { type, external: mode === 'External', target: mode === 'External' ? target : relationshipPath(source, target) });
  }
  return result;
}

function relationIs(relation, type) { return !!relation && NS.r.some((uri) => relation.type === `${uri}/${type}`); }
function oneRelation(relations, type) {
  const matches = [...relations.values()].filter((relation) => relationIs(relation, type));
  if (matches.length > 1) fail(`Ambiguous PowerPoint ${type} relationships.`);
  return matches[0];
}
function internal(relation, label) {
  if (!relation) fail(`Missing ${label} relationship.`);
  if (relation.external) fail(`External ${label} relationships cannot be imported; no external content is fetched.`);
  return relation.target;
}
function relationId(node) {
  for (const uri of NS.r) if (node.hasAttributeNS(uri, 'id')) return node.getAttributeNS(uri, 'id');
  return '';
}

async function contentTypes(zip) {
  const root = await xmlPart(zip, '[Content_Types].xml', 'content', 'Types');
  const defaults = new Map();
  const overrides = new Map();
  for (const node of root.children) {
    if (!is(node, 'content', 'Override') && !is(node, 'content', 'Default')) continue;
    const type = node.getAttribute('ContentType') || '';
    if (/macroenabled|vbaproject/iu.test(type)) fail('Macro-enabled PowerPoint files (.pptm) are not supported. Save a macro-free .pptx file first.');
    const override = node.localName === 'Override';
    const part = node.getAttribute('PartName');
    if (override && !part?.startsWith('/')) fail('Invalid content-type part name.');
    const key = override ? archivePath(part.slice(1)) : (node.getAttribute('Extension') || '').toLowerCase();
    const map = override ? overrides : defaults;
    if (!key || !type || map.has(key)) fail('Invalid or duplicate PowerPoint content type.');
    map.set(key, type);
  }
  return (name, expected) => {
    const actual = overrides.get(name) || defaults.get(name.split('.').at(-1).toLowerCase());
    if (actual !== expected) fail(`Invalid PowerPoint content type for ${name}; a normal .pptx presentation is required.`);
  };
}

function paragraphText(paragraph) {
  const pieces = [];
  const skip = (node) => is(node, 'math') || (is(node, 'a') && (['pPr', 'rPr', 'endParaRPr'].includes(node.localName) || (node.localName === 'fld' && /^(?:slidenum|datetime)/iu.test(node.getAttribute('type') || ''))));
  for (const node of walk(paragraph, skip)) {
    if (skip(node)) continue;
    if (is(node, 'a', 't')) pieces.push(node.textContent);
    else if (is(node, 'a', 'br')) pieces.push('\n');
    else if (is(node, 'a', 'tab')) pieces.push('\t');
  }
  return pieces.join('');
}

function paragraphs(body) {
  const result = [];
  for (const node of walk(body, (item) => is(item, 'a', 'p'))) {
    if (is(node, 'a', 'p')) result.push(paragraphText(node));
  }
  return result;
}

function placeholder(shape) {
  const nonvisual = first(shape, 'p', 'nvSpPr');
  return nonvisual && first(first(nonvisual, 'p', 'nvPr') || nonvisual, 'p', 'ph');
}

function shapeType(shape, layout) {
  const ph = placeholder(shape);
  if (!ph) return '';
  return ph.getAttribute('type') || layout.get(ph.getAttribute('idx') || '0') || 'obj';
}

function tableRows(table) {
  return children(table, 'a', 'tr').map((row) => {
    const cells = children(row, 'a', 'tc').map((cell) => {
      const body = first(cell, 'a', 'txBody');
      return body ? paragraphs(body).join('\n') : '';
    });
    return cells.some((cell) => cell.trim()) ? cells.join(' | ') : '';
  }).filter((row) => row.trim());
}

function textBlocks(root, layout = new Map(), notes = false) {
  const blocks = [];
  const tree = first(first(root, 'p', 'cSld') || root, 'p', 'spTree');
  if (!tree) return blocks;
  for (const node of walk(tree, (item) => is(item, 'p', 'sp') || is(item, 'a', 'tbl'))) {
    if (is(node, 'p', 'sp')) {
      const type = shapeType(node, layout);
      if (['dt', 'ftr', 'hdr', 'sldNum', 'sldImg'].includes(type) || (notes && type && type !== 'body')) continue;
      const body = first(node, 'p', 'txBody');
      if (body) {
        const lines = paragraphs(body);
        if (lines.some((line) => line.trim())) blocks.push({ title: !notes && ['title', 'ctrTitle'].includes(type), lines });
      }
    } else if (is(node, 'a', 'tbl')) {
      if (!notes) blocks.push({ title: false, lines: tableRows(node) });
    }
  }
  return blocks;
}

function visualWarnings(root, relations) {
  const detected = new Set();
  for (const node of walk(root, () => false, false)) {
    if (is(node, 'p', 'pic') || is(node, 'a', 'blip') || (node.namespaceURI === 'urn:schemas-microsoft-com:vml' && node.localName === 'imagedata')) detected.add('Images');
    if (is(node, 'chart') && ['chart', 'chartSpace'].includes(node.localName)) detected.add('Charts');
    if (is(node, 'diagram') || (is(node, 'a', 'graphicData') && NS.diagram.includes(node.getAttribute('uri')))) detected.add('SmartArt');
    if (is(node, 'math') || (node.namespaceURI === 'http://schemas.microsoft.com/office/drawing/2010/main' && node.localName === 'm')) detected.add('Equations');
    if (is(node, 'p') && ['oleObj', 'control', 'contentPart'].includes(node.localName)) detected.add('Embedded objects');
    if (is(node, 'mc', 'AlternateContent') && !alternateBranch(node)) detected.add('Unsupported alternate content');
  }
  for (const relation of relations.values()) {
    for (const [type, label] of [['image', 'Images'], ['chart', 'Charts'], ['chartEx', 'Charts'], ['diagramData', 'SmartArt'], ['diagramDrawing', 'SmartArt'], ['oleObject', 'Embedded objects'], ['package', 'Embedded objects'], ['control', 'Embedded objects']]) {
      if (relationIs(relation, type)) detected.add(label);
    }
    if (relation.type === 'http://schemas.microsoft.com/office/2014/relationships/chartEx') detected.add('Charts');
  }
  const warnings = [...detected].map((label) => {
    if (label === 'Images') return 'Images detected and extracted for review; text inside them is read only when OCR is available.';
    if (label === 'Charts') return 'Charts detected; their labels and values are extracted as text.';
    if (label === 'SmartArt') return 'SmartArt detected; its text is extracted.';
    return `${label} detected; their visual content is not converted to study text.`;
  });
  if ([...relations.values()].some((relation) => relation.external)) warnings.push('External links or resources were not opened or fetched.');
  return warnings;
}

function imageContentType(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'svg') return 'image/svg+xml';
  return 'application/octet-stream';
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function extractChartText(zip, name) {
  const xml = await zip.read(name);
  const root = parseXml(xml, name);
  const texts = [];
  const title = [...root.getElementsByTagNameNS('*', 'title')].map((node) => node.textContent.trim()).filter(Boolean);
  if (title.length) texts.push(`title: ${title.join(' ')}`);
  for (const node of root.getElementsByTagNameNS('*', 'ser')) {
    const nameNode = node.getElementsByTagNameNS('*', 'tx')[0];
    const seriesName = nameNode ? nameNode.textContent.trim() : '';
    const values = [...node.getElementsByTagNameNS('*', 'v')].map((v) => v.textContent.trim()).filter(Boolean);
    if (seriesName || values.length) texts.push(`${seriesName || 'series'}: ${values.slice(0, 20).join(', ')}`);
  }
  const cats = [...root.getElementsByTagNameNS('*', 'cat')].flatMap((c) => [...c.getElementsByTagNameNS('*', 'v')].map((v) => v.textContent.trim())).filter(Boolean);
  if (cats.length) texts.push(`categories: ${cats.slice(0, 30).join(', ')}`);
  return texts.join('; ').slice(0, 1500);
}

async function extractDiagramText(zip, name) {
  // diagram data parts are XML; try to read as xml part.
  let xml;
  try { xml = await zip.read(name); } catch { return ''; }
  const root = parseXml(xml, name);
  const texts = [...root.getElementsByTagNameNS('*', 't')].map((node) => node.textContent.trim()).filter(Boolean);
  return [...new Set(texts)].join(' ').slice(0, 1500);
}

function validateFileName(fileName) {
  if (typeof fileName !== 'string' || !fileName || /[\/\\\u0000-\u001f\u007f]/u.test(fileName)) throw new TypeError('Provide a .pptx file name, not a path.');
  if (/\.ppt$/iu.test(fileName)) fail('Legacy .ppt files are not supported. Save the presentation as an unencrypted .pptx file first.');
  if (/\.pptm$/iu.test(fileName)) fail('Macro-enabled .pptm files are not supported. Save a macro-free .pptx file first.');
  if (!/\.pptx$/iu.test(fileName) || !fileName.slice(0, -5).trim()) fail('Choose a PowerPoint .pptx file. Renaming another file does not convert it.');
}

export async function readPptx(arrayBuffer, fileName = 'Presentation.pptx', options = {}) {
  const ocr = typeof options?.ocr === 'function' ? options.ocr : null;
  validateFileName(fileName);
  const zip = readZipXml(arrayBuffer);
  const checkType = await contentTypes(zip);
  const rootRelations = await relationships(zip, '');
  const office = oneRelation(rootRelations, 'officeDocument');
  const presentationName = office ? internal(office, 'presentation') : 'ppt/presentation.xml';
  checkType(presentationName, PRESENTATION_TYPE);
  const presentation = await xmlPart(zip, presentationName, 'p', 'presentation');
  const slideList = first(presentation, 'p', 'sldIdLst');
  const slides = slideList ? children(slideList, 'p', 'sldId') : [];
  if (slides.length < 1 || slides.length > LIMIT.slides) fail('A presentation must contain 1–100 slides.');
  const presentationRelations = await relationships(zip, presentationName, true);
  const warnings = [];
  if ([...rootRelations.values(), ...presentationRelations.values()].some((relation) => relation.external)) warnings.push('External links or resources were not opened or fetched.');
  const coreRelations = [...rootRelations.values()].filter((relation) => NS.pkg.some((uri) => relation.type === `${uri}/metadata/core-properties`));
  if (coreRelations.length > 1) fail('Ambiguous core-properties relationships.');
  const coreRelation = coreRelations[0];
  const coreName = coreRelation ? (coreRelation.external ? '' : coreRelation.target) : (zip.has('docProps/core.xml') ? 'docProps/core.xml' : '');
  let metadataTitle = '';
  if (coreName) {
    const core = await xmlPart(zip, coreName, 'core', 'coreProperties');
    metadataTitle = first(core, 'dc', 'title')?.textContent || '';
    if (!metadataTitle.trim()) metadataTitle = '';
  }
  let totalText = 0;
  const sections = [];
  const seenIds = new Set();
  const seenTargets = new Set();
  const layouts = new Map();
  for (const [index, slideId] of slides.entries()) {
    const id = slideId.getAttribute('id');
    if (!id || seenIds.has(id)) fail('Missing or duplicate presentation slide ID.');
    seenIds.add(id);
    const relation = presentationRelations.get(relationId(slideId));
    if (!relationIs(relation, 'slide')) fail(`Missing or invalid relationship for slide ${index + 1}.`);
    const name = internal(relation, 'slide');
    if (seenTargets.has(name)) fail('Duplicate slide part in presentation order.');
    seenTargets.add(name);
    checkType(name, `${PART_TYPE}slide+xml`);
    const root = await xmlPart(zip, name, 'p', 'sld');
    const rels = await relationships(zip, name);
    let layout = new Map();
    if ([...walk(root)].some((node) => is(node, 'p', 'ph') && !node.hasAttribute('type'))) {
      const layoutRelation = oneRelation(rels, 'slideLayout');
      if (layoutRelation && !layoutRelation.external) {
        if (!layouts.has(layoutRelation.target)) {
          checkType(layoutRelation.target, `${PART_TYPE}slideLayout+xml`);
          const layoutRoot = await xmlPart(zip, layoutRelation.target, 'p', 'sldLayout');
          const types = new Map();
          for (const node of walk(layoutRoot)) {
            if (is(node, 'p', 'ph')) types.set(node.getAttribute('idx') || '0', node.getAttribute('type') || 'obj');
          }
          layouts.set(layoutRelation.target, types);
        }
        layout = layouts.get(layoutRelation.target);
      }
    }
    const blocks = textBlocks(root, layout);
    const titleBlock = blocks.find((block) => block.title);
    const firstLine = blocks.flatMap((block) => block.lines).find((line) => line.trim());
    const title = titleBlock ? titleBlock.lines.join('\n') : (firstLine || '');
    const points = blocks.filter((block) => block !== titleBlock && block.lines.join('\n') !== title)
      .flatMap((block) => block.lines).filter((line) => line.trim() && line !== title);
    let speakerNotes = '';
    const sectionWarnings = visualWarnings(root, rels);
    // Extract embedded images (for OCR by the vision model later) and chart/SmartArt text.
    const images = [];
    const chartTexts = [];
    const smartArtTexts = [];
    let imageCount = 0;
    for (const relation of rels.values()) {
      if (relation.external) continue;
      if (relationIs(relation, 'image')) {
        if (imageCount >= 10) { sectionWarnings.push('Additional slide images were skipped; the per-slide image limit is 10.'); continue; }
        try {
          const bytes = await zip.readImage(relation.target);
          const contentType = imageContentType(relation.target);
          const dataUrl = `data:${contentType};base64,${bytesToBase64(bytes)}`;
          images.push({ name: relation.target.split('/').pop(), contentType, size: bytes.length, dataUrl });
          imageCount += 1;
        } catch (error) { sectionWarnings.push(`Image could not be extracted: ${error.message || 'unknown error'}`); }
      } else if (relationIs(relation, 'chart') || relationIs(relation, 'chartEx')) {
        try { const text = await extractChartText(zip, relation.target); if (text) chartTexts.push(text); }
        catch (error) { sectionWarnings.push(`Chart text could not be extracted: ${error.message || 'unknown error'}`); }
      } else if (relationIs(relation, 'diagramData') || relationIs(relation, 'diagramDrawing')) {
        try { const text = await extractDiagramText(zip, relation.target); if (text) smartArtTexts.push(text); }
        catch (error) { sectionWarnings.push(`SmartArt text could not be extracted: ${error.message || 'unknown error'}`); }
      }
    }
    // Optional OCR callback: fold image text into points when provided.
    if (ocr && images.length) {
      for (const image of images) {
        try {
          const text = await ocr(image.dataUrl);
          if (typeof text === 'string' && text.trim()) points.push(`[Image text] ${text.trim()}`);
        } catch (error) { sectionWarnings.push(`Image OCR failed: ${error.message || 'unknown error'}`); }
      }
    }
    if (chartTexts.length) points.push(...chartTexts.map((text) => `[Chart] ${text}`));
    if (smartArtTexts.length) points.push(...smartArtTexts.map((text) => `[SmartArt] ${text}`));
    const notesRelation = oneRelation(rels, 'notesSlide');
    if (notesRelation) {
      const notesName = internal(notesRelation, 'speaker notes');
      checkType(notesName, `${PART_TYPE}notesSlide+xml`);
      const notesRoot = await xmlPart(zip, notesName, 'p', 'notes');
      speakerNotes = textBlocks(notesRoot, new Map(), true).flatMap((block) => block.lines).join('\n');
      sectionWarnings.push(...visualWarnings(notesRoot, new Map()).map((warning) => `Speaker notes: ${warning}`));
    }
    if (!title.trim() && !points.some((point) => point.trim())) sectionWarnings.push('No readable slide text was found. Images and other visual content are not transcribed.');
    const hidden = ['0', 'false'].includes(root.getAttribute('show'));
    if (hidden) sectionWarnings.push('This slide is hidden in the original presentation and has been retained.');
    const length = title.length + speakerNotes.length + points.reduce((sum, point) => sum + point.length, 0);
    if (length > LIMIT.section) fail(`Slide ${index + 1} exceeds the 12000-character section limit (title, points and speaker notes). No text was truncated.`);
    totalText += length;
    if (totalText > LIMIT.text) fail('The presentation exceeds the 350000-character total text limit. No text was truncated.');
    sections.push({ id: `slide-${index + 1}`, slideNumber: index + 1, title: title.trim() ? title : `Slide ${index + 1}`, points, speakerNotes, explanation: '', warnings: [...new Set(sectionWarnings)], hidden, images, charts: chartTexts, smartArt: smartArtTexts });
  }
  const title = metadataTitle || sections[0].title || fileName.slice(0, -5);
  if (totalText + title.length > LIMIT.text) fail('The presentation exceeds the 350000-character total text limit, including its title. No text was truncated.');
  return { title, sourceName: fileName, sections, warnings };
}

export function readTextDeck(text, fileName = 'Notes.md') {
  const sourceName = fileName;
  const input = String(text || '');
  const lines = input.split(/\r?\n/);
  const sections = [];
  let current = null;
  let sawHeading = false;
  const flush = () => {
    if (current && (current.title || current.points.length)) {
      const title = current.title.trim() || `Section ${sections.length + 1}`;
      sections.push({
        id: `section-${sections.length + 1}`,
        slideNumber: sections.length + 1,
        title,
        points: current.points.filter(Boolean),
        speakerNotes: '',
        explanation: '',
        warnings: [],
        hidden: false,
        images: [],
        charts: [],
        smartArt: [],
      });
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) { sawHeading = true; flush(); current = { title: heading[1], points: [] }; continue; }
    if (!current) current = { title: '', points: [] };
    if (line) current.points.push(line);
  }
  if (sawHeading) flush();
  if (sections.length === 0) {
    const paragraphs = input.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    paragraphs.forEach((p, index) => {
      sections.push({
        id: `section-${index + 1}`,
        slideNumber: index + 1,
        title: `Section ${index + 1}`,
        points: [p],
        speakerNotes: '',
        explanation: '',
        warnings: [],
        hidden: false,
        images: [],
        charts: [],
        smartArt: [],
      });
    });
  }
  if (sections.length < 1) throw new Error('The file must contain at least one section or paragraph.');
  if (sections.length > 100) throw new Error('A guide must contain 1-100 sections.');
  const title = (lines.find((l) => /^#\s+/.test(l.trim())) || '').replace(/^#\s+/, '').trim() || sourceName.replace(/\.[^.]+$/, '');
  return { title, sourceName, sections, warnings: [] };
}

export async function readPdf(arrayBuffer, fileName = 'Document.pdf') {
  const bytes = new Uint8Array(arrayBuffer || new ArrayBuffer(0));
  if (bytes.length < 5) throw new Error('This is not a valid PDF file.');
  const raw = new TextDecoder('latin1').decode(bytes);
  if (!/%PDF-/i.test(raw.slice(0, 1024))) throw new Error('This is not a valid PDF file.');

  const streams = [];
  const decodeStreamBytes = async (dict, contentBytes, trimTrailing = true) => {
    let trimmed = contentBytes;
    if (trimTrailing) {
      // PDF streams are usually followed by a single newline before endstream; remove only that.
      if (trimmed.length >= 2 && trimmed[trimmed.length - 2] === 0x0d && trimmed[trimmed.length - 1] === 0x0a) trimmed = trimmed.slice(0, -2);
      else if (trimmed.length >= 1 && (trimmed[trimmed.length - 1] === 0x0a || trimmed[trimmed.length - 1] === 0x0d)) trimmed = trimmed.slice(0, -1);
    }
    const isFlate = /FlateDecode/i.test(dict);
    if (!isFlate) return new TextDecoder('latin1').decode(trimmed);
    try {
      const ds = new DecompressionStream('deflate');
      let offset = 0;
      const stop = trimmed.length;
      const source = new ReadableStream({
        pull(controller) {
          if (offset >= stop) { controller.close(); return; }
          const next = Math.min(stop, offset + 4096);
          controller.enqueue(trimmed.subarray(offset, next));
          offset = next;
        },
      }, { highWaterMark: 0 });
      const reader = source.pipeThrough(ds).getReader();
      const chunks = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { out.set(c, off); off += c.length; }
      reader.releaseLock();
      return new TextDecoder('latin1').decode(out);
    } catch { return null; }
  };
  const pushStream = async (dict, contentStart, contentEnd, trimTrailing = true) => {
    if (contentEnd <= contentStart) return;
    const content = await decodeStreamBytes(dict, bytes.slice(contentStart, contentEnd), trimTrailing);
    if (content && content.trim()) streams.push(content);
  };
  // Prefer object-scoped extraction so 'stream' tokens inside compressed data are not misread.
  const objectRegex = /\d+\s+\d+\s+obj/g;
  let om;
  const objectMatches = [];
  while ((om = objectRegex.exec(raw)) !== null) objectMatches.push(om.index);
  for (let i = 0; i < objectMatches.length; i++) {
    const objStart = objectMatches[i];
    const objEnd = i + 1 < objectMatches.length ? objectMatches[i + 1] : raw.length;
    const segment = raw.slice(objStart, objEnd);
    const streamMatch = segment.match(/stream\r?\n/);
    if (!streamMatch) continue;
    const dict = segment.slice(0, streamMatch.index);
    if (!/<<[\s\S]*>>/.test(dict)) continue;
    const contentStart = objStart + streamMatch.index + streamMatch[0].length;
    const lm = dict.match(/\/Length\s+(\d+)(?:\s+(\d+)\s+R)?/);
    let contentEnd;
    const indirect = !!(lm && lm[2]);
    if (lm && !indirect) {
      contentEnd = contentStart + parseInt(lm[1], 10);
      if (contentEnd > bytes.length) continue;
    } else {
      const ee = raw.indexOf('endstream', contentStart);
      if (ee === -1 || ee > objEnd) continue;
      contentEnd = ee;
    }
    await pushStream(dict, contentStart, contentEnd, indirect);
  }
  // Fallback: scan for streams whose dictionary ends in '>>' (best effort).
  if (streams.length === 0) {
    const streamRegex = /stream\r?\n/g;
    let match;
    while ((match = streamRegex.exec(raw)) !== null) {
      const start = match.index + match[0].length;
      const dictStart = Math.max(0, match.index - 400);
      const dict = raw.slice(dictStart, match.index);
      if (!/>>/.test(dict)) continue;
      const end = raw.indexOf('endstream', start);
      if (end === -1) continue;
      await pushStream(dict, start, end);
    }
  }

  // Parse ToUnicode CMaps from any stream so subset-font text can be mapped to Unicode.
  const cmap = new Map();
  let cmapTwoByte = false;
  const parseCMap = (text) => {
    if (!/begincmap/i.test(text)) return;
    // bfchar entries: <code> <unicode>
    const bfCharRegex = /beginbfchar\s*([\s\S]*?)endbfchar/g;
    let m;
    while ((m = bfCharRegex.exec(text)) !== null) {
      const body = m[1];
      const entryRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let em;
      while ((em = entryRegex.exec(body)) !== null) {
        if (em[1].length >= 4) cmapTwoByte = true;
        const code = parseInt(em[1], 16);
        const hex = em[2];
        let unicode = '';
        for (let i = 0; i < hex.length; i += 4) {
          const chunk = hex.slice(i, i + 4);
          if (!chunk) break;
          const cp = parseInt(chunk, 16);
          if (Number.isFinite(cp)) unicode += String.fromCodePoint(cp);
        }
        if (unicode) cmap.set(code, unicode);
      }
    }
    // bfrange entries
    const bfRangeRegex = /beginbfrange\s*([\s\S]*?)endbfrange/g;
    while ((m = bfRangeRegex.exec(text)) !== null) {
      const body = m[1];
      // array form: <start> <end> [<u1> <u2> ...]
      const rangeRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[\s\S]*?\]|<[0-9A-Fa-f]+>)/g;
      let rm;
      while ((rm = rangeRegex.exec(body)) !== null) {
        if (rm[1].length >= 4) cmapTwoByte = true;
        const start = parseInt(rm[1], 16);
        const end = parseInt(rm[2], 16);
        const target = rm[3].trim();
        if (target.startsWith('[')) {
          const codes = target.match(/<([0-9A-Fa-f]+)>/g) || [];
          for (let i = 0; i <= end - start && i < codes.length; i++) {
            const hex = codes[i].replace(/[<>]/g, '');
            let unicode = '';
            for (let j = 0; j < hex.length; j += 4) {
              const chunk = hex.slice(j, j + 4);
              if (!chunk) break;
              const cp = parseInt(chunk, 16);
              if (Number.isFinite(cp)) unicode += String.fromCodePoint(cp);
            }
            if (unicode) cmap.set(start + i, unicode);
          }
        } else {
          const base = parseInt(target.replace(/[<>]/g, ''), 16);
          for (let code = start; code <= end; code++) {
            const offset = code - start;
            cmap.set(code, String.fromCodePoint(base + offset));
          }
        }
      }
    }
  };
  for (const s of streams) parseCMap(s);

  const applyCMap = (str, isHex) => {
    if (!cmap.size) return str;
    const twoByte = cmapTwoByte;
    let out = '';
    if (twoByte && isHex) {
      // pair bytes
      let i = 0;
      while (i < str.length) {
        const code = i + 1 < str.length ? str.charCodeAt(i) * 256 + str.charCodeAt(i + 1) : str.charCodeAt(i);
        const mapped = cmap.get(code);
        if (mapped) { out += mapped; i += (i + 1 < str.length ? 2 : 1); }
        else { out += str[i]; i += 1; }
      }
    } else {
      for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        const mapped = cmap.get(code);
        out += mapped ? mapped : str[i];
      }
    }
    return out;
  };

  const decodePdfString = (s) => {
    // s includes surrounding parens or hex
    let out = '';
    if (/^</.test(s)) {
      const hex = s.replace(/^<|>$/g, '').replace(/\s/g, '');
      for (let i = 0; i + 1 < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      return out;
    }
    // parenthesized
    const body = s.replace(/^\(|\)$/g, '');
    let i = 0;
    while (i < body.length) {
      const ch = body[i];
      if (ch === '\\') {
        const next = body[i + 1];
        if (next === 'n') { out += '\n'; i += 2; continue; }
        if (next === 'r') { out += '\r'; i += 2; continue; }
        if (next === 't') { out += '\t'; i += 2; continue; }
        if (next === 'b') { out += '\b'; i += 2; continue; }
        if (next === 'f') { out += '\f'; i += 2; continue; }
        if (next === '(' || next === ')' || next === '\\') { out += next; i += 2; continue; }
        const oct = body.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
        if (oct) { out += String.fromCharCode(parseInt(oct[0], 8)); i += 1 + oct[0].length; continue; }
        i += 1; continue;
      }
      out += ch; i += 1;
    }
    return out;
  };

  const extractFromContent = (content) => {
    // Collect text-showing operators in document order.
    const fragments = [];
    const opRegex = /(\[[^\]]*\]\s*TJ)|(\((?:\\.|[^()])*\)\s*(?:Tj|'|"))|(<[0-9A-Fa-f\s]+>\s*(?:Tj|'|"))|(\bT\*)/g;
    let m;
    while ((m = opRegex.exec(content)) !== null) {
      const token = m[0];
      if (token === 'T*') {
        fragments.push({ text: '', lineBreak: true });
        continue;
      }
      if (token.startsWith('[')) {
        const inner = token.match(/^\[([^\]]*)\]/)[1];
        const strRegex = /\((?:\.|[^()])*\)|<[0-9A-Fa-f\s]+>/g;
        let sm;
        let text = '';
        while ((sm = strRegex.exec(inner)) !== null) {
          text += applyCMap(decodePdfString(sm[0]), sm[0].trim().startsWith('<'));
        }
        if (text) fragments.push({ text, lineBreak: false });
      } else {
        const isHex = token.startsWith('<');
        const strMatch = isHex ? token.match(/^<[0-9A-Fa-f\s]+>/) : token.match(/^\((?:\\.|[^()])*\)/);
        if (!strMatch) continue;
        const text = applyCMap(decodePdfString(strMatch[0]), isHex);
        const op = token.slice(strMatch[0].length).trim();
        fragments.push({ text, lineBreak: op === "'" || op === '"' });
      }
    }
    // Reassemble: space-join fragments; explicit line breaks start a new line.
    const lines = [];
    let current = [];
    for (const f of fragments) {
      if (f.text) current.push(f.text);
      if (f.lineBreak) {
        const line = current.join(' ').trim();
        if (line) lines.push(line);
        current = [];
      }
    }
    const last = current.join(' ').trim();
    if (last) lines.push(last);
    const firstFragment = String((fragments.find((f) => f.text) || {}).text || '').trim();
    return { text: lines.join('\n'), firstFragment };
  };

  const pageTexts = [];
  for (const content of streams) {
    const t = extractFromContent(content);
    if (t.text.trim()) pageTexts.push(t);
  }

  // If no streams yielded text, try scanning whole raw for parenthesized strings
  let combined = pageTexts.map((p) => p.text).join('\n\n');
  let fallbackFirstFragment = '';
  if (!combined.trim()) {
    const fallback = [];
    const re = /\((?:\.|[^()]){2,}\)/g;
    let m;

    while ((m = re.exec(raw)) !== null) fallback.push(decodePdfString(m[0]));
    combined = fallback.join(' ');
    fallbackFirstFragment = fallback.length ? String(fallback[0]).trim() : '';
  }

  if (!combined.trim()) throw new Error('No text could be extracted. This may be a scanned PDF or use unsupported encoding.');

  // Build sections per page/stream; fall back to one section
  const sections = [];
  const pages = pageTexts.length ? pageTexts : [{ text: combined, firstFragment: fallbackFirstFragment }];
  pages.forEach((page, index) => {
    const pageText = page.text;
    const lines = pageText.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!lines.length) return;
    const firstFragment = (page.firstFragment || '').trim();
    const title = (firstFragment && firstFragment.length <= 80) ? firstFragment
      : (lines[0] && lines[0].length <= 80 ? lines[0] : `Page ${index + 1}`);
    const points = lines.slice(title === lines[0] ? 1 : 0);
    if (!points.length) points.push(lines.join(' '));
    sections.push({
      id: `page-${index + 1}`,
      slideNumber: index + 1,
      title: title || `Page ${index + 1}`,
      points: points.length ? points : [pageText.trim()],
      speakerNotes: '',
      explanation: '',
      warnings: [],
      hidden: false,
      images: [],
      charts: [],
      smartArt: [],
    });
  });
  if (sections.length === 0) {
    sections.push({
      id: 'page-1',
      slideNumber: 1,
      title: fileName.replace(/\.[^.]+$/, ''),
      points: [combined.trim()],
      speakerNotes: '',
      explanation: '',
      warnings: [],
      hidden: false,
      images: [],
      charts: [],
      smartArt: [],
    });
  }
  if (sections.length > 100) throw new Error('A guide must contain 1-100 sections.');
  const title = sections[0]?.title || fileName.replace(/\.[^.]+$/, '');
  return { title, sourceName: fileName, sections, warnings: [] };
}
