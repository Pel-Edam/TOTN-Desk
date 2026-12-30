import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { deflateRawSync, deflateSync, crc32 } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { readPptx, readTextDeck, readPdf, readZipXml } from './pptx-import.mjs';
import { createPptx } from './pptx.mjs';

const MB = 1024 * 1024;
const PART = 'ppt/slides/slide1.xml';
const TEXT = '<slide>Original text &amp; café 中文</slide>';
const bufferOf = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

function makeZip(items = [{ name: PART, text: TEXT }], options = {}) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const item of items) {
    const name = Buffer.isBuffer(item.name) ? item.name : Buffer.from(item.name, 'utf8');
    const data = Buffer.from(item.data ?? item.text ?? '');
    const method = item.method ?? 8;
    const compressed = item.compressed ?? (method === 8 ? deflateRawSync(data) : data);
    const flags = item.flags ?? (0x0800 | (item.descriptor ? 8 : 0));
    const crc = item.crc ?? crc32(data);
    const size = item.size ?? data.length;
    const localExtra = item.localExtra ?? Buffer.alloc(0);
    const centralExtra = item.centralExtra ?? Buffer.alloc(0);
    const entryComment = Buffer.from(item.comment ?? '');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    if (!item.descriptor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(compressed.length, 18);
      local.writeUInt32LE(size, 22);
    }
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(20, 4);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(centralExtra.length, 30);
    central.writeUInt16LE(entryComment.length, 32);
    central.writeUInt32LE(offset, 42);
    const descriptor = Buffer.alloc(item.descriptor ? (item.descriptor === 'signed' ? 16 : 12) : 0);
    if (descriptor.length) {
      const start = descriptor.length === 16 ? 4 : 0;
      if (start) descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, start);
      descriptor.writeUInt32LE(compressed.length, start + 4);
      descriptor.writeUInt32LE(size, start + 8);
    }
    localParts.push(local, name, localExtra, compressed, descriptor);
    centralParts.push(Buffer.concat([central, name, centralExtra, entryComment]));
    offset += local.length + name.length + localExtra.length + compressed.length + descriptor.length;
  }
  if (options.reverseCentral) centralParts.reverse();
  const central = Buffer.concat(centralParts);
  const comment = Buffer.from(options.comment ?? '');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...localParts, central, end, comment]);
}

function locations(buffer) {
  const end = buffer.length - 22;
  const central = buffer.readUInt32LE(end + 16);
  const local = buffer.readUInt32LE(central + 42);
  const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
  return { end, central, local, start };
}

function mutation(change, items) {
  const bytes = makeZip(items);
  change(bytes, locations(bytes));
  return bufferOf(bytes);
}

function extra(id, bytes = Buffer.alloc(0)) {
  const header = Buffer.alloc(4);
  header.writeUInt16LE(id, 0);
  header.writeUInt16LE(bytes.length, 2);
  return Buffer.concat([header, bytes]);
}

function fixture() {
  return createPptx({ title: 'Study deck', theme: 'paper', slides: [
    { id: 'cover', kind: 'title', title: 'An original title', bullets: [], notes: 'A real note.' },
    { id: 'details', kind: 'content', title: 'Details', bullets: ['First point', 'Second line\nwith a break'], notes: 'Notes\n\nMore notes.' },
  ] });
}

test('native stored and deflate extraction validates the standard CRC32 vector', async () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  for (const method of [0, 8]) {
    const zip = readZipXml(bufferOf(makeZip([{ name: PART, text: '123456789', method }])));
    assert.equal(await zip.read(PART), '123456789');
    assert.ok(zip.has(PART));
    assert.equal(zip.has('absent.xml'), false);
  }
});

test('reads selected parts from the existing createPptx exporter without a DOM parser', async () => {
  const zip = readZipXml(bufferOf(fixture()));
  assert.match(await zip.read('ppt/presentation.xml'), /<p:sldId id="256" r:id="rId3"\/>.*<p:sldId id="257" r:id="rId4"\/>/u);
  assert.match(await zip.read('ppt/slides/slide2.xml'), /First point/u);
  assert.match(await zip.read('ppt/notesSlides/notesSlide2.xml'), /More notes\./u);
  assert.match(await zip.read('docProps/core.xml'), /Study deck/u);
  assert.match(await zip.read('ppt/_rels/presentation.xml.rels'), /slides\/slide2.xml/u);
});

