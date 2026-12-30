import { Buffer } from 'node:buffer';
import { deflateRawSync } from 'node:zlib';

const NS = Object.freeze({
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  package: 'http://schemas.openxmlformats.org/package/2006/relationships',
  content: 'http://schemas.openxmlformats.org/package/2006/content-types',
});
const THEMES = Object.freeze({
  scholar: { name: 'Scholar', bg: 'F1EEFA', fg: '29243B', accent: '7760CF' },
  paper: { name: 'Paper', bg: 'F8F4EA', fg: '37372F', accent: '8B6840' },
  midnight: { name: 'Midnight', bg: '202A3B', fg: 'F4F5F9', accent: 'C8BAFA' },
});
const WIDTH = 12192000;
const HEIGHT = 6858000;
const FONT = 'Arial';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const PREFIXES = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;
const COLOR_MAP = '<p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/>';
const COLOR_OVERRIDE = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const emu = (inches) => Math.round(inches * 914400);

// XML 1.0 permits astral Unicode, but not lone surrogates or these controls.
function cleanText(text) {
  return text.replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '');
}

function escapeXml(text) {
  return cleanText(text).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[char]);
}

function validateDeck(deck) {
  if (!deck || typeof deck !== 'object' || Array.isArray(deck)) {
    throw new TypeError('deck must be an object.');
  }
  if (typeof deck.title !== 'string') throw new TypeError('deck.title must be a string.');
  if (typeof deck.theme !== 'string' || !Object.hasOwn(THEMES, deck.theme)) {
    throw new TypeError('deck.theme must be scholar, paper, or midnight.');
  }
  if (!Array.isArray(deck.slides) || deck.slides.length === 0) {
    throw new TypeError('deck.slides must be a non-empty array.');
  }
  // This exporter deliberately writes ordinary ZIP, not ZIP64.
  if (13 + deck.slides.length * 4 >= 65535) {
    throw new RangeError('Too many slides for a ZIP32 presentation.');
  }
  for (const [index, slide] of deck.slides.entries()) {
    const label = `deck.slides[${index}]`;
    if (!slide || typeof slide !== 'object' || Array.isArray(slide)) {
      throw new TypeError(`${label} must be an object.`);
    }
    for (const key of ['id', 'title', 'notes']) {
      if (typeof slide[key] !== 'string') throw new TypeError(`${label}.${key} must be a string.`);
    }
    if (slide.kind !== 'title' && slide.kind !== 'content') {
      throw new TypeError(`${label}.kind must be title or content.`);
    }
    if (!Array.isArray(slide.bullets)) throw new TypeError(`${label}.bullets must be an array.`);
    if (slide.bullets.length > 7) throw new RangeError(`${label} supports at most 7 bullets.`);
    for (const bullet of slide.bullets) {
      if (typeof bullet !== 'string') throw new TypeError(`${label}.bullets must contain strings.`);
      if (Array.from(bullet).length > 260) {
        throw new RangeError(`${label} supports at most 260 Unicode code points per bullet.`);
      }
    }
  }
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
  return crc >>> 0;
});

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xFF];
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function zip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let centralSize = 0;
  if (entries.length >= 65535) throw new RangeError('ZIP64 is not supported.');
  for (const [name, text] of entries) {
    const filename = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const compressed = deflateRawSync(data, { level: 6 });
    const crc = crc32(data);
    if (filename.length > 65535 || data.length >= 0xFFFFFFFF || compressed.length >= 0xFFFFFFFF) {
      throw new RangeError('An entry exceeds ZIP32 limits.');
    }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8; sizes are known, so no data descriptor.
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0x21, 12); // Stable DOS date: 1980-01-01.
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(offset, 42);
    localParts.push(local, filename, compressed);
    centralParts.push(central, filename);
    offset += local.length + filename.length + compressed.length;
    centralSize += central.length + filename.length;
    if (offset + centralSize >= 0xFFFFFFFF) throw new RangeError('The presentation exceeds ZIP32 limits.');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

function relationships(items) {
  return `${XML}<Relationships xmlns="${NS.package}">${items.map(([id, type, target]) =>
    `<Relationship Id="${id}" Type="${type.startsWith('http:') ? type : `${NS.r}/${type}`}" Target="${target}"/>`,
  ).join('')}</Relationships>`;
}

