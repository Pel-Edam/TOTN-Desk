import { appendFile, rename, rm, stat } from 'node:fs/promises';

// A small plain-text error log. It stays in the TOTN Desk folder so a user can open it in Notepad.
export const ERROR_LOG_NAME = 'TOTN-Desk-errors.log';
export const MAX_ERROR_LOG_BYTES = 128 * 1024;
const MAX_ENTRY_CHARS = 8000;

function describe(value) {
  if (value === undefined || value === null) return '';
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function formatEntry(now, title, error, details) {
  const lines = [`[${now().toISOString()}] ${String(title || 'TOTN Desk error').trim() || 'TOTN Desk error'}`];
  if (error !== undefined && error !== null) lines.push(`Reason: ${describe(error)}`);
  if (details) lines.push(`Details: ${describe(details)}`);
  return `${lines.join('\r\n').slice(0, MAX_ENTRY_CHARS)}\r\n\r\n`;
}

// One log file plus one older copy (`*.old.log`): the log can never grow past about twice maxBytes.
// Writing never throws, because a failed log write must not stop the app.
export function createErrorLog({ filePath, maxBytes = MAX_ERROR_LOG_BYTES, now = () => new Date() } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new TypeError('A log file path is required.');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024) throw new TypeError('maxBytes must be at least 1024.');
  const oldPath = `${filePath.replace(/\.log$/i, '')}.old.log`;
  let queue = Promise.resolve();

  async function writeEntry(entry) {
    try {
      let size = 0;
      try { size = (await stat(filePath)).size; } catch {}
      if (size > 0 && size + Buffer.byteLength(entry, 'utf8') > maxBytes) {
        await rm(oldPath, { force: true }).catch(() => {});
        await rename(filePath, oldPath).catch(() => {});
      }
      await appendFile(filePath, entry, 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  function write(title, error, details = '') {
    let entry;
    try { entry = formatEntry(now, title, error, details); }
    catch { return Promise.resolve(false); }
    const result = queue.then(() => writeEntry(entry), () => writeEntry(entry));
    queue = result.catch(() => false);
    return result;
  }

  return { filePath, oldPath, write, flush: () => queue };
}
