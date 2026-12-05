import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  projectConfigPath,
  projectDataDirectory,
  projectHistoryPath,
  projectSessionPath,
  projectSessionsDirectory,
} from './paths.js';

export const PROJECT_CONFIG_VERSION = 1;

const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const LEGACY_HISTORY_FILE = 'history.jsonl.legacy';
const SESSION_TITLE_LENGTH = 60;
const SESSION_FILE_SUFFIX = '.jsonl';

export function emptyProjectConfig() {
  return {
    version: PROJECT_CONFIG_VERSION,
    model: null,
    currentSession: null,
    createdAt: null,
    updatedAt: null,
  };
}

export function loadProjectConfig(directory = process.cwd()) {
  try {
    const parsed = JSON.parse(readFileSync(projectConfigPath(directory), 'utf8'));

    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    return {
      version: PROJECT_CONFIG_VERSION,
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : null,
      currentSession:
        typeof parsed.currentSession === 'string' && parsed.currentSession
          ? parsed.currentSession
          : null,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return null;
  }
}

function writeProjectConfig(directory, config) {
  writeFileSync(projectConfigPath(directory), `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

/**
 * Set or clear the project-level model override. Passing null / an empty
 * string inherits the global default model.
 */
export function setProjectModel(directory = process.cwd(), model) {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  const override = typeof model === 'string' && model.trim() ? model.trim() : null;
  const config = {
    ...ensured.config,
    model: override,
    updatedAt: new Date().toISOString(),
  };

  try {
    writeProjectConfig(directory, config);
    return { ok: true, config };
  } catch (error) {
    return { ok: false, error };
  }
}

function pad(value) {
  return String(value).padStart(2, '0');
}

/** Sortable session id: `YYYYMMDD-HHmmss-xxxxxx`. */
export function newSessionId(date = new Date()) {
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('');
  const clock = [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('');

  return `${stamp}-${clock}-${randomUUID().slice(0, 6)}`;
}

function validSessionId(id) {
  return typeof id === 'string' && SESSION_ID_PATTERN.test(id);
}

function parseHistoryFile(file) {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(line => line.trim())
      .flatMap(line => {
        try {
          const entry = JSON.parse(line);
          return entry && typeof entry === 'object' ? [entry] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function fileTimestamp(file) {
  try {
    return statSync(file).mtime.toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

function firstLine(text) {
  return text.split('\n').map(line => line.trim()).find(Boolean) ?? '';
}

function describeSession(directory, id) {
  const file = projectSessionPath(directory, id);
  const entries = parseHistoryFile(file);
  const firstUser = entries.find(
    entry => entry.role === 'user' && typeof entry.content === 'string' && entry.content.trim(),
  );
  const lastStamped = [...entries]
    .reverse()
    .find(entry => typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at)));

  return {
    id,
    title: firstUser ? firstLine(firstUser.content).slice(0, SESSION_TITLE_LENGTH) : '',
    messageCount: entries.length,
    turns: entries.filter(entry => entry.role === 'user').length,
    updatedAt: lastStamped ? lastStamped.at : fileTimestamp(file),
  };
}

function listSessionIds(directory) {
  try {
    return readdirSync(projectSessionsDirectory(directory))
      .filter(name => name.endsWith(SESSION_FILE_SUFFIX))
      .map(name => name.slice(0, -SESSION_FILE_SUFFIX.length))
      .filter(validSessionId);
  } catch {
    return [];
  }
}

/**
 * Move a pre-sessions `history.jsonl` into the session store so existing
 * projects keep their conversation. Only runs when no session exists yet.
 */
function migrateLegacyHistory(directory) {
  try {
    const legacyFile = projectHistoryPath(directory);
    if (!existsSync(legacyFile)) return null;
    if (listSessionIds(directory).length > 0) return null;

    const content = readFileSync(legacyFile, 'utf8');
    if (!content.trim()) {
      rmSync(legacyFile, { force: true });
      return null;
    }

    mkdirSync(projectSessionsDirectory(directory), { recursive: true });
    const id = newSessionId(new Date(fileTimestamp(legacyFile)));
    const migrated = content.endsWith('\n') ? content : `${content}\n`;
    writeFileSync(projectSessionPath(directory, id), migrated, {
      encoding: 'utf8',
      mode: 0o600,
    });
    renameSync(legacyFile, join(projectDataDirectory(directory), LEGACY_HISTORY_FILE));

    return id;
  } catch {
    return null;
  }
}

/**
 * Create `<project>/.ragtag` with its project config and a sessions directory.
 * An existing single `history.jsonl` is migrated into a session. Existing
 * files are never overwritten.
 */
export function ensureProject(directory = process.cwd()) {
  try {
    const dataDirectory = projectDataDirectory(directory);
    mkdirSync(dataDirectory, { recursive: true });
    mkdirSync(projectSessionsDirectory(directory), { recursive: true });

    let config = loadProjectConfig(directory);
    let created = false;

    if (!config) {
      const now = new Date().toISOString();
      config = {
        version: PROJECT_CONFIG_VERSION,
        model: null,
        currentSession: null,
        createdAt: now,
        updatedAt: now,
      };
      writeProjectConfig(directory, config);
      created = true;
    }

    const ignoreFile = join(dataDirectory, '.gitignore');
    if (!existsSync(ignoreFile)) {
      // Chat history stays local; config.json can be committed if desired.
      const ignored = ['history.jsonl', LEGACY_HISTORY_FILE, 'sessions/'].join('\n');
      writeFileSync(ignoreFile, `${ignored}\n`, 'utf8');
    }

    const migrated = migrateLegacyHistory(directory);
    if (migrated) {
      config = { ...config, currentSession: migrated, updatedAt: new Date().toISOString() };
      writeProjectConfig(directory, config);
    }

    return { ok: true, directory: dataDirectory, config, created };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Whether a session file exists for this id. */
export function hasSession(directory = process.cwd(), id) {
  return validSessionId(id) && existsSync(projectSessionPath(directory, id));
}

/** Session id stored as the project's active conversation, if it still exists. */
export function currentSessionId(directory = process.cwd()) {
  const config = loadProjectConfig(directory);
  const id = config?.currentSession;

  return hasSession(directory, id) ? id : null;
}

export function setCurrentSession(directory = process.cwd(), id = null) {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  const config = {
    ...ensured.config,
    currentSession: validSessionId(id) ? id : null,
    updatedAt: new Date().toISOString(),
  };

  try {
    writeProjectConfig(directory, config);
    return { ok: true, config };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Create an empty session and make it the active one. */
export function createSession(directory = process.cwd()) {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  let id = newSessionId();
  for (let attempt = 0; attempt < 5 && existsSync(projectSessionPath(directory, id)); attempt += 1) {
    id = newSessionId();
  }

  try {
    writeFileSync(projectSessionPath(directory, id), '', { encoding: 'utf8', mode: 0o600 });
  } catch (error) {
    return { ok: false, error };
  }

  const saved = setCurrentSession(directory, id);
  return saved.ok ? { ok: true, id } : saved;
}

/** Reuse the active session, or start one when the project has none. */
export function ensureSession(directory = process.cwd()) {
  const current = currentSessionId(directory);
  if (current) return { ok: true, id: current, created: false };

  const created = createSession(directory);
  return created.ok ? { ok: true, id: created.id, created: true } : created;
}

/**
 * Sessions for a project, newest first. Metadata is derived from the files so
 * no extra index can fall out of sync.
 */
export function listSessions(directory = process.cwd(), { limit = 0 } = {}) {
  const sessions = listSessionIds(directory)
    .map(id => describeSession(directory, id))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  return { ok: true, sessions: limit > 0 ? sessions.slice(0, limit) : sessions };
}

/** Read the most recent entries of one session. Invalid lines are skipped. */
export function readSession(directory = process.cwd(), id, { limit = 100 } = {}) {
  if (!validSessionId(id)) {
    return { ok: false, entries: [], error: new Error(`Invalid session id: ${id}`) };
  }

  const entries = parseHistoryFile(projectSessionPath(directory, id));
  return { ok: true, entries: limit > 0 ? entries.slice(-limit) : entries };
}

/** Append one JSON line to `<project>/.ragtag/sessions/<id>.jsonl`. */
export function appendSessionEntry(directory = process.cwd(), id, entry) {
  if (!validSessionId(id)) {
    return { ok: false, error: new Error(`Invalid session id: ${id}`) };
  }

  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    const record = { at: new Date().toISOString(), ...entry };
    appendFileSync(projectSessionPath(directory, id), `${JSON.stringify(record)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });

    return { ok: true, entry: record };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Clear one session's messages while keeping the session itself. */
export function clearSession(directory = process.cwd(), id) {
  if (!validSessionId(id)) {
    return { ok: false, error: new Error(`Invalid session id: ${id}`) };
  }

  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    writeFileSync(projectSessionPath(directory, id), '', { encoding: 'utf8', mode: 0o600 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Delete a session file and detach it from the project when it was active. */
export function deleteSession(directory = process.cwd(), id) {
  if (!validSessionId(id)) {
    return { ok: false, error: new Error(`Invalid session id: ${id}`) };
  }

  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    rmSync(projectSessionPath(directory, id), { force: true });
    if (ensured.config.currentSession === id) {
      setCurrentSession(directory, null);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** @deprecated Use appendSessionEntry(); writes to the active session. */
export function appendHistoryEntry(directory = process.cwd(), entry) {
  const target = ensureSession(directory);
  if (!target.ok) return target;
  return appendSessionEntry(directory, target.id, entry);
}

/** @deprecated Use readSession(); reads the active session. */
export function readHistory(directory = process.cwd(), { limit = 100 } = {}) {
  const id = currentSessionId(directory);
  if (!id) return { ok: true, entries: [] };
  return readSession(directory, id, { limit });
}

/** @deprecated Use clearSession(); clears the active session. */
export function clearHistory(directory = process.cwd()) {
  const id = currentSessionId(directory);
  if (!id) return { ok: true };
  return clearSession(directory, id);
}