test('uses the central directory rather than local entry order', async () => {
  const zip = readZipXml(bufferOf(makeZip([
    { name: 'ppt/slides/slide10.xml', text: '<ten/>' },
    { name: 'ppt/slides/slide2.xml', text: '<two/>' },
  ], { reverseCentral: true })));
  assert.equal(await zip.read('ppt/slides/slide2.xml'), '<two/>');
  assert.equal(await zip.read('ppt/slides/slide10.xml'), '<ten/>');
});

test('supports signed and unsigned ZIP data descriptors', async () => {
  for (const descriptor of ['signed', 'unsigned']) {
    for (const method of [0, 8]) {
      const zip = readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, descriptor, method }])));
      assert.equal(await zip.read(PART), TEXT);
    }
  }
});

test('supports ordinary extra fields and archive/entry comments', async () => {
  const bytes = makeZip([{ name: PART, text: TEXT, localExtra: extra(0xcafe, Buffer.from('local')), centralExtra: extra(0xbeef, Buffer.from('central')), comment: 'part comment' }], { comment: 'Archive comment PK\x05\x06, not an end record.' });
  assert.equal(await readZipXml(bufferOf(bytes)).read(PART), TEXT);
});

test('supports the maximum ZIP comment length', async () => {
  const zip = readZipXml(bufferOf(makeZip(undefined, { comment: 'x'.repeat(65535) })));
  assert.equal(await zip.read(PART), TEXT);
});

test('UTF-8 names and URI-escaped spaces resolve consistently', async () => {
  const zip = readZipXml(bufferOf(makeZip([{ name: 'ppt/研究%20notes.xml', text: TEXT }])));
  assert.ok(zip.has('ppt/研究 notes.xml'));
  assert.equal(await zip.read('ppt/研究%20notes.xml'), TEXT);
});

test('ASCII ZIP names without the UTF-8 flag are accepted', async () => {
  assert.equal(await readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, flags: 0 }]))).read(PART), TEXT);
});

test('directory entries are indexed but cannot be extracted as XML', async () => {
  const zip = readZipXml(bufferOf(makeZip([{ name: 'ppt/', text: '', method: 0 }, { name: PART, text: TEXT }])));
  assert.ok(zip.has('ppt/'));
  await assert.rejects(zip.read('ppt/'), /Only selected XML/u);
  assert.equal(await zip.read(PART), TEXT);
});

test('reads UTF-8 BOM and UTF-16 little/big endian XML without altering text', async () => {
  const utf8 = `<?xml version="1.0" encoding="UTF-8"?><x>café 中文</x>`;
  const utf16 = utf8.replace('UTF-8', 'UTF-16');
  const variants = [
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(utf8)]),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(utf16, 'utf16le')]),
    Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(utf16, 'utf16le').swap16()]),
    Buffer.from(utf16, 'utf16le'),
    Buffer.from(utf16, 'utf16le').swap16(),
  ];
  for (const [index, data] of variants.entries()) {
    const actual = await readZipXml(bufferOf(makeZip([{ name: PART, data }]))).read(PART);
    assert.equal(actual, index === 0 ? utf8 : utf16);
  }
});

test('rejects unsupported, mismatched and malformed XML encodings', async () => {
  for (const data of [Buffer.from([0xff, 0xc0]), Buffer.from('<x>\u0000</x>'), Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><x/>'), Buffer.from('<?xml version="1.0" encoding="UTF-16"?><x/>'), Buffer.from([0xff, 0xfe, 0x3c])]) {
    await assert.rejects(readZipXml(bufferOf(makeZip([{ name: PART, data }]))).read(PART), /encoding|null characters/u);
  }
});

for (const declaration of ['<!DOCTYPE x SYSTEM "https://invalid.example/external.dtd"><x/>', '<!DOCTYPE x [<!ENTITY a "text">]><x>&a;</x>', '<!ENTITY entity "payload"><x/>', '<!doctype x><x/>']) {
  test(`rejects DTD/entity declarations before DOMParser: ${declaration.slice(0, 35)}`, async () => {
    for (const encoding of ['utf8', 'utf16le']) {
      const data = encoding === 'utf8' ? Buffer.from(declaration) : Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(declaration, encoding)]);
      await assert.rejects(readZipXml(bufferOf(makeZip([{ name: PART, data }]))).read(PART), /DTD and entity declarations/u);
    }
  });
}