function fill(color) {
  return `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
}

function fontProperties(size, color, bold = false) {
  return `sz="${Math.round(size * 100)}" b="${bold ? 1 : 0}"`;
}

function fontElements(color) {
  return `${fill(color)}<a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface="${FONT}"/>`;
}

function run(text, size, color, bold = false) {
  return `<a:r><a:rPr ${fontProperties(size, color, bold)}>${fontElements(color)}</a:rPr><a:t xml:space="preserve">${escapeXml(text)}</a:t></a:r>`;
}

function paragraph(text, size, color, { bold = false, bullet = false, accent = color, align = 'l', after = 0, field } = {}) {
  const props = `${fontProperties(size, color, bold)}`;
  const bulletProps = bullet
    ? `<a:buClr><a:srgbClr val="${accent}"/></a:buClr><a:buSzPct val="80000"/><a:buFont typeface="${FONT}"/><a:buChar char="&#x2022;"/>`
    : '<a:buNone/>';
  const contents = field
    ? `<a:fld id="${field}" type="slidenum"><a:rPr ${props}>${fontElements(color)}</a:rPr><a:t>${escapeXml(text)}</a:t></a:fld>`
    : cleanText(text).split('\n').map((line) => run(line, size, color, bold)).join('<a:br/>');
  return `<a:p><a:pPr algn="${align}"${bullet ? ` lvl="0" marL="${emu(0.27)}" indent="-${emu(0.22)}"` : ''}><a:lnSpc><a:spcPct val="112000"/></a:lnSpc><a:spcAft><a:spcPts val="${Math.round(after * 100)}"/></a:spcAft>${bulletProps}<a:defRPr ${props}>${fontElements(color)}</a:defRPr></a:pPr>${contents}<a:endParaRPr ${props}/></a:p>`;
}

function transform(x, y, w, h) {
  return `<a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;
}

