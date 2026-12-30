import { readPptx, readTextDeck, readPdf } from './pptx-import.mjs';
import { validateStudyGuide, readStudyProject, studyWordCount, STUDY_LIMITS } from './study-data.mjs';

const $ = id => document.getElementById(id);
const STORAGE_KEY = 'totn-study-guide-v1';
const PREFERRED_MODEL = 'Qwen3-4B-Instruct-2507';
const AI_REQUIRED_MESSAGE = 'Local AI is required. Open Library, load an installed model file, and wait until it is ready before importing or exporting.';
let guide = null;
let importing = false;
let exporting = false;
let editingIndex = null;
let editingDirty = false;
let workspaceDirty = false;
let storedWorkspace = null;
let saveTimer;
let toastTimer;
let aiStatus = { available: false, models: [], message: 'Checking AI…' };
let aiModel = '';
let aiChecking = false;
let aiCheck = null;
let aiRequest = null;
let aiCandidate = null;
let aiBatch = null;
let breakingDown = false;
let editingAi = null;
let chatRequest = null;
let chatMessages = [];
let pendingImport = null;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function error(message = '', id = 'study-error') {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function notify(message) {
  clearTimeout(toastTimer);
  $('study-toast').textContent = message;
  $('study-toast').hidden = false;
  toastTimer = setTimeout(() => { $('study-toast').hidden = true; }, 6500);
}

function automaticModel(models, activeModel) {
  const list = Array.isArray(models) ? models : [];
  // A supplied identity is authoritative even when it is empty or absent from the served list. Only a
  // legacy embedded response with no activeModel property may use the protected bundled-default fallback.
  if (activeModel !== undefined) return list.some(model => model?.name === activeModel) ? activeModel : '';
  const preferred = list.find(model => model?.name === PREFERRED_MODEL);
  return preferred ? PREFERRED_MODEL : '';
}

function applyAiStatus(next) {
  aiStatus = next;
  aiModel = automaticModel(aiStatus.models, aiStatus.activeModel);
  if (aiStatus.available && !aiModel) {
    aiStatus = { ...aiStatus, available: false, message: 'The AI engine responded, but no active library model was confirmed. Open Library and load a model file.' };
  }
  if (!aiStatus.available) aiModel = '';
}

function configurationPayload(imported) {
  return {
    model: aiModel,
    title: imported.title.slice(0, 500),
    slideCount: imported.sections.length,
    slides: imported.sections.slice(0, 8).map((section) => ({
      title: section.title.slice(0, 200),
      points: section.points.slice(0, 2).map((point) => point.slice(0, 200)).filter((point) => point.trim()),
      speakerNotes: section.speakerNotes.slice(0, 200),
    })),
  };
}

function project() {
  return { format: 'totn-study-guide', version: 1, guide };
}

function saveWorkspace() {
  clearTimeout(saveTimer);
  if (!workspaceDirty) return;
  try {
    if (localStorage.getItem(STORAGE_KEY) !== storedWorkspace) {
      $('study-save-status').textContent = 'Another tab saved a guide — use Save guide to keep this version';
      return;
    }
    const snapshot = guide ? JSON.stringify(project()) : null;
    if (snapshot) localStorage.setItem(STORAGE_KEY, snapshot);
    else localStorage.removeItem(STORAGE_KEY);
    storedWorkspace = snapshot;
    workspaceDirty = false;
    $('study-save-status').textContent = guide ? 'Guide saved in this browser' : 'Ready for a new source deck';
  } catch { $('study-save-status').textContent = 'Browser save unavailable — use Save guide'; }
}

function queueSave() {
  workspaceDirty = true;
  $('study-save-status').textContent = 'Saving on this computer…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveWorkspace, 350);
}

function syncActions() {
  const busy = importing || exporting || breakingDown || Boolean(aiBatch) || Boolean(aiRequest) || Boolean(chatRequest) || aiChecking;
  for (const id of ['study-choose', 'study-sample', 'study-new', 'study-open']) $(id).disabled = busy;
  $('study-save').disabled = !guide || busy;
  $('study-pdf').disabled = !guide || busy;
  $('study-choose').textContent = importing ? 'AI is preparing your guide…' : guide ? 'Choose another .pptx' : 'Choose .pptx';
  $('study-pdf-label').textContent = exporting ? 'Creating PDF…' : 'Download PDF';
  for (const button of document.querySelectorAll('.guide-edit-button, .guide-ai-button, .guide-ink-button')) button.disabled = busy;
  $('study-drop').setAttribute('aria-busy', String(busy));
  syncChat();
}

function syncAi() {
  const generating = Boolean(aiRequest);
  const ready = aiStatus.available && Boolean(aiModel);
  const pass = Boolean(aiBatch) || breakingDown;
  const modelBusy = generating || Boolean(chatRequest);
  $('study-ai-status').textContent = aiStatus.message;
  $('study-ai-editor-status').textContent = generating ? 'Generating locally. You can stop at any time.' : ready ? `Model: ${aiModel}. ${guide?.settings.includeNotes ? 'Speaker notes are included.' : 'Speaker notes are excluded.'}` : aiStatus.message;
  $('study-ai-editor-refresh').disabled = aiChecking || modelBusy;
  $('study-ai-generate').disabled = modelBusy || aiChecking || !ready;
  $('study-ai-generate').textContent = generating ? 'Drafting on this computer…' : 'Draft explanation';
  $('study-quiz-generate').disabled = modelBusy || aiChecking || !ready;
  $('study-ai-stop').hidden = !generating;
  const batching = Boolean(aiBatch);
  $('study-ai-all-stop').hidden = !batching;
  $('study-ai-progress').hidden = !batching;
  $('study-ai-progress').textContent = batching ? `Slide ${aiBatch.slide} of ${guide.sections.length} · ${aiBatch.done} of ${aiBatch.total} explained automatically. Keep this TOTN window open.` : '';
  $('study-edit-save').disabled = generating;
  $('study-ai-editor').setAttribute('aria-busy', String(generating));
  $('study-ai-draft').hidden = !aiCandidate;
  $('study-ai-draft-text').textContent = aiCandidate?.explanation || '';
  $('study-edit-attribution').textContent = editingAi ? `AI-assisted · ${editingAi.model}. Attribution stays when you edit this text; verify it before studying.` : 'Your own explanation. AI-generated explanations are required before PDF export.';
  const missing = pass || !guide ? 0 : guide.sections.filter((section) => !section.explanation.trim() || !section.explanationAi?.model).length;
  $('study-ai-notice').hidden = !missing;
  $('study-ai-notice').textContent = !missing ? '' : ready
    ? `${missing} ${missing === 1 ? 'slide still needs' : 'slides still need'} an AI explanation. Use Draft explanation on a section to retry it; PDF export stays locked.`
    : 'Local AI is required. Open Library and load an installed model file; guide import and PDF export stay locked without it.';
  syncActions();
}

function syncChat() {
  const occupied = importing || exporting || breakingDown || aiBatch || aiRequest || aiChecking;
  const ready = aiStatus.available && Boolean(aiModel);
  $('study-chat-send').disabled = Boolean(occupied || chatRequest || !ready || !$('study-chat-question').value.trim());
  $('study-chat-question').disabled = Boolean(chatRequest);
  $('study-chat-clear').disabled = !chatMessages.length && !chatRequest && !$('study-chat-question').value;
  $('study-chat-refresh').disabled = Boolean(occupied || chatRequest);
  $('study-chat-stop').hidden = !chatRequest;
  $('study-chat-form').setAttribute('aria-busy', String(Boolean(chatRequest)));
  $('study-chat-status').textContent = chatRequest ? 'Replying on this computer… You can stop at any time.'
    : occupied ? 'Chat waits while TOTN is busy or checking the model.'
      : !ready ? 'Local AI is unavailable. Open Start TOTN.bat, then check the connection.'
        : 'Ready for any topic. Replies use built-in knowledge and may be wrong.';
  $('study-chat-context').textContent = 'Session chat · no slides, notes, or files attached · not saved to Ink';
}

function stopChat() {
  if (!chatRequest) return;
  const controller = chatRequest;
  chatRequest = null;
  controller.abort();
  $('study-chat-log').querySelector('[data-pending]')?.remove();
  syncAi();
}

function clearChat() {
  stopChat();
  chatMessages = [];
  $('study-chat-log').replaceChildren();
  $('study-chat-question').value = '';
  error('', 'study-chat-error');
  syncChat();
}

function appendChatMessage(role, content, detail = '') {
  const message = element('div', `study-chat-message ${role}`);
  message.append(element('strong', '', role === 'user' ? 'You' : 'AI · offline'), element('p', '', content));
  if (detail) message.append(element('small', '', detail));
  $('study-chat-log').append(message);
  message.scrollIntoView({ block: 'nearest' });
  return message;
}

function recentChatHistory() {
  const history = [];
  for (let index = 0; index + 1 < chatMessages.length; index += 2) {
    const user = chatMessages[index];
    const assistant = chatMessages[index + 1];
    if (user?.role !== 'user' || assistant?.role !== 'assistant') continue;
    if (user.content.length > 500 || assistant.content.length > 2000) continue;
    history.push({ role: 'user', content: user.content }, { role: 'assistant', content: assistant.content });
  }
  return history.slice(-4);
}

async function sendChat(event) {
  event.preventDefault();
  syncChat();
  if ($('study-chat-send').disabled) return;
  const message = $('study-chat-question').value.trim();
  if (message.length > 500 || new TextEncoder().encode(message).length > 1200 || !/[\p{L}\p{N}]/u.test(message)) {
    error('Enter a message using words (up to 500 characters; use fewer for longer Unicode text).', 'study-chat-error');
    return;
  }
  const model = aiModel;
  const history = recentChatHistory();
  const controller = new AbortController();
  chatRequest = controller;
  error('', 'study-chat-error');
  const pending = appendChatMessage('user', message);
  pending.dataset.pending = 'true';
  syncAi();
  try {
    const response = await fetch('/api/study/ai/general-chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, message, history }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
    });
    const result = await response.json();
    if (chatRequest !== controller) return;
    if (!response.ok || !result || typeof result.answer !== 'string' || !result.answer.trim()
      || result.model !== model || !Number.isInteger(result.historyExchanges)
      || typeof result.historyTrimmed !== 'boolean') {
      throw new Error(result?.error || 'No usable reply arrived. Please try again.');
    }
    delete pending.dataset.pending;
    chatMessages.push({ role: 'user', content: message }, { role: 'assistant', content: result.answer });
    const detail = `General AI · ${result.model} · Built-in knowledge; no slides sent.${result.historyTrimmed ? ' Older messages were omitted to fit the model.' : ''}`;
    appendChatMessage('assistant', result.answer, detail);
    $('study-chat-question').value = '';
  } catch (cause) {
    if (chatRequest !== controller) return;
    pending.remove();
    error(cause.name === 'TimeoutError' ? 'The reply took too long. Try a shorter message.' : cause instanceof TypeError ? 'Cannot reach TOTN. Keep the app and model windows open, then try again.' : cause.message, 'study-chat-error');
  } finally {
    if (chatRequest === controller) {
      chatRequest = null;
      syncAi();
      if ($('study-chat-dialog').open) $('study-chat-question').focus();
    }
  }
}

