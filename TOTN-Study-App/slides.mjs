export const LIMITS = Object.freeze({ notes: 24000, slides: 12, title: 100, bullets: 7, bullet: 260, speakerNotes: 12000 });

export const THEMES = Object.freeze({
  scholar: { name: 'Scholar', background: '#F1EEFA', foreground: '#29243B', accent: '#7760CF' },
  paper: { name: 'Paper', background: '#F8F4EA', foreground: '#37372F', accent: '#8B6840' },
  midnight: { name: 'Midnight', background: '#202A3B', foreground: '#F4F5F9', accent: '#C8BAFA' },
});

export const EXAMPLES = Object.freeze({
  biology: {
    title: 'How photosynthesis works',
    notes: '# How photosynthesis works\n\n## The big idea\nPhotosynthesis is the process plants use to convert light energy into chemical energy.\nPlants use carbon dioxide and water to make glucose and release oxygen.\n\n## Where it happens\nPhotosynthesis takes place in chloroplasts, which contain chlorophyll.\nChlorophyll absorbs light, mainly in the blue and red parts of the spectrum.\n\n## Two connected stages\nThe light-dependent reactions occur in the thylakoid membranes.\nThese reactions use light energy to produce ATP and NADPH, and release oxygen from water.\nThe Calvin cycle takes place in the stroma. It uses ATP and NADPH to help fix carbon dioxide into sugars.\n\n## Why it matters\nPhotosynthesis supports most food chains by producing organic matter.\nIt releases oxygen needed by many living organisms and removes carbon dioxide from the atmosphere.',
  },
  research: {
    title: 'A guide to research methods',
    notes: '# A guide to research methods\n\n## Start with a question\nA research question defines what a study aims to investigate.\nA useful question is focused, feasible, and relevant to the topic.\n\n## Qualitative research\nQualitative research explores experiences, meanings, and perspectives.\nCommon methods include interviews, observations, and focus groups.\n\n## Quantitative research\nQuantitative research collects numerical data to describe patterns or test hypotheses.\nCommon methods include structured surveys and experiments.\n\n## Evaluate the evidence\nConsider the sample size, how participants were selected, and possible sources of bias.\nCorrelation alone does not establish causation.\n\n## Research ethics\nObtain informed consent and protect participants’ privacy.\nParticipation should be voluntary, and participants should understand how their data will be used.',
  },
});

const clean = value => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
const stripBullet = value => value.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, '');

function wrapText(text, length) {
  const words = text.split(/\s+/);
  const chunks = [];
  let current = '';
  for (const word of words) {
    if (word.length > length) throw new Error('One word or link is too long to fit on a slide. Shorten it before continuing.');
    if (current && current.length + word.length + 1 > length) {
      chunks.push(current);
      current = word;
    } else current += (current ? ' ' : '') + word;
  }
  if (current) chunks.push(current);
  return chunks;
}

function pointsFrom(text) {
  const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
  return text.split('\n').flatMap(line => {
    const value = stripBullet(line).trim();
    if (!value) return [];
    return [...segmenter.segment(value)].flatMap(part => wrapText(part.segment.trim(), 220));
  });
}

