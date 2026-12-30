import test from 'node:test';
import assert from 'node:assert/strict';
import { validateStudyGuide, readStudyProject, studyWordCount, DEFAULT_STUDY_SETTINGS } from './study-data.mjs';

const sample = () => ({ title: 'Cell energy', sourceName: 'Lecture.pptx', warnings: [], settings: { ...DEFAULT_STUDY_SETTINGS }, sections: [
  { id: 'untrusted id', slideNumber: 1, title: 'Photosynthesis', points: ['Plants convert light energy into chemical energy.', 'Chlorophyll absorbs light.'], speakerNotes: 'Compare inputs and outputs.', explanation: '', warnings: [], hidden: false },
  { id: 'second', slideNumber: 2, title: 'A diagram', points: [], speakerNotes: '', explanation: 'My reminder to check the labelled diagram.', warnings: ['Check this image in the original slides.'], hidden: true },
] });

test('study guides retain readable content, notes, warnings and hidden slides', () => {
  const data = sample();
  const result = validateStudyGuide(data);
  assert.equal(result.sections.length, 2);
  assert.equal(result.sections[0].id, 'source-slide-1');
  assert.deepEqual(result.sections[0].points, data.sections[0].points);
  assert.equal(result.sections[1].hidden, true);
  assert.deepEqual(result.settings, DEFAULT_STUDY_SETTINGS);
});

test('guide projects round-trip and do not accept slide projects', () => {
  const guide = validateStudyGuide(sample());
  assert.deepEqual(readStudyProject(JSON.parse(JSON.stringify({ format: 'totn-study-guide', version: 1, guide }))), guide);
  assert.throws(() => readStudyProject({ format: 'totn-project', version: 1 }), /totn-study/);
});

test('validation rejects malformed imports and prevents oversized content', () => {
  assert.throws(() => validateStudyGuide(null), /valid/);
  assert.throws(() => validateStudyGuide({ ...sample(), title: '' }), /title/);
  assert.throws(() => validateStudyGuide({ ...sample(), sections: [] }), /1–100/);
  assert.throws(() => validateStudyGuide({ ...sample(), sections: Array(101).fill(sample().sections[0]) }), /1–100/);
  assert.throws(() => validateStudyGuide({ ...sample(), settings: { ...DEFAULT_STUDY_SETTINGS, includeNotes: 'true' } }), /reading options/);
  assert.throws(() => validateStudyGuide({ ...sample(), warnings: ['a'.repeat(2001)] }), /2,000/);
  const guide = sample();
  guide.sections[0].points = [null];
  assert.throws(() => validateStudyGuide(guide), /text/);
  guide.sections[0].points = Array(401).fill('a');
  assert.throws(() => validateStudyGuide(guide), /400/);
});

test('limits reject oversized section text without silently dropping it', () => {
  const guide = sample();
  guide.sections[0].points = ['A'.repeat(12000), 'B'.repeat(12000)];
  assert.throws(() => validateStudyGuide(guide), /Section 1 is too long/);
});

test('AI attribution survives edits and portable backups without relabelling human explanations', () => {
  const guide = sample();
  guide.sections[1].explanationAi = { model: 'Qwen3-0.6B', ignored: 'not persisted' };
  const result = readStudyProject({ format: 'totn-study-guide', version: 1, guide });
  assert.deepEqual(result.sections[1].explanationAi, { model: 'Qwen3-0.6B' });
  assert.equal(result.sections[0].explanationAi, null);
  result.sections[1].explanation += ' My own correction.';
  assert.deepEqual(validateStudyGuide(result).sections[1].explanationAi, { model: 'Qwen3-0.6B' });
  result.sections[1].explanation = '';
  assert.equal(validateStudyGuide(result).sections[1].explanationAi, null);
});

test('AI generation receipts survive JSON backups while unknown attribution fields stay excluded', () => {
  const guide = sample();
  const generationId = '123e4567-e89b-42d3-a456-426614174000';
  guide.sections[1].explanationAi = { model: 'local-model', generationId, ignored: 'not persisted' };
  const roundTripped = readStudyProject(JSON.parse(JSON.stringify({ format: 'totn-study-guide', version: 1, guide })));
  assert.deepEqual(roundTripped.sections[1].explanationAi, { model: 'local-model', generationId });
  roundTripped.sections[1].explanation += ' Reviewed and corrected by the student.';
  assert.deepEqual(validateStudyGuide(roundTripped).sections[1].explanationAi, { model: 'local-model', generationId });
  guide.sections[1].explanationAi.generationId = 'forged';
  assert.throws(() => validateStudyGuide(guide), /generation receipt/);
});

test('invalid AI attribution is rejected rather than trusted from backups', () => {
  for (const value of ['ai', [], {}, { model: '' }, { model: 'x'.repeat(201) }]) {
    const guide = sample();
    guide.sections[1].explanationAi = value;
    assert.throws(() => validateStudyGuide(guide), /AI/);
  }
});

test('word count follows speaker-note settings and includes user explanations', () => {
  const guide = sample();
  const included = studyWordCount(guide);
  guide.settings.includeNotes = false;
  assert.equal(included - studyWordCount(guide), 4);
});

test('literal markup remains text and warnings cannot supply DOM identifiers', () => {
  const guide = sample();
  guide.title = '<script>alert(1)</script>';
  guide.sections[0].id = '"><img src=x onerror=alert(1)>';
  guide.sections[0].explanation = 'A & B < C\r\nKeep this example.\u0000';
  const result = validateStudyGuide(guide);
  assert.equal(result.title, guide.title);
  assert.equal(result.sections[0].id, 'source-slide-1');
  assert.equal(result.sections[0].explanation, 'A & B < C\nKeep this example.');
});