function checkAi() {
  if (aiCheck) return aiCheck;
  aiCheck = runAiCheck().finally(() => { aiCheck = null; });
  return aiCheck;
}

async function runAiCheck() {
  if (aiRequest || chatRequest) return;
  aiChecking = true;
  aiStatus.message = 'Checking AI…';
  syncAi();
  try {
    const response = await fetch('/api/study/ai/status', { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Cannot check local AI. Reopen Start TOTN.bat and try again.');
    applyAiStatus(await response.json());
  } catch (cause) {
    aiModel = '';
    aiStatus = { available: false, models: [], message: cause.name === 'TimeoutError' ? 'Local AI is not responding. Open Library to retry the selected model.' : 'Cannot reach the local AI connection. Reopen Start TOTN.bat and check again.' };
  } finally {
    aiChecking = false;
    syncAi();
    const pending = pendingImport;
    pendingImport = null;
    if (pending && !importing) void importPresentation(pending);
  }
}

function stopAi() {
  if (!aiRequest) return;
  const request = aiRequest;
  aiRequest = null;
  request.abort();
  syncAi();
}

function editorSection() {
  return { ...guide.sections[editingIndex], title: $('study-edit-title').value, points: $('study-edit-points').value.split('\n').filter(line => line.trim()), explanation: $('study-edit-explanation').value, speakerNotes: $('study-edit-notes').value, explanationAi: editingAi };
}

// The working copy in the open dialog, checked before any of it is handed to the model.
function editableSection() {
  const section = validateStudyGuide({ ...guide, sections: guide.sections.map((value, index) => index === editingIndex ? editorSection() : value) }).sections[editingIndex];
  const sourceLength = section.title.length + section.points.join('').length + (guide.settings.includeNotes ? section.speakerNotes.length : 0);
  if (!section.points.length && !(guide.settings.includeNotes && section.speakerNotes)) throw new Error('There is no readable slide text to explain. Add the relevant text from your lecture first; AI cannot read the image.');
  if (sourceLength > 6000) throw new Error('This section exceeds the 6,000-character AI limit. Shorten the section text or exclude speaker notes before trying again. Nothing has been removed.');
  return section;
}

async function requestLocalAi(section) {
  const controller = new AbortController();
  aiRequest = controller;
  syncAi();
  try {
    const response = await fetch('/api/study/ai/explain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: aiModel, title: section.title, points: section.points, speakerNotes: guide.settings.includeNotes ? section.speakerNotes : '' }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]) });
    const result = await response.json();
    if (!response.ok || !result.explanation) throw new Error(result.error || 'Local AI could not create an explanation.');
    if (aiRequest !== controller) return null;
    return result;
  } catch (cause) {
    if (aiRequest !== controller) return null;
    error(cause.name === 'TimeoutError' ? 'The model took too long. Try again with a shorter section or a smaller model.' : cause instanceof TypeError ? 'Cannot reach the local app. Check that TOTN is running, then retry the model from Library.' : cause.message, 'study-ai-error');
    return null;
  } finally {
    if (aiRequest === controller) { aiRequest = null; syncAi(); }
  }
}

async function explainSection() {
  if (editingIndex === null || !guide || importing || exporting || breakingDown || aiBatch || aiRequest || chatRequest || aiChecking || !aiStatus.available || !aiModel) return;
  error('', 'study-ai-error');
  let section;
  try { section = editableSection(); } catch (cause) { return error(cause.message, 'study-ai-error'); }
  aiCandidate = null;
  const result = await requestLocalAi(section);
  if (result) aiCandidate = result;
  syncAi();
}

async function generateQuiz() {
  if (editingIndex === null || !guide || importing || exporting || breakingDown || aiBatch || aiRequest || chatRequest || aiChecking || !aiStatus.available || !aiModel) return;
  error('', 'study-ai-error');
  let section;
  try { section = editableSection(); } catch (cause) { return error(cause.message, 'study-ai-error'); }
  const controller = new AbortController();
  aiRequest = controller;
  syncAi();
  try {
    const response = await fetch('/api/study/ai/quiz', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: aiModel, title: section.title, points: section.points, speakerNotes: guide.settings.includeNotes ? section.speakerNotes : '' }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]) });
    const result = await response.json();
    if (!response.ok || !result.questions) throw new Error(result.error || 'Local AI could not create quiz questions.');
    if (aiRequest !== controller) return;
    const lines = result.questions.map((q, i) => `Q${i + 1}: ${q}\nA${i + 1}: ${result.answers[i]}`).join('\n\n');
    if (!$('study-edit-explanation').value.trim() || confirm('Add the quiz questions to the explanation area?')) {
      const current = $('study-edit-explanation').value.trim();
      $('study-edit-explanation').value = current ? current + '\n\n--- Quiz ---\n' + lines : '--- Quiz ---\n' + lines;
      editingDirty = true;
    }
  } catch (cause) {
    if (aiRequest !== controller) return;
    error(cause.name === 'TimeoutError' ? 'The model took too long. Try again with a shorter section.' : cause instanceof TypeError ? 'Cannot reach the local app. Check that TOTN is running.' : cause.message, 'study-ai-error');
  } finally {
    if (aiRequest === controller) { aiRequest = null; syncAi(); }
  }
}