export function generateDeck({ notes, title = '', theme = 'scholar', slideLimit = 12 }) {
  if (typeof notes !== 'string' || clean(notes).length < 40) throw new Error('Add at least 40 characters of notes so there is enough to organise.');
  if (notes.length > LIMITS.notes) throw new Error('These notes are too long. Please use 24,000 characters or fewer.');
  if (typeof title !== 'string' || title.length > LIMITS.title) throw new Error('Keep the presentation title to 100 characters or fewer.');
  if (!Object.hasOwn(THEMES, theme)) throw new Error('Choose one of the available themes.');
  if (![5, 8, 12].includes(slideLimit)) throw new Error('Choose a valid slide limit.');
  const lines = clean(notes).replace(/\r\n?/g, '\n').split('\n');
  const first = lines.find(line => line.trim())?.trim() || '';
  const inferred = first.replace(/^#{1,6}\s+/, '').replace(/:$/, '');
  const deckTitle = clean(title) || (inferred.length <= 90 ? inferred : 'Study notes');
  const sections = [];
  let section = { title: 'The key ideas', lines: [] };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    const isLabel = !heading && line.endsWith(':') && line.length <= 80 && !/^[-*•]/.test(line);
    const isFirstTitle = index === lines.findIndex(value => value.trim()) && inferred === deckTitle && (heading || line.length <= 90);
    if (isFirstTitle) continue;
    if (heading || isLabel) {
      const headingTitle = (heading ? heading[1] : line.slice(0, -1)).trim();
      if (headingTitle.length > LIMITS.title) throw new Error('A heading is too long for a slide title. Shorten headings to 100 characters or fewer.');
      if (section.lines.length) sections.push(section);
      section = { title: headingTitle, lines: [] };
    } else section.lines.push(line);
  }
  if (section.lines.length) sections.push(section);
  const content = sections.flatMap(item => {
    const points = pointsFrom(item.lines.join('\n'));
    const slides = [];
    for (let index = 0; index < points.length; index += 4) {
      const bullets = points.slice(index, index + 4);
      slides.push({ kind: 'content', title: index ? `${item.title.slice(0, 88)} (continued)` : item.title, bullets, notes: bullets.join('\n\n') });
    }
    return slides;
  });
  if (!content.length) throw new Error('Add a few facts or sentences underneath your headings.');
  if (content.length + 1 > slideLimit) {
    throw new Error(`Your notes need ${content.length + 1} slides without dropping content. ${slideLimit < 12 && content.length < 12 ? 'Choose a higher slide limit' : 'Shorten your notes or split them into two presentations'} and try again.`);
  }
  return validateDeck({
    title: deckTitle, theme,
    slides: [{ kind: 'title', title: deckTitle, bullets: ['A presentation from your study notes'], notes: '' }, ...content].map((slide, index) => ({ ...slide, id: `slide-${index + 1}` })),
  });
}

export function validateDeck(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('This is not a valid TOTN presentation.');
  if (typeof value.title !== 'string' || !value.title.trim() || value.title.length > LIMITS.title) throw new Error('The presentation needs a title of 1–100 characters.');
  if (typeof value.theme !== 'string' || !Object.hasOwn(THEMES, value.theme)) throw new Error('This presentation has an unsupported theme.');
  if (!Array.isArray(value.slides) || value.slides.length < 1 || value.slides.length > LIMITS.slides) throw new Error('A presentation must contain 1–12 slides.');
  const ids = new Set();
  const slides = value.slides.map((slide, index) => {
    if (!slide || typeof slide !== 'object' || !['title', 'content'].includes(slide.kind)) throw new Error(`Slide ${index + 1} has an unsupported layout.`);
    if (typeof slide.title !== 'string' || !slide.title.trim() || slide.title.length > LIMITS.title) throw new Error(`Slide ${index + 1} needs a title of 1–100 characters.`);
    if (!Array.isArray(slide.bullets) || slide.bullets.length > LIMITS.bullets || slide.bullets.some(bullet => typeof bullet !== 'string' || bullet.length > LIMITS.bullet)) throw new Error(`Slide ${index + 1} can have up to 7 points, each no longer than 260 characters.`);
    if (typeof slide.notes !== 'string' || slide.notes.length > LIMITS.speakerNotes) throw new Error(`Slide ${index + 1} has invalid or overly long speaker notes.`);
    const id = typeof slide.id === 'string' && /^[a-zA-Z0-9-]{1,70}$/.test(slide.id) && !ids.has(slide.id) ? slide.id : `loaded-${index + 1}`;
    ids.add(id);
    return { id, kind: slide.kind, title: clean(slide.title), bullets: slide.bullets.map(bullet => clean(bullet).replace(/\s+/g, ' ')).filter(Boolean), notes: clean(slide.notes) };
  });
  return { title: clean(value.title), theme: value.theme, slides };
}