test('preserves ordinary escaped entities for DOMParser instead of decoding twice', async () => {
  const text = '<x>&amp;lt; &lt; &#10; &#x1F600; &quot;</x>';
  assert.equal(await readZipXml(bufferOf(makeZip([{ name: PART, text }]))).read(PART), text);
});

test('rejects values that are not genuine ArrayBuffers, including spoofed tags', () => {
  for (const value of [undefined, null, '', [], {}, Buffer.alloc(5), new Uint8Array(5), new DataView(new ArrayBuffer(5)), new SharedArrayBuffer(5), { [Symbol.toStringTag]: 'ArrayBuffer', length: 1e9, byteLength: 1 }]) {
    assert.throws(() => readZipXml(value), /must be an ArrayBuffer/u);
  }
});

test('accepts an ArrayBuffer from a different realm', async () => {
  const bytes = makeZip();
  const input = runInNewContext('new Uint8Array(values).buffer', { values: [...bytes] });
  assert.equal(await readZipXml(input).read(PART), TEXT);
});

test('rejects detached input without leaking a native exception', () => {
  const input = bufferOf(makeZip());
  structuredClone(input, { transfer: [input] });
  assert.throws(() => readZipXml(input), /detached or unreadable/u);
});

test('snapshots input bytes so caller mutation cannot alter lazy extraction', async () => {
  const input = bufferOf(makeZip([{ name: PART, text: TEXT, method: 0 }]));
  const zip = readZipXml(input);
  new Uint8Array(input).fill(0);
  assert.equal(await zip.read(PART), TEXT);
});

test('enforces the 25 MB input limit before copying or inspecting content', () => {
  assert.throws(() => readZipXml(new ArrayBuffer(25 * MB + 1)), /25 MB input limit/u);
  assert.throws(() => readZipXml(new ArrayBuffer(25 * MB)), /not a ZIP-based/u);
});

test('rejects non-ZIP, short, encrypted OLE and legacy containers with useful errors', () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from('not a pptx'), Buffer.alloc(22), Buffer.from('%PDF-1.7\nThis is a PDF file.')]) {
    assert.throws(() => readZipXml(bufferOf(bytes)), /not a ZIP-based/u);
  }
  assert.throws(() => readZipXml(bufferOf(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))), /Encrypted PowerPoint or legacy \.ppt/u);
});

test('does not accept executable preambles or bytes appended after the ZIP comment', () => {
  assert.throws(() => readZipXml(bufferOf(Buffer.concat([Buffer.from('MZ'), makeZip()]))), /not a ZIP-based/u);
  assert.throws(() => readZipXml(bufferOf(Buffer.concat([makeZip(), Buffer.from('junk')]))), /central directory.*missing or truncated/u);
});

test('enforces 6000 entries but accepts exactly 6000', () => {
  const items = Array.from({ length: 6001 }, (_, index) => ({ name: `parts/${index}.xml`, text: '', method: 0 }));
  assert.throws(() => readZipXml(bufferOf(makeZip(items))), /6000 ZIP entry limit/u);
  assert.ok(readZipXml(bufferOf(makeZip(items.slice(0, 6000)))).has('parts/5999.xml'));
});

test('empty ZIP is a valid archive but not a PowerPoint presentation', async () => {
  const input = bufferOf(makeZip([]));
  assert.equal(readZipXml(input).has(PART), false);
  await assert.rejects(readPptx(input), /Missing required.*Content_Types/u);
});

test('rejects missing and inconsistent end-of-central-directory records', () => {
  assert.throws(() => readZipXml(bufferOf(makeZip().subarray(0, -1))), /missing or truncated/u);
  for (const offset of [12, 16]) {
    assert.throws(() => readZipXml(mutation((bytes, { end }) => bytes.writeUInt32LE(1, end + offset))), /central-directory bounds/u);
  }
  assert.throws(() => readZipXml(mutation((bytes, { end }) => {
    bytes.writeUInt16LE(2, end + 8);
    bytes.writeUInt16LE(2, end + 10);
  })), /truncated or out of bounds/u);
  assert.throws(() => readZipXml(mutation((bytes, { end }) => {
    bytes.writeUInt16LE(0, end + 8);
    bytes.writeUInt16LE(0, end + 10);
  })), /size or entry count/u);
});

test('rejects split/multi-disk archives and entries', () => {
  for (const offset of [4, 6, 8]) {
    assert.throws(() => readZipXml(mutation((bytes, { end }) => bytes.writeUInt16LE(2, end + offset))), /Multi-disk/u);
  }
  assert.throws(() => readZipXml(mutation((bytes, { central }) => bytes.writeUInt16LE(1, central + 34))), /Multi-disk/u);
});