function textBox(id, name, box, paragraphs, { placeholder = '', anchor = 't' } = {}) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr><p:spPr>${transform(...box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

function rectangle(id, name, box, color, alpha = 100000) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${transform(...box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"><a:alpha val="${alpha}"/></a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}

function shapeTree(shapes = '') {
  return `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`;
}

function background(color) {
  return `<p:bg><p:bgPr>${fill(color)}<a:effectLst/></p:bgPr></p:bg>`;
}

// Conservative, font-independent estimates; Office may shrink further using normAutofit.
function glyphWidth(char) {
  if (/\p{Mark}/u.test(char)) return 0;
  if (char === '\t') return 1.4;
  if (/\s/u.test(char)) return 0.35;
  if (/[ilI.,:;'!|]/u.test(char)) return 0.3;
  if (/[MW@#%]/u.test(char)) return 0.95;
  return char.codePointAt(0) > 0x2E7F ? 1.05 : 0.62;
}

function estimatedLines(text, size, widthPoints) {
  let lines = 1;
  let used = 0;
  // Reserve a little width for word wrapping without a platform font dependency.
  const available = Math.max(1, widthPoints * 0.88);
  for (const char of cleanText(text)) {
    if (char === '\n') { lines++; used = 0; continue; }
    const width = glyphWidth(char) * size;
    if (used > 0 && used + width > available) { lines++; used = 0; }
    used += width;
  }
  return lines;
}

function fittingFont(texts, widthInches, heightInches, maximum, minimum, after = 0) {
  for (let size = maximum; size >= minimum; size -= 0.5) {
    const points = texts.reduce((total, text) => total + estimatedLines(text, size, widthInches * 72) * size * 1.12 + after, 0);
    if (points <= heightInches * 72) return size;
  }
  return minimum;
}

function slideXml(deck, slide, index, theme) {
  const isCover = slide.kind === 'title';
  const hasBullets = slide.bullets.length > 0;
  const centeredCover = isCover && !hasBullets;
  const denseCover = isCover && (slide.bullets.length > 4 || slide.bullets.join('').length > 900);
  const roomyCover = isCover && !denseCover;
  const titleBox = centeredCover ? [0.96, 2.0, 11.4, 2.65] : [0.96, 0.96, 11.4, roomyCover ? 1.36 : 0.93];
  const titleSize = fittingFont([slide.title], titleBox[2], titleBox[3], centeredCover ? 52 : isCover ? 40 : 32, 18);
  let shapes = rectangle(2, 'Accent', [0.96, centeredCover ? 1.59 : 0.66, 0.55, 0.055], theme.accent);
  shapes += textBox(3, 'Slide title', titleBox, paragraph(slide.title, titleSize, theme.fg, { bold: true }), { anchor: centeredCover ? 'ctr' : 't' });
  if (hasBullets) {
    const top = roomyCover ? 2.57 : 2.05;
    const height = 6.38 - top;
    const after = slide.bullets.length > 4 ? 4 : 12;
    const size = fittingFont(slide.bullets, 11.1, height, isCover ? 23 : 25, 9, after);
    const paragraphs = slide.bullets.map((bullet, i) => paragraph(bullet, size, theme.fg, {
      bullet: true, accent: theme.accent, after: i === slide.bullets.length - 1 ? 0 : after,
    })).join('');
    shapes += textBox(4, 'Bullet content', [0.99, top, 11.37, height], paragraphs);
  }
  shapes += rectangle(5, 'Footer rule', [0.96, 6.73, 11.4, 0.009], theme.accent, 25000);
  shapes += textBox(6, 'Deck title footer', [0.96, 6.94, 10.52, 0.26], paragraph(deck.title, 9, theme.fg), { placeholder: '<p:ph type="ftr" idx="10"/>' });
  const field = `{00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}}`;
  shapes += textBox(7, 'Page number', [11.68, 6.91, 0.68, 0.3], paragraph(String(index + 1), 10, theme.accent, { align: 'r', field }));
  return `${XML}<p:sld ${PREFIXES}><p:cSld name="${escapeXml(slide.title).replace(/\n/g, '&#10;')}">${background(theme.bg)}${shapeTree(shapes)}</p:cSld>${COLOR_OVERRIDE}</p:sld>`;
}

function listStyle(size, color) {
  return `<a:lvl1pPr><a:defRPr ${fontProperties(size, color)}>${fontElements(color)}</a:defRPr></a:lvl1pPr>`;
}

function masterXml(theme) {
  return `${XML}<p:sldMaster ${PREFIXES}><p:cSld name="${theme.name}">${background(theme.bg)}${shapeTree()}</p:cSld>${COLOR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${listStyle(32, theme.fg)}</p:titleStyle><p:bodyStyle>${listStyle(25, theme.fg)}</p:bodyStyle><p:otherStyle>${listStyle(12, theme.fg)}</p:otherStyle></p:txStyles></p:sldMaster>`;
}

function themeXml(theme) {
  const colors = { dk1: theme.fg, lt1: theme.bg, dk2: theme.fg, lt2: theme.bg, accent1: theme.accent, accent2: theme.fg, accent3: theme.bg, accent4: theme.accent, accent5: theme.fg, accent6: theme.accent, hlink: theme.accent, folHlink: theme.fg };
  const fonts = `<a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface="${FONT}"/>`;
  const styleFill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const lines = [9525, 19050, 28575].map((width) => `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr">${styleFill}<a:prstDash val="solid"/></a:ln>`).join('');
  return `${XML}<a:theme xmlns:a="${NS.a}" name="${theme.name}"><a:themeElements><a:clrScheme name="${theme.name}">${Object.entries(colors).map(([key, color]) => `<a:${key}><a:srgbClr val="${color}"/></a:${key}>`).join('')}</a:clrScheme><a:fontScheme name="Arial"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme><a:fmtScheme name="${theme.name}"><a:fillStyleLst>${styleFill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${lines}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${styleFill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

function notesShapes(notes, color) {
  const image = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${transform(0.7, 0.6, 6.1, 3.43125)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>`;
  const paragraphs = cleanText(notes).split('\n').map((line) => paragraph(line, 12, color)).join('');
  return image + textBox(3, 'Speaker notes', [0.7, 4.35, 6.1, 5.0], paragraphs, { placeholder: '<p:ph type="body" idx="2"/>' });
}

function notesMasterXml(theme) {
  return `${XML}<p:notesMaster ${PREFIXES}><p:cSld name="Notes">${background(theme.bg)}${shapeTree(notesShapes('', theme.fg))}</p:cSld>${COLOR_MAP}<p:notesStyle>${listStyle(12, theme.fg)}</p:notesStyle></p:notesMaster>`;
}

function notesXml(slide, theme) {
  return `${XML}<p:notes ${PREFIXES}><p:cSld>${shapeTree(notesShapes(slide.notes, theme.fg))}</p:cSld>${COLOR_OVERRIDE}</p:notes>`;
}

function presentationXml(count) {
  const slides = Array.from({ length: count }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('');
  return `${XML}<p:presentation ${PREFIXES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${slides}</p:sldIdLst><p:sldSz cx="${WIDTH}" cy="${HEIGHT}" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle></p:presentation>`;
}

function coreProperties(deck) {
  return `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(deck.title)}</dc:title><cp:revision>1</cp:revision></cp:coreProperties>`;
}

function appProperties(deck) {
  const count = deck.slides.length;
  return `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Local notes-to-slides</Application><PresentationFormat>On-screen Show (16:9)</PresentationFormat><Slides>${count}</Slides><Notes>${count}</Notes><HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Slides</vt:lpstr></vt:variant><vt:variant><vt:i4>${count}</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="${count}" baseType="lpstr">${deck.slides.map((slide) => `<vt:lpstr>${escapeXml(slide.title)}</vt:lpstr>`).join('')}</vt:vector></TitlesOfParts><AppVersion>16.0000</AppVersion></Properties>`;
}

function contentTypes(count) {
  const presentation = 'application/vnd.openxmlformats-officedocument.presentationml';
  const overrides = [
    ['/ppt/presentation.xml', `${presentation}.presentation.main+xml`],
    ['/ppt/slideMasters/slideMaster1.xml', `${presentation}.slideMaster+xml`],
    ['/ppt/slideLayouts/slideLayout1.xml', `${presentation}.slideLayout+xml`],
    ['/ppt/notesMasters/notesMaster1.xml', `${presentation}.notesMaster+xml`],
    ['/ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'],
    ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'],
    ['/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml'],
  ];
  for (let i = 1; i <= count; i++) {
    overrides.push([`/ppt/slides/slide${i}.xml`, `${presentation}.slide+xml`]);
    overrides.push([`/ppt/notesSlides/notesSlide${i}.xml`, `${presentation}.notesSlide+xml`]);
  }
  return `${XML}<Types xmlns="${NS.content}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.map(([name, type]) => `<Override PartName="${name}" ContentType="${type}"/>`).join('')}</Types>`;
}

export function createPptx(deck) {
  validateDeck(deck);
  const theme = THEMES[deck.theme];
  const count = deck.slides.length;
  const entries = [
    ['[Content_Types].xml', contentTypes(count)],
    ['_rels/.rels', relationships([
      ['rId1', 'officeDocument', 'ppt/presentation.xml'],
      ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
      ['rId3', 'extended-properties', 'docProps/app.xml'],
    ])],
    ['docProps/core.xml', coreProperties(deck)],
    ['docProps/app.xml', appProperties(deck)],
    ['ppt/presentation.xml', presentationXml(count)],
    ['ppt/_rels/presentation.xml.rels', relationships([
      ['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ['rId2', 'notesMaster', 'notesMasters/notesMaster1.xml'],
      ...deck.slides.map((_, i) => [`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`]),
    ])],
    ['ppt/theme/theme1.xml', themeXml(theme)],
    ['ppt/slideMasters/slideMaster1.xml', masterXml(theme)],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', relationships([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rId2', 'theme', '../theme/theme1.xml'],
    ])],
    ['ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${PREFIXES} type="blank" preserve="1"><p:cSld name="Blank">${shapeTree()}</p:cSld>${COLOR_OVERRIDE}</p:sldLayout>`],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', relationships([
      ['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml'],
    ])],
    ['ppt/notesMasters/notesMaster1.xml', notesMasterXml(theme)],
    ['ppt/notesMasters/_rels/notesMaster1.xml.rels', relationships([
      ['rId1', 'theme', '../theme/theme1.xml'],
    ])],
  ];
  for (const [i, slide] of deck.slides.entries()) {
    const number = i + 1;
    entries.push(
      [`ppt/slides/slide${number}.xml`, slideXml(deck, slide, i, theme)],
      [`ppt/slides/_rels/slide${number}.xml.rels`, relationships([
        ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
        ['rId2', 'notesSlide', `../notesSlides/notesSlide${number}.xml`],
      ])],
      [`ppt/notesSlides/notesSlide${number}.xml`, notesXml(slide, theme)],
      [`ppt/notesSlides/_rels/notesSlide${number}.xml.rels`, relationships([
        ['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'],
        ['rId2', 'slide', `../slides/slide${number}.xml`],
      ])],
    );
  }
  return zip(entries);
}
