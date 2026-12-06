import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  appendFileSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type {
  AppendSessionEntryResult,
  CreateSessionResult,
  EnsureProjectResult,
  EnsureSessionResult,
  ProjectConfig,
  ProjectState,
  SessionEntriesResult,
  SessionEntry,
  SessionListSuccess,
  SessionSummary,
  SetCurrentSessionResult,
  SetProjectModelResult,
  SimpleResult,
} from './types.js';
import {
  canonicalDirectory,
  legacyArchiveDirectory,
  projectConfigPath,
  projectDataDirectory,
  projectHistoryPath,
  projectLegacySessionPath,
  projectLegacySessionsDirectory,
  projectMetadataPath,
  projectStatePath,
  projectStoreDirectory,
  sessionPath,
  sessionsDirectory,
} from './paths.js';

export const PROJECT_CONFIG_VERSION = 2;
export const PROJECT_STATE_VERSION = 1;

const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const LEGACY_HISTORY_FILE = 'history.jsonl.legacy';
const SESSION_TITLE_LENGTH = 60;
const SESSION_FILE_SUFFIX = '.jsonl';
const GENERATED_IGNORE_FILES = new Set<string>([
  ['history.jsonl', LEGACY_HISTORY_FILE, 'sessions/'].join('\n'),
  'history.jsonl',
]);

export function emptyProjectConfig(): ProjectConfig {
  return {
    version: PROJECT_CONFIG_VERSION,
    model: null,
    createdAt: null,
    updatedAt: null,
  };
}