test('rejects ZIP64 sentinel fields, versions, locator and extra fields', () => {
  for (const [offset, width] of [[8, 2], [10, 2], [12, 4], [16, 4]]) {
    assert.throws(() => readZipXml(mutation((bytes, { end }) => width === 2 ? bytes.writeUInt16LE(0xffff, end + offset) : bytes.writeUInt32LE(0xffffffff, end + offset))), /ZIP64/u);
  }
  for (const offset of [20, 24, 42]) {
    assert.throws(() => readZipXml(mutation((bytes, { central }) => bytes.writeUInt32LE(0xffffffff, central + offset))), /ZIP64/u);
  }
  assert.throws(() => readZipXml(mutation((bytes, { central }) => bytes.writeUInt16LE(45, central + 6))), /ZIP64/u);
  assert.throws(() => readZipXml(mutation((bytes, { local }) => bytes.writeUInt16LE(45, local + 4))), /ZIP64/u);
  assert.throws(() => readZipXml(mutation((bytes, { end }) => bytes.writeUInt32LE(0x07064b50, end - 20))), /ZIP64/u);
  for (const key of ['localExtra', 'centralExtra']) {
    assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, [key]: extra(1, Buffer.alloc(16)) }]))), /ZIP64/u);
  }
});

for (const flags of [1, 0x40, 0x2000, 0x0801]) {
  test(`rejects encrypted or masked ZIP flags 0x${flags.toString(16)}`, () => {
    assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, flags }]))), /Encrypted ZIP/u);
  });
}

test('rejects encryption extra fields and unsupported flags or compression', () => {
  for (const id of [0x9901, 0x0017]) {
    for (const key of ['localExtra', 'centralExtra']) {
      assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, [key]: extra(id) }]))), /Encrypted ZIP/u);
    }
  }
  assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, flags: 0x10 }]))), /Unsupported ZIP entry flags/u);
  for (const method of [9, 12, 14, 99]) {
    assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, method }]))), /only stored and deflate/u);
  }
});

for (const name of ['../evil.xml', 'ppt/../evil.xml', '/absolute.xml', '//server/a.xml', 'C:/a.xml', 'ppt\\evil.xml', 'ppt/./evil.xml', 'ppt//evil.xml', 'ppt/%2e%2e/evil.xml', 'ppt/%252e%252e/evil.xml', 'ppt/%2fetc.xml', 'ppt/%5cetc.xml', 'ppt/a\u0000.xml', 'ppt/a\u001f.xml', 'ppt/a.xml#fragment', 'ppt/a.xml?query', 'ppt/%zz.xml', '']) {
  test(`rejects unsafe archive path ${JSON.stringify(name)}`, () => {
    assert.throws(() => readZipXml(bufferOf(makeZip([{ name, text: TEXT }]))), /[Pp]ath|part name/u);
  });
}

test('rejects duplicate and URI-equivalent names instead of choosing one', () => {
  for (const names of [[PART, PART], ['ppt/a%20b.xml', 'ppt/a b.xml'], ['ppt/%61.xml', 'ppt/a.xml']]) {
    assert.throws(() => readZipXml(bufferOf(makeZip(names.map((name) => ({ name, text: TEXT }))))), /Duplicate ZIP part name/u);
  }
});

test('rejects symlinks, malformed UTF-8 and unsupported legacy name encodings', () => {
  assert.throws(() => readZipXml(mutation((bytes, { central }) => bytes.writeUInt32LE(0xa1ff0000, central + 38))), /symbolic links/u);
  assert.throws(() => readZipXml(bufferOf(makeZip([{ name: Buffer.from([0xff, 0xfe]), text: TEXT }]))), /Invalid UTF-8 ZIP/u);
  assert.throws(() => readZipXml(bufferOf(makeZip([{ name: 'ppt/café.xml', text: TEXT, flags: 0 }]))), /legacy ZIP filename encoding/u);
});

