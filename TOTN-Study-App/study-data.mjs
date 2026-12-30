export const STUDY_LIMITS = Object.freeze({ fileSize: 25 * 1024 * 1024, sections: 100, title: 3000, points: 400, point: 12000, notes: 12000, explanation: 8000, sectionText: 24000, text: 350000 });
export const DEFAULT_STUDY_SETTINGS = Object.freeze({ includeNotes: true, includeQuestions: true, fontSize: 'comfortable' });

function text(value, label, maximum, required = false) {
  if (typeof value !== 'string' || value.length > maximum || (required && !value.trim())) throw new Error(`${label} must ${required ? 'contain text and ' : ''}be ${maximum.toLocaleString()} characters or fewer.`);
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
}

function warnings(value, label) {
  if (!Array.isArray(value) || value.length > 30) throw new Error(`${label} has an invalid list of warnings.`);
  return value.map(item => text(item, label, 2000, true));
}

export function validateStudyGuide(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a valid TOTN study guide.');
  const title = text(value.title, 'The guide title', STUDY_LIMITS.title, true);
  const sourceName = text(value.sourceName, 'The source filename', 260, true);
  if (!Array.isArray(value.sections) || !value.sections.length || value.sections.length > STUDY_LIMITS.sections) throw new Error('A study guide must contain 1–100 slide sections.');
  const settings = value.settings;
  if (!settings || typeof settings.includeNotes !== 'boolean' || typeof settings.includeQuestions !== 'boolean' || !['comfortable', 'large'].includes(settings.fontSize)) throw new Error('Choose valid study-guide reading options.');
  const sourceWarnings = warnings(value.warnings, 'The guide');
  let total = title.length + sourceName.length + sourceWarnings.join('').length;
  const sections = value.sections.map((section, index) => {
    if (!section || !Number.isInteger(section.slideNumber) || section.slideNumber < 1 || section.slideNumber > 100 || typeof section.hidden !== 'boolean') throw new Error(`Section ${index + 1} has invalid slide information.`);
    const heading = text(section.title, `Section ${index + 1}'s heading`, STUDY_LIMITS.title, true);
    if (!Array.isArray(section.points) || section.points.length > STUDY_LIMITS.points) throw new Error(`Section ${index + 1} can have up to 400 text paragraphs.`);
    const points = section.points.map(point => text(point, `Section ${index + 1}'s text`, STUDY_LIMITS.point)).filter(Boolean);
    const speakerNotes = text(section.speakerNotes, `Section ${index + 1}'s speaker notes`, STUDY_LIMITS.notes);
    const explanation = text(section.explanation, `Section ${index + 1}'s explanation`, STUDY_LIMITS.explanation);
    let explanationAi = null;
    if (section.explanationAi != null) {
      if (typeof section.explanationAi !== 'object' || Array.isArray(section.explanationAi)) throw new Error(`Section ${index + 1} has invalid AI attribution.`);
      const model = text(section.explanationAi.model, `Section ${index + 1}'s AI model`, 200, true);
      const generationId = section.explanationAi.generationId == null ? null
        : text(section.explanationAi.generationId, `Section ${index + 1}'s AI generation receipt`, 100, true);
      if (generationId && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(generationId)) {
        throw new Error(`Section ${index + 1} has an invalid AI generation receipt.`);
      }
      if (explanation) explanationAi = { model, ...(generationId ? { generationId } : {}) };
    }
    const sectionWarnings = warnings(section.warnings, `Section ${index + 1}`);
    const length = heading.length + points.join('').length + speakerNotes.length + explanation.length;
    if (length > STUDY_LIMITS.sectionText) throw new Error(`Section ${index + 1} is too long. Keep it under 24,000 characters, including notes and your explanation.`);
    total += length + sectionWarnings.join('').length + (explanationAi?.model.length || 0) + (explanationAi?.generationId?.length || 0);
    return { id: `source-slide-${index + 1}`, slideNumber: section.slideNumber, title: heading, points, speakerNotes, explanation, explanationAi, warnings: sectionWarnings, hidden: section.hidden };
  });
  if (total > STUDY_LIMITS.text) throw new Error('This guide is too long. Split it into smaller presentations, with up to 350,000 characters each.');
  return { title, sourceName, sections, warnings: sourceWarnings, settings: { includeNotes: settings.includeNotes, includeQuestions: settings.includeQuestions, fontSize: settings.fontSize } };
}

export function readStudyProject(value) {
  if (!value || value.format !== 'totn-study-guide' || value.version !== 1) throw new Error('Choose a .totn-study.json guide saved by TOTN.');
  return validateStudyGuide(value.guide);
}

export function studyWordCount(guide) {
  return guide.sections.reduce((total, section) => {
    const text = [section.title, ...section.points, section.explanation, guide.settings.includeNotes ? section.speakerNotes : ''].join(' ').trim();
    return total + (text ? text.split(/\s+/).length : 0);
  }, 0);
}
