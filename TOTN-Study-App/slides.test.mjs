import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDeck, validateDeck, EXAMPLES, THEMES } from './slides.mjs';

const sample = () => generateDeck({ ...EXAMPLES.biology });

test('sample notes become a cover and four correctly titled content slides', () => {
  const deck = sample();
  assert.equal(deck.slides.length, 5);
  assert.equal(deck.title, 'How photosynthesis works');
  assert.equal(deck.slides[1].title, 'The big idea');
  assert.equal(deck.slides[4].title, 'Why it matters');
  assert.equal(deck.slides[1].bullets[0], 'Photosynthesis is the process plants use to convert light energy into chemical energy.');
  assert.ok(deck.slides[3].notes.includes('stroma'));
});

test('every sample fact is preserved in the resulting slide text', () => {
  const deck = sample();
  const output = deck.slides.flatMap(slide => slide.bullets).join(' ');
  for (const line of EXAMPLES.biology.notes.split('\n').filter(line => line && !line.startsWith('#'))) assert.ok(output.includes(line), line);
});

test('plain paragraphs and numbered points are supported without AI prose', () => {
  const text = '1. Water boils at 100 degrees Celsius at standard atmospheric pressure.\n2. Increasing altitude reduces atmospheric pressure.';
  const deck = generateDeck({ title: 'Water', notes: text });
  assert.equal(deck.slides[1].bullets.length, 2);
  assert.equal(deck.slides[1].bullets[0], 'Water boils at 100 degrees Celsius at standard atmospheric pressure.');
});

test('colon headings and Windows line endings are supported', () => {
  const deck = generateDeck({ notes: 'Ecology:\r\nA habitat is the place where an organism lives.\r\nCommunities:\r\nA community includes populations of different species living together.' });
  assert.equal(deck.title, 'Ecology');
  assert.ok(deck.slides.some(slide => slide.title === 'Communities'));
});

test('long sentences are wrapped without losing words', () => {
  const notes = 'This statement contains ' + 'important material '.repeat(35) + 'for class.';
  const deck = generateDeck({ title: 'Long notes', notes });
  const output = deck.slides.slice(1).flatMap(slide => slide.bullets);
  assert.ok(output.every(point => point.length <= 220));
  assert.equal(output.join(' '), notes);
});

test('slide limits never silently discard source content', () => {
  assert.throws(() => generateDeck({ ...EXAMPLES.research, slideLimit: 5 }), /need 6 slides/);
  assert.equal(generateDeck({ ...EXAMPLES.research, slideLimit: 8 }).slides.length, 6);
});

test('input boundaries reject empty, huge, invalid or heading-only inputs', () => {
  assert.throws(() => generateDeck({ notes: '' }), /at least 40/);
  assert.throws(() => generateDeck({ notes: 'a'.repeat(24001) }), /too long/);
  assert.throws(() => generateDeck({ ...EXAMPLES.biology, theme: '__proto__' }), /theme/);
  assert.throws(() => generateDeck({ ...EXAMPLES.biology, slideLimit: 99 }), /slide limit/);
  assert.throws(() => generateDeck({ notes: '# This is a heading without any body text at all' }), /underneath/);
  assert.throws(() => generateDeck({ notes: 'a'.repeat(300), title: 'Long word' }), /too long/);
});

test('all three themes are accepted', () => {
  for (const theme of Object.keys(THEMES)) assert.equal(generateDeck({ ...EXAMPLES.biology, theme }).theme, theme);
});

test('long headings fail clearly instead of losing their endings', () => {
  assert.throws(() => generateDeck({ title: 'Research notes', notes: `## ${'Important '.repeat(12)}\nHere is a body sentence with relevant information for class.` }), /heading is too long/);
});

test('imported presentation validation rejects dangerous shape and oversized slides', () => {
  assert.throws(() => validateDeck(null), /not a valid/);
  assert.throws(() => validateDeck({ ...sample(), theme: '__proto__' }), /theme/);
  const deck = sample();
  deck.slides[1].bullets = Array(8).fill('Too many points');
  assert.throws(() => validateDeck(deck), /up to 7/);
  deck.slides[1].bullets = ['a'.repeat(261)];
  assert.throws(() => validateDeck(deck), /260/);
  deck.slides[1].bullets = ['Valid point'];
  deck.slides[1].title = '';
  assert.throws(() => validateDeck(deck), /needs a title/);
});

test('validation strips XML control characters and preserves literal markup as text', () => {
  const deck = sample();
  deck.slides[1].title = '<script>alert(1)</script>';
  deck.slides[1].bullets = ['A & B < C\u0000'];
  const result = validateDeck(deck);
  assert.equal(result.slides[1].title, '<script>alert(1)</script>');
  assert.equal(result.slides[1].bullets[0], 'A & B < C');
});