test('validates local/central signatures, names, flags, methods, sizes and CRC fields', () => {
  const changes = [
    [(bytes, p) => bytes.writeUInt32LE(0, p.central), /central-directory entry signature/u],
    [(bytes, p) => bytes.writeUInt32LE(0, p.local), /not a ZIP-based|local-header signature/u],
    [(bytes, p) => bytes.writeUInt16LE(0, p.local + 6), /headers disagree/u],
    [(bytes, p) => bytes.writeUInt16LE(0, p.local + 8), /headers disagree/u],
    [(bytes, p) => bytes.writeUInt16LE(1, p.local + 26), /part names do not match/u],
    [(bytes, p) => { bytes[p.local + 30] ^= 1; }, /part names do not match/u],
    [(bytes, p) => bytes.writeUInt32LE(0, p.local + 14), /CRC\/size fields do not match/u],
    [(bytes, p) => bytes.writeUInt32LE(0, p.local + 18), /CRC\/size fields do not match/u],
    [(bytes, p) => bytes.writeUInt32LE(0, p.local + 22), /CRC\/size fields do not match/u],
    [(bytes, p) => bytes.writeUInt32LE(0xffffffff, p.local + 22), /CRC\/size fields do not match/u],
  ];
  for (const [change, message] of changes) assert.throws(() => readZipXml(mutation(change)), message);
});

test('checks central/local bounds before accessing fields', () => {
  const changes = [
    (bytes, p) => bytes.writeUInt16LE(65535, p.central + 28),
    (bytes, p) => bytes.writeUInt16LE(65535, p.central + 30),
    (bytes, p) => bytes.writeUInt16LE(65535, p.central + 32),
    (bytes, p) => bytes.writeUInt32LE(p.central - 1, p.central + 42),
    (bytes, p) => bytes.writeUInt16LE(65535, p.local + 28),
    (bytes, p) => {
      bytes.writeUInt32LE(0xfffffffe, p.central + 20);
      bytes.writeUInt32LE(0xfffffffe, p.local + 18);
    },
  ];
  for (const change of changes) assert.throws(() => readZipXml(mutation(change)), /truncated or out of bounds/u);
});

test('validates extra field lengths in both header locations', () => {
  for (const bytes of [Buffer.from([1]), Buffer.from([0xfe, 0xca, 10, 0, 1])]) {
    for (const key of ['localExtra', 'centralExtra']) {
      assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, [key]: bytes }]))), /extra field.*truncated or out of bounds/u);
    }
  }
});

test('detects overlapping entries even when each header individually matches', () => {
  const inner = makeZip([{ name: 'b.xml', text: '<b/>', method: 0 }]);
  const innerEnd = inner.readUInt32LE(inner.length - 6);
  const innerLocal = inner.subarray(0, innerEnd);
  const outer = makeZip([{ name: 'a.xml', data: innerLocal, method: 0 }, { name: 'b.xml', text: '<b/>', method: 0 }]);
  const { central, start } = locations(outer);
  const secondCentral = central + 46 + outer.readUInt16LE(central + 28);
  outer.writeUInt32LE(start, secondCentral + 42);
  assert.throws(() => readZipXml(bufferOf(outer)), /Overlapping ZIP entries/u);
});

test('rejects corrupt or missing data descriptors', () => {
  for (const descriptor of ['signed', 'unsigned']) {
    assert.throws(() => readZipXml(mutation((bytes, { central, start }) => {
      bytes[start + bytes.readUInt32LE(central + 20) + (descriptor === 'signed' ? 4 : 0)] ^= 1;
    }, [{ name: PART, text: TEXT, descriptor }])), /data descriptor/u);
  }
});

test('rejects inconsistent stored-entry sizes before extraction', () => {
  assert.throws(() => readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, method: 0, size: 2 }]))), /compressed and uncompressed sizes differ/u);
});

test('validates selected-part CRC32 for both compression methods', async () => {
  for (const method of [0, 8]) {
    const zip = readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, method, crc: 0x12345678 }])));
    await assert.rejects(zip.read(PART), /CRC32 mismatch/u);
  }
  const zip = readZipXml(mutation((bytes, { start }) => { bytes[start] ^= 1; }, [{ name: PART, text: TEXT, method: 0 }]));
  await assert.rejects(zip.read(PART), /CRC32 mismatch/u);
});

test('does not decompress or CRC-check unselected media, embedded files or unrelated XML', async () => {
  const zip = readZipXml(bufferOf(makeZip([
    { name: PART, text: TEXT },
    { name: 'ppt/media/image1.png', compressed: Buffer.from('bad deflate'), size: 0xfffffffe, crc: 123 },
    { name: 'ppt/embeddings/object.xml', compressed: Buffer.from('bad deflate'), size: 0xfffffffe, crc: 123 },
    { name: 'ppt/theme/theme1.xml', compressed: Buffer.from('bad deflate'), size: 0xfffffffe, crc: 123 },
  ])));
  assert.equal(await zip.read(PART), TEXT);
  await assert.rejects(zip.read('ppt/media/image1.png'), /never extracted/u);
  await assert.rejects(zip.read('ppt/embeddings/object.xml'), /never extracted/u);
});