function batchPlan() {
  const targets = [];
  const skipped = [];
  guide.sections.forEach((section, index) => {
    if (section.explanation) { skipped.push({ slide: section.slideNumber, reason: 'already has an explanation' }); return; }
    if (!section.points.length && !(guide.settings.includeNotes && section.speakerNotes)) { skipped.push({ slide: section.slideNumber, reason: 'no readable slide text' }); return; }
    const sourceLength = section.title.length + section.points.join('').length + (guide.settings.includeNotes ? section.speakerNotes.length : 0);
    if (sourceLength > 6000) { skipped.push({ slide: section.slideNumber, reason: 'over the 6,000-character limit' }); return; }
    targets.push(index);
  });
  return { targets, skipped };
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

// The model answers one slide at a time, so a "busy" reply means another call is still running - not that
// this slide is unexplainable. Recorded as a failure it would empty a whole deck in a second, so the pass
// waits for the model instead. Stop still ends it immediately.
async function requestSlideBreakdown(payload, model, controller) {
  const busyDeadline = Date.now() + 120000;
  for (;;) {
    const response = await fetch('/api/study/ai/explain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, ...payload }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]) });
    const result = await response.json().catch(() => ({}));
    if (response.ok && result.explanation) return result;
    if (response.status !== 429 || Date.now() >= busyDeadline) throw new Error(result.error || 'Local AI could not create an explanation.');
    await wait(5000, controller.signal);
  }
}

async function requestSlideBreakdownBatch(slides, model, controller) {
  const busyDeadline = Date.now() + 120000;
  for (;;) {
    const response = await fetch('/api/study/ai/explain-batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, slides }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]) });
    const result = await response.json().catch(() => ({}));
    if (response.ok && Array.isArray(result.explanations) && result.explanations.length === slides.length
      && result.explanations.every(item => item && typeof item.explanation === 'string' && item.explanation.trim())) return result;
    if (response.status !== 429 || Date.now() >= busyDeadline) throw new Error(result.error || 'Local AI could not create explanations.');
    await wait(5000, controller.signal);
  }
}

// A 20-slide pass runs for minutes, so every breakdown is painted the moment it lands rather than after the
// whole deck. renderGuide() at the end still reconciles the cover note and the word count.
function paintSectionExplanation(index) {
  const section = guide.sections[index];
  const article = document.getElementById(section.id);
  if (!article || !section.explanation) return;
  for (const node of article.querySelectorAll('.guide-explanation')) node.remove();
  article.append(explanationBlock(section));
}

async function explainAllSections() {
  if (!guide || aiBatch || aiRequest || chatRequest || importing || exporting || aiChecking) return;
  if (!aiStatus.available || !aiModel || $('study-edit-dialog').open) return;
  const { targets, skipped } = batchPlan();
  if (!targets.length) {
    const unreadable = skipped.filter(({ reason }) => reason !== 'already has an explanation');
    if (unreadable.length) {
      error(`Not explained: ${unreadable.map(({ slide, reason }) => `slide ${slide} (${reason})`).join('; ')}.`, 'study-ai-batch-error');
      notify('Automatic AI could not explain every slide. Review the listed slides; PDF export remains locked.');
    } else {
      notify('Existing explanations were left unchanged. PDF export still requires current AI attribution on every slide.');
    }
    return;
  }
  error('', 'study-ai-batch-error');
  const model = aiModel;
  aiBatch = { slide: 0, total: targets.length, done: 0, failed: [], stopped: false };
  syncActions();
  syncAi();
  const slidePayload = (section) => ({
    title: section.title, points: section.points,
    speakerNotes: guide.settings.includeNotes ? section.speakerNotes : '',
  });
  const applyExplanation = (index, result) => {
    guide = validateStudyGuide({ ...guide, sections: guide.sections.map((value, position) => position === index ? { ...value, explanation: result.explanation, explanationAi: { model: result.model || model, ...(result.generationId ? { generationId: result.generationId } : {}) } } : value) });
    aiBatch.done++;
    paintSectionExplanation(index);
    queueSave();
  };
  const fail = (section, cause) => {
    const reason = cause instanceof TypeError ? 'the local app stopped answering'
      : cause.name === 'TimeoutError' ? 'the model took too long' : cause.message;
    aiBatch.failed.push({ slide: section.slideNumber, reason });
  };
  // Three short slides share one model call. A long slide keeps the single-slide route it had before.
  const groups = [];
  let group = [];
  let groupSize = 0;
  for (const index of targets) {
    const payload = slidePayload(guide.sections[index]);
    const size = payload.title.length + payload.points.join('').length + payload.speakerNotes.length;
    if (group.length && (group.length >= 3 || groupSize + size > 4500)) {
      groups.push(group);
      group = [];
      groupSize = 0;
    }
    group.push({ index, payload });
    groupSize += size;
  }
  if (group.length) groups.push(group);
  for (const batch of groups) {
    if (aiBatch.stopped) break;
    aiBatch.slide = guide.sections[batch[0].index].slideNumber;
    const controller = new AbortController();
    aiRequest = controller;
    syncAi();
    try {
      if (batch.length === 1) {
        const result = await requestSlideBreakdown(batch[0].payload, model, controller);
        applyExplanation(batch[0].index, result);
      } else {
        const result = await requestSlideBreakdownBatch(batch.map(({ payload }) => payload), model, controller);
        batch.forEach(({ index }, position) => applyExplanation(index, result.explanations[position]));
      }
    } catch (cause) {
      if (aiBatch.stopped || cause.name === 'AbortError') { aiBatch.stopped = true; break; }
      if (batch.length === 1) {
        fail(guide.sections[batch[0].index], cause);
        if (cause instanceof TypeError) { aiBatch.stopped = true; break; }
        continue;
      }
      // A batch can fail on one weak slide. Retry each slide alone so the rest are not lost.
      for (const { index, payload } of batch) {
        if (aiBatch.stopped) break;
        const section = guide.sections[index];
        aiBatch.slide = section.slideNumber;
        const single = new AbortController();
        aiRequest = single;
        syncAi();
        try {
          applyExplanation(index, await requestSlideBreakdown(payload, model, single));
        } catch (error) {
          if (aiBatch.stopped || error.name === 'AbortError') { aiBatch.stopped = true; break; }
          fail(section, error);
          if (error instanceof TypeError) { aiBatch.stopped = true; break; }
        } finally {
          if (aiRequest === single) aiRequest = null;
        }
      }
    } finally {
      if (aiRequest === controller) aiRequest = null;
    }
  }
  const summary = aiBatch;
  aiBatch = null;
  renderGuide();
  syncAi();
  queueSave();
  const parts = [];
  if (summary.done) parts.push(`${summary.done} explained`);
  if (summary.failed.length) parts.push(`${summary.failed.length} failed`);
  if (skipped.length) parts.push(`${skipped.length} skipped`);
  notify(summary.stopped && !parts.length
    ? 'Stopped before any slide was explained. PDF export remains locked; retry a section with AI when ready.'
    : `Automatic AI pass ${summary.stopped ? 'stopped' : 'finished'}: ${parts.join(' · ')}. Review each AI paragraph; PDF export requires every slide.`);
  if (summary.failed.length) error(`Not explained: ${summary.failed.map(({ slide, reason }) => `slide ${slide} (${reason})`).join('; ')}.`, 'study-ai-batch-error');
  else if (skipped.length) error(`Skipped: ${skipped.map(({ slide, reason }) => `slide ${slide} — ${reason}`).join('; ')}.`, 'study-ai-batch-error');
}

async function explainImportedDeck() {
  if (!guide) return;
  breakingDown = true;
  syncAi();
  syncActions();
  try {
    await checkAi();
    if (!guide) return;
    if (!aiStatus.available || !aiModel) {
      error(AI_REQUIRED_MESSAGE, 'study-ai-batch-error');
      notify('Local AI is required. PDF export stays locked until every slide has an AI explanation.');
      return;
    }
    await explainAllSections();
  } finally {
    breakingDown = false;
    syncAi();
    syncActions();
  }
}

function warningBox(messages) {
  const box = element('div', 'guide-warning');
  for (const message of messages) box.append(element('p', '', message));
  return box;
}

const EXPLANATION_LABELS = [
  { key: 'plain', re: /^in plain words\s*:\s*/i, label: 'In plain words' },
  { key: 'terms', re: /^key terms\s*:\s*/i, label: 'Key terms' },
  { key: 'example', re: /^example\s*:\s*/i, label: 'Example' },
  { key: 'remember', re: /^remember\s*:\s*/i, label: 'Remember' },
];

// Reads the same four labelled lines that the PDF renderer styles. An explanation
// without those labels stays a plain paragraph, so student edits are never lost.
function parseExplanationText(text) {
  const intro = [];
  const parts = new Map();
  let current = null;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trimStart();
    const found = EXPLANATION_LABELS.map((part) => ({ part, match: part.re.exec(trimmed) })).find((entry) => entry.match);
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

function termItem(item) {
  const li = element('li');
  const split = /^(.{1,90}?)\s*(?::\s+|\s+[—–-]\s+)(.+)$/.exec(item);
  if (split) li.append(element('strong', '', split[1]), element('span', '', split[2]));
  else li.append(element('span', '', item));
  return li;
}

function renderExplanationBody(container, text) {
  const parsed = parseExplanationText(text);
  if (!parsed.parts.size) {
    container.append(element('p', 'guide-explanation-text', text));
    return;
  }
  if (parsed.intro) container.append(element('p', 'guide-explanation-text', parsed.intro));
  for (const { key, label } of EXPLANATION_LABELS) {
    if (!parsed.parts.has(key)) continue;
    const raw = parsed.parts.get(key);
    const value = raw.join('\n').trim();
    if (!value) continue;
    if (key === 'plain') {
      container.append(element('p', 'guide-lead', value.replace(/\s*\n\s*/g, ' ')));
    } else if (key === 'terms') {
      const items = raw.join('\n').split(/[;\n\u2022]/).map((part) => part.trim()).filter(Boolean);
      if (!items.length) continue;
      const block = element('div', 'guide-terms-block');
      block.append(element('p', 'guide-label', label));
      const list = element('ul', 'guide-terms');
      for (const item of items) list.append(termItem(item));
      block.append(list);
      container.append(block);
    } else {
      const box = element('aside', key === 'remember' ? 'guide-callout remember' : 'guide-callout example');
      box.append(element('p', 'guide-label', label), element('p', 'guide-callout-text', value));
      container.append(box);
    }
  }
}

function explanationBlock(section) {
  const explanation = element('div', 'guide-explanation');
  explanation.append(element('h4', '', section.explanationAi ? 'AI-assisted explanation' : 'In your own words'));
  const body = element('div', 'guide-explanation-body');
  renderExplanationBody(body, section.explanation);
  explanation.append(body);
  if (section.explanationAi) explanation.append(element('p', 'guide-ai-attribution', `Local model: ${section.explanationAi.model} · May contain errors; check against your lecture materials.`));
  return explanation;
}

function progressKey() { return guide ? 'totn-progress-' + simpleHash(guide.sourceName + guide.sections.length) : ''; }
function reviewedSections() { try { return JSON.parse(localStorage.getItem(progressKey()) || '[]'); } catch { return []; } }
function markReviewed(id) { const key = progressKey(); if (!key) return; const list = reviewedSections(); if (!list.includes(id)) { list.push(id); localStorage.setItem(key, JSON.stringify(list)); } updateProgress(); }
function updateProgress() {
  if (!guide) return;
  const reviewed = reviewedSections();
  const total = guide.sections.length;
  const count = guide.sections.filter(s => reviewed.includes(s.id)).length;
  const pct = total ? Math.round((count / total) * 100) : 0;
  const bar = $('study-progress');
  if (bar) { bar.hidden = false; const fill = $('study-progress-fill'); if (fill && fill.style) fill.style.width = pct + '%'; const text = $('study-progress-text'); if (text) text.textContent = `${count} of ${total} sections reviewed`; }
}

function renderGuide() {
  $('study-empty').hidden = Boolean(guide);
  $('study-document').hidden = !guide;
  $('study-file-info').hidden = !guide;
  $('study-contents').hidden = !guide;
  $('study-document').replaceChildren();
  $('study-outline').replaceChildren();
  if (!guide) {
      $('study-preview-status').textContent = 'GUIDE PROOF';
    syncActions();
    return;
  }
  $('study-file-name').textContent = guide.sourceName;
  $('study-file-meta').textContent = `${guide.sections.length} slides · ${studyWordCount(guide).toLocaleString()} words`;
  $('study-contents-count').textContent = `${guide.sections.length} SECTIONS`;
  updateProgress();
  $('study-preview-status').textContent = 'TOTN DESK / GUIDE PROOF';
  const paper = $('study-document');
  paper.classList.toggle('large-reading', guide.settings.fontSize === 'large');
  const heading = element('h2', '', guide.title);
  heading.id = 'study-document-title';
  const aiNotice = guide.sections.some(section => section.explanationAi) ? ' AI-assisted explanations may contain errors; verify them against your lecture materials.' : '';
  paper.append(element('div', 'guide-cover-kicker', 'POWERPOINT → REVIEWED GUIDE'), heading, element('p', 'guide-source', `${guide.sourceName} · ${guide.sections.length} slide sections`), element('div', 'guide-note', `Source text is kept separately from explanations.${aiNotice} Review the original slides for diagrams and context.`));
  if (guide.warnings.length) paper.append(warningBox(guide.warnings));
  guide.sections.forEach((section, index) => {
    const article = element('section', 'guide-section');
    article.id = section.id;
    const sectionHeading = element('div', 'guide-section-head');
    const source = element('span', 'guide-source-slide', `Source slide ${String(section.slideNumber).padStart(2, '0')}${section.hidden ? ' · Hidden in original' : ''}`);
    const edit = element('button', 'guide-edit-button', 'Edit section');
    edit.setAttribute('aria-label', `Edit section ${index + 1}: ${section.title}`);
    edit.dataset.index = index;
    edit.addEventListener('click', () => openEditor(index));
    const explain = element('button', 'guide-ai-button', 'Draft explanation');
    explain.setAttribute('aria-label', `Explain section ${index + 1} with AI: ${section.title}`);
    explain.addEventListener('click', () => {
      openEditor(index);
      $('study-ai-editor').scrollIntoView({ block: 'center' });
      (!$('study-ai-generate').disabled ? $('study-ai-generate') : $('study-ai-editor-setup')).focus({ preventScroll: true });
    });
    const ask = element('button', 'guide-ink-button', 'Ask in Ink');
    ask.setAttribute('aria-label', `Ask in Ink about section ${index + 1}: ${section.title}`);
    ask.addEventListener('click', () => askInInk(section));
    const actions = element('div', 'guide-section-actions');
    actions.append(ask, explain, edit);
    sectionHeading.append(source, actions);
    // Each slide prints only its AI explanation. Slide text, notes, warnings, and prompts stay in the source data.
    article.append(sectionHeading);
    if (section.explanation) article.append(explanationBlock(section));
    paper.append(article);
    const link = element('a', 'study-outline-link');
    link.href = `#${section.id}`;
    link.addEventListener('click', () => markReviewed(section.id));
    link.append(element('span', '', String(section.slideNumber).padStart(2, '0')), element('strong', '', section.title));
    link.title = section.title;
    $('study-outline').append(link);
  });
  syncActions();
}

function askInInk(section) {
  const body = [section.title, ...section.points].filter(Boolean).join(' ').slice(0, 420);
  const detail = { title: section.title, body };
  const Constructor = window.CustomEvent || CustomEvent;
  window.dispatchEvent(new Constructor('totn:ask-ink', { detail }));
}

function acceptGuide(value) {
  const validated = validateStudyGuide(value);
  // General chat has no slide evidence, so guide imports and edits do not invalidate its conversation.
  guide = validated;
  error();
  renderGuide();
  syncAi();
  queueSave();
}

async function configureImportedGuide(imported) {
  const controller = new AbortController();
  aiRequest = controller;
  syncAi();
  try {
    const response = await fetch('/api/study/ai/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(configurationPayload(imported)),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
    });
    const result = await response.json().catch(() => ({}));
    if (aiRequest !== controller) return null;
    if (!response.ok) throw new Error(result.error || 'Local AI could not choose the guide settings.');
    const hasNotes = imported.sections.some((section) => section.speakerNotes.trim());
    if (!result || result.model !== aiModel || typeof result.title !== 'string' || !result.title.trim() || result.title.trim().length > 300
      || typeof result.includeNotes !== 'boolean' || typeof result.includeQuestions !== 'boolean'
      || !['comfortable', 'large'].includes(result.fontSize) || (result.includeNotes && !hasNotes)) {
      throw new Error('Local AI returned invalid guide settings. Nothing was imported; please try again.');
    }
    return {
      title: result.title.trim(),
      settings: { includeNotes: result.includeNotes, includeQuestions: result.includeQuestions, fontSize: result.fontSize },
    };
  } finally {
    if (aiRequest === controller) { aiRequest = null; syncAi(); }
  }
}

async function importPresentation(file = null) {
  if (importing || exporting || breakingDown || aiBatch || aiRequest || chatRequest || aiChecking) return;
  error();
  if (file && !/\.(pptx|md|txt|pdf)$/i.test(file.name)) return error('Choose a .pptx, .md, .txt, or .pdf file.');
  if (file && file.size > STUDY_LIMITS.fileSize) return error('This PowerPoint is too large. Choose a file no larger than 25 MB.');
  if (guide && !confirm('Replace this study guide? Use Save guide first if you want to keep a separate copy. Your original PowerPoint is never changed.')) return;
  importing = true;
  syncActions();
  let read = false;
  try {
    await checkAi();
    if (!aiStatus.available || !aiModel) throw new Error(AI_REQUIRED_MESSAGE);
    let buffer;
    if (file) buffer = await file.arrayBuffer();
    else {
      const response = await fetch('/api/study/sample', { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Could not load the sample. Reopen Start TOTN.bat and try again.');
      buffer = await response.arrayBuffer();
    }
    let imported;
    if (file && /\.pdf$/i.test(file.name)) {
      imported = await readPdf(buffer, file.name);
    } else if (file && /\.(md|txt)$/i.test(file.name)) {
      const text = await file.text();
      imported = readTextDeck(text, file.name);
    } else {
      imported = await readPptx(buffer, file?.name || 'Photosynthesis example.pptx');
    }
    const configuration = await configureImportedGuide(imported);
    if (!configuration) return;
    acceptGuide({ ...imported, title: configuration.title, settings: configuration.settings });
    read = true;
    notify(`AI prepared the settings for ${guide.sections.length} slide sections. Explaining every slide automatically…`);
    if (matchMedia('(max-width: 680px)').matches) $('study-preview-heading').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (cause) {
    error(cause instanceof TypeError && !file ? 'Cannot reach the local app. Reopen Start TOTN.bat and try again.' : cause.message || 'This PowerPoint could not be prepared with AI. Please try again.');
  } finally { importing = false; syncActions(); }
  if (read) await explainImportedDeck();
}

function openEditor(index) {
  if (!guide || importing || exporting || breakingDown || aiBatch) return;
  stopChat();
  stopAi();
  aiCandidate = null;
  editingIndex = index;
  editingDirty = false;
  const section = guide.sections[index];
  editingAi = section.explanationAi;
  $('study-edit-source').textContent = `SOURCE SLIDE ${section.slideNumber}`;
  $('study-edit-title').value = section.title;
  $('study-edit-points').value = section.points.join('\n');
  $('study-edit-explanation').value = section.explanation;
  $('study-edit-notes').value = section.speakerNotes;
  error('', 'study-edit-error');
  error('', 'study-ai-error');
  syncAi();
  $('study-edit-dialog').showModal();
  $('study-edit-dialog').scrollTop = 0;
}

function closeEditor() {
  if ((editingDirty || aiCandidate) && !confirm('Discard your unsaved section edits and any AI draft?')) return;
  stopAi();
  aiCandidate = null;
  editingDirty = false;
  editingIndex = null;
  $('study-edit-dialog').close();
}

function fileName(title) {
  return title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').trim().slice(0, 80) || 'Study guide';
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = element('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$('study-choose').addEventListener('click', () => $('study-file').click());
$('study-sample').addEventListener('click', () => importPresentation());
$('study-file').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) importPresentation(file);
});
for (const eventName of ['dragover', 'dragenter']) $('study-drop').addEventListener(eventName, event => { event.preventDefault(); if (!importing && !exporting && !breakingDown) $('study-drop').classList.add('dragging'); });
for (const eventName of ['dragleave', 'drop']) $('study-drop').addEventListener(eventName, event => { event.preventDefault(); $('study-drop').classList.remove('dragging'); });
$('study-drop').addEventListener('drop', event => {
  if (event.dataTransfer.files.length !== 1) return error('Choose one PowerPoint at a time.');
  importPresentation(event.dataTransfer.files[0]);
});


$('study-edit-form').addEventListener('input', event => {
  editingDirty = true;
  if (['study-edit-title', 'study-edit-points', 'study-edit-notes'].includes(event.target.id)) {
    const hadDraft = Boolean(aiCandidate || aiRequest);
    stopAi();
    aiCandidate = null;
    if (hadDraft) error('The source changed. Generate a fresh explanation when your edits are ready.', 'study-ai-error');
  }
  syncAi();
});
$('study-edit-form').addEventListener('submit', event => {
  event.preventDefault();
  if (editingIndex === null || !guide || aiRequest) return;
  if (aiCandidate && !confirm('Save without using the AI draft? The unused draft will be discarded.')) return;
  try {
    const section = editorSection();
    const updated = validateStudyGuide({ ...guide, sections: guide.sections.map((value, index) => index === editingIndex ? section : value) });
    const id = guide.sections[editingIndex].id;
    aiCandidate = null;
    editingDirty = false;
    $('study-edit-dialog').close();
    editingIndex = null;
    acceptGuide(updated, { sectionEdit: true });
    $(id).scrollIntoView({ block: 'start' });
    notify('Section updated. Your PowerPoint is unchanged.');
  } catch (cause) { error(cause.message, 'study-edit-error'); }
});
$('study-edit-close').addEventListener('click', closeEditor);
$('study-edit-cancel').addEventListener('click', closeEditor);
$('study-edit-dialog').addEventListener('cancel', event => { event.preventDefault(); closeEditor(); });
for (const id of ['study-ai-editor-refresh', 'study-chat-refresh']) $(id).addEventListener('click', checkAi);
for (const id of ['study-ai-setup-open', 'study-ai-editor-setup']) $(id).addEventListener('click', () => $('study-ai-setup').showModal());
$('study-ai-setup-close').addEventListener('click', () => $('study-ai-setup').close());
$('study-read-aloud').addEventListener('click', () => {
  if (!guide) return;
  const synth = window.speechSynthesis;
  if (!synth) { error('Read aloud is not supported in this browser.', 'study-ai-error'); return; }
  synth.cancel();
  const text = guide.sections.map(s => s.title + '. ' + (s.explanation || s.points.join('. '))).join(' ');
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.9;
  utterance.onend = () => { $('study-read-aloud').textContent = 'Read aloud'; };
  $('study-read-aloud').textContent = 'Stop reading';
  $('study-read-aloud').onclick = () => { synth.cancel(); $('study-read-aloud').textContent = 'Read aloud'; $('study-read-aloud').onclick = null; };
  synth.speak(utterance);
});
$('study-chat-open').addEventListener('click', () => {
  syncChat();
  $('study-chat-dialog').showModal();
  if (!$('study-chat-question').disabled) $('study-chat-question').focus();
});
function closeChat() {
  stopChat();
  $('study-chat-dialog').close();
}
$('study-chat-close').addEventListener('click', closeChat);
$('study-chat-dialog').addEventListener('cancel', event => { event.preventDefault(); closeChat(); });
$('study-chat-clear').addEventListener('click', clearChat);
$('study-chat-question').addEventListener('input', syncChat);
$('study-chat-form').addEventListener('submit', sendChat);
$('study-chat-stop').addEventListener('click', () => { stopChat(); error('Reply stopped. Your question is kept so you can send it again.', 'study-chat-error'); });
$('study-ai-generate').addEventListener('click', explainSection);
$('study-quiz-generate').addEventListener('click', generateQuiz);
$('study-ai-all-stop').addEventListener('click', () => { if (aiBatch) aiBatch.stopped = true; stopAi(); });
$('study-ai-stop').addEventListener('click', () => { stopAi(); error('Generation stopped. Your existing explanation is unchanged.', 'study-ai-error'); });
$('study-ai-discard').addEventListener('click', () => { aiCandidate = null; syncAi(); });
$('study-ai-use').addEventListener('click', () => {
  if (!aiCandidate || editingIndex === null) return;
  if ($('study-edit-explanation').value.trim() && !confirm('Replace the current explanation with this AI draft? The slide text is not changed.')) return;
  const section = { ...editorSection(), explanation: aiCandidate.explanation, explanationAi: { model: aiCandidate.model, ...(aiCandidate.generationId ? { generationId: aiCandidate.generationId } : {}) } };
  try { validateStudyGuide({ ...guide, sections: guide.sections.map((value, index) => index === editingIndex ? section : value) }); }
  catch (cause) { return error(cause.message, 'study-ai-error'); }
  $('study-edit-explanation').value = aiCandidate.explanation;
  editingAi = { model: aiCandidate.model, ...(aiCandidate.generationId ? { generationId: aiCandidate.generationId } : {}) };
  editingDirty = true;
  aiCandidate = null;
  syncAi();
  $('study-edit-explanation').focus();
});

$('study-pdf').addEventListener('click', async () => {
  if (!guide || importing || exporting || breakingDown || aiBatch || aiRequest || chatRequest || aiChecking) return;
  error();
  if (!aiStatus.available || !aiModel) await checkAi();
  if (!aiStatus.available || !aiModel) return error(AI_REQUIRED_MESSAGE);
  const missingAi = guide.sections.filter((section) => !section.explanation.trim() || !section.explanationAi?.model);
  if (missingAi.length) {
    return error(`Local AI explanations are required for every slide before PDF export. Missing: ${missingAi.map((section) => section.slideNumber).join(', ')}. Use Draft explanation on those sections.`);
  }
  exporting = true;
  syncActions();
  error();
  try {
    const name = `${fileName(guide.title)} - study guide.pdf`;
    const response = await fetch('/api/study/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(validateStudyGuide(guide)), signal: AbortSignal.timeout(90000) });
    if (!response.ok) {
      let message = 'The PDF could not be created. Please try again.';
      try { message = (await response.json()).error || message; } catch {}
      throw new Error(message);
    }
    download(await response.blob(), name);
    notify('Guide PDF download started. Your original PowerPoint has not been changed.');
  } catch (cause) {
    error(cause instanceof TypeError ? 'Cannot reach the local app. Reopen Start TOTN.bat and try again.' : cause.name === 'TimeoutError' ? 'PDF creation took too long. Try a smaller guide.' : cause.message);
  } finally { exporting = false; syncActions(); }
});

$('study-save').addEventListener('click', () => {
  if (!guide) return;
  download(new Blob([JSON.stringify(project(), null, 2)], { type: 'application/json' }), `${fileName(guide.title)}.totn-study.json`);
  saveWorkspace();
  notify('Guide download started. Open this backup later to keep editing.');
});
$('study-open').addEventListener('click', () => $('study-project-file').click());
$('study-project-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || importing || exporting || breakingDown || aiBatch) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a TOTN study-guide backup smaller than 2 MB.');
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { throw new Error('This file is not a readable study-guide backup. Choose a .totn-study.json file.'); }
    const loaded = readStudyProject(data);
    if (guide && !confirm('Open this guide and replace the current one? Use Save guide first if you want to keep both.')) return;
    acceptGuide(loaded);
    notify('Guide opened. Continue where you left off.');
  } catch (cause) { error(cause.message); }
});
$('study-new').addEventListener('click', () => {
  if (importing || exporting || breakingDown || aiBatch) return;
  if (guide && !confirm('Start a new study guide? Use Save guide first if you want to keep this one.')) return;
  guide = null;
  error();
  renderGuide();
  syncAi();
  queueSave();
});

for (const id of ['study-help', 'study-about-footer']) $(id).addEventListener('click', () => $('study-about').showModal());
$('study-about-close').addEventListener('click', () => $('study-about').close());
window.addEventListener('totn:status', event => {
  if (aiRequest || chatRequest || !event.detail) return;
  applyAiStatus(event.detail);
  syncAi();
});
window.addEventListener('totn:navigate', event => { if (event.detail === 'study') checkAi(); });
window.addEventListener('totn:guide-open', () => { void checkAi(); });
window.addEventListener('totn:guide-import', event => {
  const file = event.detail?.file;
  if (!file) return;
  if (aiChecking) { pendingImport = file; return; }
  void importPresentation(file);
});
window.addEventListener('totn:guide-closed', () => { stopChat(); });
window.addEventListener('pagehide', () => { stopChat(); saveWorkspace(); });
window.addEventListener('beforeunload', event => {
  saveWorkspace();
  if (workspaceDirty || editingDirty || aiCandidate || aiRequest || chatRequest) { event.preventDefault(); event.returnValue = ''; }
});
try {
  storedWorkspace = localStorage.getItem(STORAGE_KEY);
  if (storedWorkspace) {
    guide = readStudyProject(JSON.parse(storedWorkspace));
          $('study-save-status').textContent = 'Your last guide is ready to review';
  }
} catch { $('study-save-status').textContent = 'Could not restore the browser copy — open a saved guide'; }
renderGuide();
void checkAi();