function readRawProjectConfig(directory: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(projectConfigPath(directory), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Project config only carries project-wide settings that are safe to commit and
 * share. Conversations and the active session live in the user store instead.
 */
export function loadProjectConfig(directory: string = process.cwd()): ProjectConfig | null {
  const parsed = readRawProjectConfig(directory);
  if (!parsed) return null;

  return {
    version: PROJECT_CONFIG_VERSION,
    model: typeof parsed.model === 'string' && parsed.model ? parsed.model : null,
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
  };
}

function writeProjectConfig(directory: string, config: ProjectConfig): void {
  writeFileSync(projectConfigPath(directory), `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function emptyProjectState(): ProjectState {
  return {
    version: PROJECT_STATE_VERSION,
    currentSession: null,
    updatedAt: null,
  };
}

/** Per-user project state such as the active session; never committed. */
export function loadProjectState(directory: string = process.cwd()): ProjectState {
  try {
    const parsed: unknown = JSON.parse(readFileSync(projectStatePath(directory), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return emptyProjectState();

    const record = parsed as Record<string, unknown>;

    return {
      version: PROJECT_STATE_VERSION,
      currentSession:
        typeof record.currentSession === 'string' && validSessionId(record.currentSession)
          ? record.currentSession
          : null,
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : null,
    };
  } catch {
    return emptyProjectState();
  }
}

function writeProjectState(directory: string, state: ProjectState): void {
  writeFileSync(projectStatePath(directory), `${JSON.stringify(state, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

/** Set or clear the project-level model override. Passing null clears it. */
export function setProjectModel(
  directory: string = process.cwd(),
  model: unknown,
): SetProjectModelResult {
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

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Sortable session id: `YYYYMMDD-HHmmss-xxxxxx`. */
export function newSessionId(date: Date = new Date()): string {
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('');
  const clock = [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('');

  return `${stamp}-${clock}-${randomUUID().slice(0, 6)}`;
}

function validSessionId(id: unknown): id is string {
  return typeof id === 'string' && SESSION_ID_PATTERN.test(id);
}

function parseHistoryFile(file: string): SessionEntry[] {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(line => line.trim())
      .flatMap(line => {
        try {
          const entry: unknown = JSON.parse(line);
          return entry && typeof entry === 'object' ? [entry as SessionEntry] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function fileTimestamp(file: string): string {
  try {
    return statSync(file).mtime.toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

function firstLine(text: string): string {
  return text.split('\n').map(line => line.trim()).find(Boolean) ?? '';
}

function describeSession(directory: string, id: string): SessionSummary {
  const file = sessionPath(directory, id);
  const entries = parseHistoryFile(file);
  const firstUser = entries.find(
    (entry): entry is SessionEntry & { content: string } =>
      entry.role === 'user' &&
      typeof entry.content === 'string' &&
      Boolean(entry.content.trim()),
  );
  const lastStamped = [...entries]
    .reverse()
    .find(
      (entry): entry is SessionEntry & { at: string } =>
        typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at)),
    );

  return {
    id,
    title: firstUser ? firstLine(firstUser.content).slice(0, SESSION_TITLE_LENGTH) : '',
    messageCount: entries.length,
    turns: entries.filter(entry => entry.role === 'user').length,
    updatedAt: lastStamped ? lastStamped.at : fileTimestamp(file),
  };
}

function sessionIdsIn(directory: string): string[] {
  try {
    return readdirSync(directory)
      .filter(name => name.endsWith(SESSION_FILE_SUFFIX))
      .map(name => name.slice(0, -SESSION_FILE_SUFFIX.length))
      .filter(validSessionId);
  } catch {
    return [];
  }
}

function listSessionIds(directory: string): string[] {
  return sessionIdsIn(sessionsDirectory(directory));
}

function listLegacySessionIds(directory: string): string[] {
  return sessionIdsIn(projectLegacySessionsDirectory(directory));
}

/** Copy a file into the user store, remove the project copy. Cross-device safe. */
function moveFile(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  copyFileSync(source, target);
  chmodSync(target, 0o600);
  rmSync(source, { force: true });
}

function sameContents(left: string, right: string): boolean {
  try {
    if (statSync(left).size !== statSync(right).size) return false;
    return readFileSync(left).equals(readFileSync(right));
  } catch {
    return false;
  }
}

function archiveLegacyHistoryFile(directory: string, file: string): void {
  const archive = legacyArchiveDirectory(directory);
  mkdirSync(archive, { recursive: true, mode: 0o700 });

  let target = join(archive, LEGACY_HISTORY_FILE);
  if (existsSync(target)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    target = join(archive, `history-${stamp}.jsonl.legacy`);
  }

  moveFile(file, target);
}

function writeProjectMetadata(directory: string): void {
  if (existsSync(projectMetadataPath(directory))) return;

  const now = new Date().toISOString();
  writeFileSync(
    projectMetadataPath(directory),
    `${JSON.stringify(
      {
        version: 1,
        path: canonicalDirectory(directory),
        name: basename(canonicalDirectory(directory)),
        createdAt: now,
        updatedAt: now,
      },
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  );
}

function ensureProjectStore(directory: string): string {
  const store = projectStoreDirectory(directory);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  mkdirSync(sessionsDirectory(directory), { recursive: true, mode: 0o700 });
  writeProjectMetadata(directory);
  return store;
}

const MIGRATION_GUARD = new Set<string>();

function hasLegacyData(directory: string): boolean {
  return (
    existsSync(projectLegacySessionsDirectory(directory)) ||
    existsSync(projectHistoryPath(directory)) ||
    existsSync(join(projectDataDirectory(directory), LEGACY_HISTORY_FILE))
  );
}

/**
 * Reading or resuming a session must still find project-local conversations
 * created by older versions, before any write has run `ensureProject`. Perform
 * the same one-time move lazily so `--resume <legacy id>` keeps working.
 */
function migrateIfNeeded(directory: string): boolean {
  if (!hasLegacyData(directory)) return false;

  const key = canonicalDirectory(directory);
  if (MIGRATION_GUARD.has(key)) return false;

  MIGRATION_GUARD.add(key);
  try {
    return ensureProject(directory).ok;
  } finally {
    MIGRATION_GUARD.delete(key);
  }
}

/**
 * Move conversations that older versions wrote inside `<project>/.ragtag` into
 * the user store. Runs on every ensure but only touches data it recognizes.
 */
function migrateLegacyData(directory: string): void {
  const rawConfig = readRawProjectConfig(directory);
  const legacyCurrent =
    rawConfig && typeof rawConfig.currentSession === 'string' ? rawConfig.currentSession : null;

  // One file per conversation, moved as-is so ids and titles survive.
  for (const id of listLegacySessionIds(directory)) {
    const source = projectLegacySessionPath(directory, id);
    const target = sessionPath(directory, id);
    if (existsSync(target)) {
      if (sameContents(source, target)) rmSync(source, { force: true });
      continue;
    }
    moveFile(source, target);
  }

  const legacySessionsDirectory = projectLegacySessionsDirectory(directory);
  try {
    if (readdirSync(legacySessionsDirectory).length === 0) rmdirSync(legacySessionsDirectory);
  } catch {
    // Missing or non-empty: keep whatever is there.
  }

  // Pre-session history becomes a session, but only when the store is empty so
  // an old file can never be imported twice.
  let migratedHistoryId: string | null = null;
  const legacyHistory = projectHistoryPath(directory);
  if (existsSync(legacyHistory)) {
    if (listSessionIds(directory).length > 0) {
      archiveLegacyHistoryFile(directory, legacyHistory);
    } else {
      const content = readFileSync(legacyHistory, 'utf8');
      if (!content.trim()) {
        rmSync(legacyHistory, { force: true });
      } else {
        migratedHistoryId = newSessionId(new Date(fileTimestamp(legacyHistory)));
        writeFileSync(
          sessionPath(directory, migratedHistoryId),
          content.endsWith('\n') ? content : `${content}\n`,
          { encoding: 'utf8', mode: 0o600 },
        );
        archiveLegacyHistoryFile(directory, legacyHistory);
      }
    }
  }

  // Older archives also lived in the project; keep them with the session store.
  const projectArchive = join(projectDataDirectory(directory), LEGACY_HISTORY_FILE);
  if (existsSync(projectArchive)) {
    archiveLegacyHistoryFile(directory, projectArchive);
  }

  // Adopt the old active session, preferring the one that actually exists.
  let state = loadProjectState(directory);
  if (!state.currentSession) {
    const preferred = validSessionId(legacyCurrent) && hasSession(directory, legacyCurrent)
      ? legacyCurrent
      : migratedHistoryId;
    if (preferred) {
      state = { ...state, currentSession: preferred, updatedAt: new Date().toISOString() };
      writeProjectState(directory, state);
    }
  }

  // Drop `currentSession` from project config now that it lives in user state.
  if (rawConfig && Object.hasOwn(rawConfig, 'currentSession')) {
    const config = loadProjectConfig(directory) ?? emptyProjectConfig();
    writeProjectConfig(directory, {
      ...config,
      version: PROJECT_CONFIG_VERSION,
      updatedAt: new Date().toISOString(),
    });
  }

  // Older versions generated this file to hide conversations from git; the
  // conversations are gone now, so remove only the exact generated content.
  const ignoreFile = join(projectDataDirectory(directory), '.gitignore');
  try {
    if (GENERATED_IGNORE_FILES.has(readFileSync(ignoreFile, 'utf8').trim())) {
      rmSync(ignoreFile, { force: true });
    }
  } catch {
    // No generated ignore file.
  }
}

/**
 * Create `<project>/.ragtag` for project-wide config and the user-owned session
 * store. Legacy conversations inside the project are migrated out of the tree.
 */
export function ensureProject(directory: string = process.cwd()): EnsureProjectResult {
  try {
    const dataDirectory = projectDataDirectory(directory);
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });

    let config: ProjectConfig | null = loadProjectConfig(directory);
    let created = false;

    if (!config) {
      const now = new Date().toISOString();
      config = {
        version: PROJECT_CONFIG_VERSION,
        model: null,
        createdAt: now,
        updatedAt: now,
      };
      writeProjectConfig(directory, config);
      created = true;
    }

    const store = ensureProjectStore(directory);
    migrateLegacyData(directory);

    return {
      ok: true,
      directory: dataDirectory,
      store,
      config: loadProjectConfig(directory) ?? config,
      created,
    };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Whether a session file exists for this id. */
export function hasSession(directory: string = process.cwd(), id: unknown): boolean {
  if (!validSessionId(id)) return false;
  if (existsSync(sessionPath(directory, id))) return true;

  migrateIfNeeded(directory);
  return existsSync(sessionPath(directory, id));
}

/** Session id stored as the project's active conversation, if it still exists. */
export function currentSessionId(directory: string = process.cwd()): string | null {
  const state = loadProjectState(directory);
  const id = state.currentSession;

  return hasSession(directory, id) ? id : null;
}

export function setCurrentSession(
  directory: string = process.cwd(),
  id: unknown = null,
): SetCurrentSessionResult {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  const state: ProjectState = {
    ...loadProjectState(directory),
    currentSession: validSessionId(id) ? id : null,
    updatedAt: new Date().toISOString(),
  };

  try {
    writeProjectState(directory, state);
    return { ok: true, state };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Create an empty session and make it the active one. */
export function createSession(directory: string = process.cwd()): CreateSessionResult {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  let id = newSessionId();
  for (let attempt = 0; attempt < 5 && existsSync(sessionPath(directory, id)); attempt += 1) {
    id = newSessionId();
  }

  try {
    writeFileSync(sessionPath(directory, id), '', { encoding: 'utf8', mode: 0o600 });
  } catch (error) {
    return { ok: false, error };
  }

  const saved = setCurrentSession(directory, id);
  return saved.ok ? { ok: true, id } : saved;
}

/** Reuse the active session, or start one when the project has none. */
export function ensureSession(directory: string = process.cwd()): EnsureSessionResult {
  const current = currentSessionId(directory);
  if (current) return { ok: true, id: current, created: false };

  const created = createSession(directory);
  return created.ok ? { ok: true, id: created.id, created: true } : created;
}

/**
 * Sessions for a project, newest first. Metadata is derived from the files so
 * no extra index can fall out of sync.
 */
export function listSessions(
  directory: string = process.cwd(),
  { limit = 0 }: { limit?: number } = {},
): SessionListSuccess {
  migrateIfNeeded(directory);
  const sessions = listSessionIds(directory)
    .map(id => describeSession(directory, id))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  return { ok: true, sessions: limit > 0 ? sessions.slice(0, limit) : sessions };
}

/** Read the most recent entries of one session. Invalid lines are skipped. */
export function readSession(
  directory: string = process.cwd(),
  id: string,
  { limit = 100 }: { limit?: number } = {},
): SessionEntriesResult {
  if (!validSessionId(id)) {
    return { ok: false, entries: [], error: new Error(`Invalid session id: ${id}`) };
  }

  migrateIfNeeded(directory);
  const entries = parseHistoryFile(sessionPath(directory, id));
  return { ok: true, entries: limit > 0 ? entries.slice(-limit) : entries };
}

/** Append one JSON line to the project's session file in the user store. */
export function appendSessionEntry(
  directory: string = process.cwd(),
  id: string,
  entry: SessionEntry,
): AppendSessionEntryResult {
  if (!validSessionId(id)) {
    return { ok: false, error: new Error(`Invalid session id: ${id}`) };
  }

  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    const record: SessionEntry = { at: new Date().toISOString(), ...entry };
    appendFileSync(sessionPath(directory, id), `${JSON.stringify(record)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });

    return { ok: true, entry: record };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Clear one session's messages while keeping the session itself. */
export function clearSession(directory: string = process.cwd(), id: string): SimpleResult {
  if (!validSessionId(id)) {
    return { ok: false, error: new Error(`Invalid session id: ${id}`) };
  }

  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    writeFileSync(sessionPath(directory, id), '', { encoding: 'utf8', mode: 0o600 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Delete a session file and detach it from the project when it was active. */
export function deleteSession(directory: string = process.cwd(), id: string): SimpleResult {
  if (!validSessionId(id)) {
    return { ok: false, error: new Error(`Invalid session id: ${id}`) };
  }

  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    rmSync(sessionPath(directory, id), { force: true });
    if (loadProjectState(directory).currentSession === id) {
      setCurrentSession(directory, null);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** @deprecated Use appendSessionEntry(); writes to the active session. */
export function appendHistoryEntry(
  directory: string = process.cwd(),
  entry: SessionEntry,
): AppendSessionEntryResult {
  const target = ensureSession(directory);
  if (!target.ok) return target;
  return appendSessionEntry(directory, target.id, entry);
}

/** @deprecated Use readSession(); reads the active session. */
export function readHistory(
  directory: string = process.cwd(),
  { limit = 100 }: { limit?: number } = {},
): SessionEntriesResult {
  const id = currentSessionId(directory);
  if (!id) return { ok: true, entries: [] };
  return readSession(directory, id, { limit });
}

/** @deprecated Use clearSession(); clears the active session. */
export function clearHistory(directory: string = process.cwd()): SimpleResult {
  const id = currentSessionId(directory);
  if (!id) return { ok: true };
  return clearSession(directory, id);
}