test('missing or unsafe selected XML parts fail explicitly', async () => {
  const zip = readZipXml(bufferOf(makeZip()));
  await assert.rejects(zip.read('ppt/missing.xml'), /Missing required PowerPoint XML part/u);
  await assert.rejects(zip.read('../slide.xml'), /path traversal/u);
  await assert.rejects(zip.read('ppt/slide.bin'), /Only selected XML/u);
});

test('checks the declared 2 MB XML part limit before starting decompression', async () => {
  const zip = readZipXml(bufferOf(makeZip([{ name: PART, compressed: Buffer.from('invalid'), size: 2 * MB + 1 }])));
  await assert.rejects(zip.read(PART), /2 MB limit/u);
});

test('accepts an XML part exactly 2 MB without truncation', async () => {
  const text = `<x>${'a'.repeat(2 * MB - 7)}</x>`;
  const zip = readZipXml(bufferOf(makeZip([{ name: PART, text }])));
  assert.equal((await zip.read(PART)).length, 2 * MB);
  assert.equal(await zip.read(PART), text);
});

test('rejects understated deflate sizes during decompression rather than materializing a bomb', async () => {
  const compressed = deflateRawSync(Buffer.alloc(8 * MB, 65));
  for (const size of [0, 10, 2 * MB]) {
    const zip = readZipXml(bufferOf(makeZip([{ name: PART, compressed, size, crc: 0 }])));
    await assert.rejects(zip.read(PART), /exceeds.*(?:declared size|2 MB limit)/u);
  }
});

test('rejects overstated sizes, broken deflate and truncated streams', async () => {
  const compressed = deflateRawSync(Buffer.from(TEXT));
  const entries = [
    { name: PART, text: TEXT, size: Buffer.byteLength(TEXT) + 1 },
    { name: PART, compressed: Buffer.from([0xff, 0xff, 0xff]), size: 1 },
    { name: PART, compressed: compressed.subarray(0, -1), size: Buffer.byteLength(TEXT) },
  ];
  for (const item of entries) await assert.rejects(readZipXml(bufferOf(makeZip([item]))).read(PART), /size mismatch|Unable to decompress/u);
});

test('enforces the 24 MB cumulative XML limit, including concurrent reads, without double-counting cached parts', async () => {
  const data = Buffer.alloc(2 * MB, 65);
  const compressed = deflateRawSync(data);
  const crc = crc32(data);
  const items = Array.from({ length: 13 }, (_, index) => ({ name: `parts/${index}.xml`, compressed, size: data.length, crc }));
  const zip = readZipXml(bufferOf(makeZip(items)));
  const requests = items.slice(0, 12).map((item) => zip.read(item.name));
  const repeated = zip.read(items[0].name);
  await assert.rejects(zip.read(items[12].name), /24 MB total extracted XML limit/u);
  const texts = await Promise.all(requests);
  assert.equal(texts.reduce((sum, text) => sum + text.length, 0), 24 * MB);
  assert.equal(await repeated, texts[0]);
  assert.equal(await zip.read(items[11].name), texts[11]);
});

test('a failed extraction stays failed on subsequent reads', async () => {
  const zip = readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, crc: 0 }])));
  await assert.rejects(zip.read(PART), /CRC32/u);
  await assert.rejects(zip.read(PART), /CRC32/u);
});

test('reports missing native deflate-raw support without using a Node fallback', async (t) => {
  t.mock.method(globalThis, 'DecompressionStream', function () { throw new Error('unsupported'); });
  await assert.rejects(readZipXml(bufferOf(makeZip())).read(PART), /DecompressionStream.*deflate-raw.*Microsoft Edge/u);
  assert.equal(await readZipXml(bufferOf(makeZip([{ name: PART, text: TEXT, method: 0 }]))).read(PART), TEXT);
});

test('checks oversized chunks from the native inflater and stops the input stream', async (t) => {
  let calls = 0;
  let maximumInput = 0;
  t.mock.method(globalThis, 'DecompressionStream', function (format) {
    assert.equal(format, 'deflate-raw');
    return new TransformStream({
      transform(chunk, controller) {
        calls++;
        maximumInput = Math.max(maximumInput, chunk.length);
        controller.enqueue(new Uint8Array(2 * MB + 1));
      },
    });
  });
  const zip = readZipXml(bufferOf(makeZip([{ name: PART, compressed: Buffer.alloc(MB), size: 2 * MB }])));
  await assert.rejects(zip.read(PART), /2 MB limit/u);
  assert.ok(maximumInput <= 1024);
  assert.ok(calls <= 2, 'cancellation prevents reading the rest of the compressed payload');
});

test('file-name boundary rejects legacy, macro-enabled, missing extensions and paths', async () => {
  for (const name of ['old.ppt', 'old.PPT']) await assert.rejects(readPptx(new ArrayBuffer(0), name), /Legacy \.ppt.*Save/u);
  for (const name of ['macros.pptm', 'macros.PPTM']) await assert.rejects(readPptx(new ArrayBuffer(0), name), /Macro-enabled \.pptm/u);
  for (const name of ['deck.zip', 'deck.pptx.exe', 'deck.pptx ', '.pptx', '   .pptx', 'deck']) await assert.rejects(readPptx(new ArrayBuffer(0), name), /Choose a PowerPoint \.pptx/u);
  for (const name of [null, 1, {}, '', '../deck.pptx', 'C:\\deck.pptx', 'bad\u0000.pptx']) await assert.rejects(readPptx(new ArrayBuffer(0), name), /file name, not a path/u);
});

test('readPptx remains async and explains its browser DOMParser requirement in Node', async () => {
  for (const name of [undefined, '研究.PPTX']) {
    const result = name === undefined ? readPptx(bufferOf(fixture())) : readPptx(bufferOf(fixture()), name);
    assert.ok(result instanceof Promise);
    await assert.rejects(result, /DOMParser.*Microsoft Edge/u);
  }
});

test('readImage extracts image media bytes and rejects non-image parts', async () => {
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const zip = readZipXml(bufferOf(makeZip([{ name: 'ppt/media/image1.png', data: pngBytes, method: 0 }])));
  const extracted = await zip.readImage('ppt/media/image1.png');
  assert.ok(extracted instanceof Uint8Array);
  assert.equal(extracted.length, pngBytes.length);
  for (let i = 0; i < pngBytes.length; i++) assert.equal(extracted[i], pngBytes[i]);
  await assert.rejects(zip.readImage('ppt/media/notes.txt'), /non-image media part|Unsupported/i);
  await assert.rejects(zip.readImage('ppt/media/missing.png'), /Missing image media part/i);
});

test('readTextDeck builds heading-based sections', () => {
  const input = '# Title\nIntro line\n## Section two\nPoint A\nPoint B\n### Section three\nLast point';
  const result = readTextDeck(input, 'notes.md');
  assert.equal(result.sourceName, 'notes.md');
  assert.equal(result.title, 'Title');
  assert.equal(result.sections.length, 3);
  assert.equal(result.sections[0].title, 'Title');
  assert.deepEqual(result.sections[0].points, ['Intro line']);
  assert.equal(result.sections[1].title, 'Section two');
  assert.deepEqual(result.sections[1].points, ['Point A', 'Point B']);
  assert.equal(result.sections[2].title, 'Section three');
  assert.deepEqual(result.sections[2].points, ['Last point']);
});

test('readTextDeck builds plain paragraphs when there are no headings', () => {
  const input = 'First paragraph line.\n\nSecond paragraph line.\n\nThird paragraph line.';
  const result = readTextDeck(input, 'notes.txt');
  assert.equal(result.sections.length, 3);
  assert.equal(result.title, 'notes');
  for (let i = 0; i < 3; i++) {
    assert.equal(result.sections[i].title, `Section ${i + 1}`);
    assert.equal(result.sections[i].points.length, 1);
  }
  assert.equal(result.sections[0].points[0], 'First paragraph line.');
});

test('readTextDeck rejects more than 100 sections', () => {
  const input = Array.from({ length: 101 }, (_, i) => `# Heading ${i + 1}`).join('\n');
  assert.throws(() => readTextDeck(input, 'notes.md'), /1-100 sections/);
});

test('readTextDeck requires at least one section or paragraph', () => {
  assert.throws(() => readTextDeck('   \n\n   ', 'notes.md'), /at least one section or paragraph/);
});

function makeSimplePdf(text) {
  const content = Buffer.from(`BT /F1 12 Tf 100 700 Td (${text}) Tj ET`);
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content.toString('latin1')}\nendstream\nendobj`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  for (const o of objects) pdf += o + '\n';
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n0\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

test('readPdf extracts text from a simple uncompressed PDF', async () => {
  const buf = makeSimplePdf('Hello PDF world');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'simple.pdf');
  assert.equal(result.sections.length, 1);
  assert.match(result.sections[0].points.join(' '), /Hello PDF world/);
});

test('readPdf applies a ToUnicode CMap to hex-encoded text', async () => {
  const cmap = 'begincmap\n1 beginbfrange\n<0041> <0041> <005A>\nendbfrange\nendcmap';
  const content = 'BT /F1 12 Tf 100 700 Td <0041> Tj ET';
  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj');
  objects.push('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj');
  objects.push(`4 0 obj\n<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream\nendobj`);
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>\nendobj');
  objects.push(`6 0 obj\n<< /Length ${Buffer.byteLength(cmap)} >>\nstream\n${cmap}\nendstream\nendobj`);
  let pdf = '%PDF-1.4\n';
  for (const o of objects) pdf += o + '\n';
  pdf += 'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n';
  const buf = Buffer.from(pdf, 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'cmap.pdf');
  assert.match(result.sections[0].points.join(' '), /Z/);
});

function makeFlatePdf(text) {
  const content = Buffer.from(`BT /F1 12 Tf 100 700 Td (${text}) Tj ET`, 'latin1');
  const compressed = deflateSync(content);
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
    `4 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n${compressed.toString('latin1')}\nendstream\nendobj`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  for (const o of objects) pdf += o + '\n';
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

test('readPdf extracts text from a FlateDecode PDF', async () => {
  const buf = makeFlatePdf('FlateDecode text here');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'flate.pdf');
  assert.equal(result.sections.length, 1);
  assert.match(result.sections[0].points.join(' '), /FlateDecode text here/);
});

test('readPdf extracts text from a multi-page FlateDecode PDF', async () => {
  const c1 = deflateSync(Buffer.from('BT /F1 12 Tf 100 700 Td (First page) Tj ET', 'latin1'));
  const c2 = deflateSync(Buffer.from('BT /F1 12 Tf 100 700 Td (Second page) Tj ET', 'latin1'));
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj',
    `5 0 obj\n<< /Length ${c1.length} /Filter /FlateDecode >>\nstream\n${c1.toString('latin1')}\nendstream\nendobj`,
    `6 0 obj\n<< /Length ${c2.length} /Filter /FlateDecode >>\nstream\n${c2.toString('latin1')}\nendstream\nendobj`,
    '7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  for (const o of objects) pdf += o + '\n';
  pdf += 'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n';
  const buf = Buffer.from(pdf, 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'multi.pdf');
  assert.equal(result.sections.length, 2);
  const all = result.sections.map((s) => s.title + ' ' + s.points.join(' ')).join(' ');
  assert.match(all, /First page/);
  assert.match(all, /Second page/);
});

test('readPdf extracts text containing escaped parentheses', async () => {
  const content = 'BT /F1 12 Tf 100 700 Td (Hello \\(world\\) test) Tj ET';
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
    `4 0 obj\n<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream\nendobj`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  for (const o of objects) pdf += o + '\n';
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n';
  const buf = Buffer.from(pdf, 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'escape.pdf');
  const all = result.sections.map((s) => s.title + ' ' + s.points.join(' ')).join(' ');
  assert.match(all, /Hello \(world\) test/);
});

test('readPdf preserves a T* line break as a separate line', async () => {
  const content = 'BT /F1 12 Tf 100 700 Td (Line one) Tj T* (Line two) Tj ET';
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
    `4 0 obj\n<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream\nendobj`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  for (const o of objects) pdf += o + '\n';
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n';
  const buf = Buffer.from(pdf, 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'tstar.pdf');
  assert.equal(result.sections[0].title, 'Line one');
  assert.match(result.sections[0].points.join(' '), /Line two/);
});

test('readPdf uses the first parenthesized string as title when no streams are found', async () => {
  const pdf = '%PDF-1.4\n(Hello fallback title) (more text here)\n%%EOF\n';
  const buf = Buffer.from(pdf, 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const result = await readPdf(ab, 'fallback.pdf');
  assert.equal(result.sections[0].title, 'Hello fallback title');
  assert.match(result.sections[0].points.join(' '), /more text here/);
});
