import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import {
  appendHistoryEntry,
  appendSessionEntry,
  clearHistory,
  clearSession,
  createSession,
  currentSessionId,
  deleteSession,
  ensureProject,
  ensureSession,
  hasSession,
  listSessions,
  loadProjectConfig,
  loadProjectState,
  readHistory,
  readSession,
  setProjectModel,
  setCurrentSession,
} from '../settings/projectConfig.js';
import {
  legacyArchiveDirectory,
  projectConfigPath,
  projectDataDirectory,
  projectHistoryPath,
  projectKey,
  projectLegacySessionPath,
  projectLegacySessionsDirectory,
  projectMetadataPath,
  projectStoreDirectory,
  sessionPath,
  sessionsDirectory,
} from '../settings/paths.js';
import type { ProjectConfig } from '../settings/types.js';

function readConfig(directory: string): ProjectConfig {
  const config = loadProjectConfig(directory);
  assert.ok(config, `missing project config in ${directory}`);
  return config;
}

function createFixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-project-'));
  const project = join(root, 'project');
  const home = join(root, 'home');
  const previousHome = process.env.RAGTAG_HOME;

  mkdirSync(project);
  process.env.RAGTAG_HOME = home;

  t.after(() => {
    if (previousHome === undefined) {
      delete process.env.RAGTAG_HOME;
    } else {
      process.env.RAGTAG_HOME = previousHome;
    }
    rmSync(root, { recursive: true, force: true });
  });

  return { root, home, project };
}

test('ensureProject creates project config and a user-owned session store', t => {
  const fixture = createFixture(t);
  const result = ensureProject(fixture.project);

  assert.ok(result.ok);
  assert.equal(result.created, true);
  assert.equal(existsSync(projectDataDirectory(fixture.project)), true);
  assert.equal(existsSync(projectConfigPath(fixture.project)), true);

  // Conversations live under the user home, never inside the repository.
  assert.equal(existsSync(sessionsDirectory(fixture.project)), true);
  assert.equal(existsSync(projectStoreDirectory(fixture.project)), true);
  assert.equal(existsSync(projectMetadataPath(fixture.project)), true);
  assert.equal(existsSync(projectLegacySessionsDirectory(fixture.project)), false);

  const config = JSON.parse(readFileSync(projectConfigPath(fixture.project), 'utf8'));
  assert.equal(config.version, 2);
  assert.equal(typeof config.createdAt, 'string');
  assert.equal(Object.hasOwn(config, 'currentSession'), false);

  const metadata = JSON.parse(readFileSync(projectMetadataPath(fixture.project), 'utf8'));
  assert.equal(metadata.path, fixture.project);
});

test('ensureProject no longer creates a project-local gitignore', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  assert.equal(existsSync(join(projectDataDirectory(fixture.project), '.gitignore')), false);
});

test('ensureProject is idempotent and preserves existing data', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  const first = readConfig(fixture.project);
  const second = ensureProject(fixture.project);
  assert.ok(second.ok);

  assert.equal(second.created, false);
  assert.equal(readConfig(fixture.project).createdAt, first.createdAt);
});

test('project config can override the model without being overwritten', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  const configPath = projectConfigPath(fixture.project);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.model = 'deepseek-reasoner';
  writeFileSync(configPath, JSON.stringify(config));

  assert.equal(readConfig(fixture.project).model, 'deepseek-reasoner');

  ensureProject(fixture.project);
  assert.equal(readConfig(fixture.project).model, 'deepseek-reasoner');
});

test('setProjectModel writes an override and can clear it again', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);
  const original = readConfig(fixture.project);

  const saved = setProjectModel(fixture.project, '  deepseek-reasoner  ');
  assert.ok(saved.ok);
  assert.equal(saved.config.model, 'deepseek-reasoner');
  assert.equal(readConfig(fixture.project).model, 'deepseek-reasoner');
  assert.equal(readConfig(fixture.project).createdAt, original.createdAt);

  const cleared = setProjectModel(fixture.project, '');
  assert.ok(cleared.ok);
  assert.equal(cleared.config.model, null);
  assert.equal(readConfig(fixture.project).model, null);
});

test('loadProjectConfig returns null for a corrupt project config', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);
  writeFileSync(projectConfigPath(fixture.project), 'not json');

  assert.equal(loadProjectConfig(fixture.project), null);
});

test('createSession starts an empty conversation and makes it active', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);

  assert.ok(created.ok);
  assert.match(created.id, /^\d{8}-\d{6}-[0-9a-f]{6}$/);
  assert.equal(existsSync(sessionPath(fixture.project, created.id)), true);
  assert.equal(existsSync(projectLegacySessionsDirectory(fixture.project)), false);
  assert.equal(currentSessionId(fixture.project), created.id);
  assert.equal(loadProjectState(fixture.project).currentSession, created.id);

  // The active session is per-user state, not committed project config.
  assert.equal(Object.hasOwn(readConfig(fixture.project), 'currentSession'), false);
});

test('sessions keep separate histories and list newest first', t => {
  const fixture = createFixture(t);
  const first = createSession(fixture.project);
  assert.ok(first.ok);

  appendSessionEntry(fixture.project, first.id, {
    at: '2024-01-01T10:00:00.000Z',
    role: 'user',
    content: 'first question',
  });
  appendSessionEntry(fixture.project, first.id, {
    at: '2024-01-01T10:00:01.000Z',
    role: 'assistant',
    content: 'first answer',
  });

  const second = createSession(fixture.project);
  assert.ok(second.ok);
  appendSessionEntry(fixture.project, second.id, {
    at: '2024-02-01T10:00:00.000Z',
    role: 'user',
    content: 'second question',
  });

  assert.deepEqual(
    readSession(fixture.project, first.id).entries.map(entry => entry.content),
    ['first question', 'first answer'],
  );
  assert.deepEqual(
    readSession(fixture.project, second.id).entries.map(entry => entry.content),
    ['second question'],
  );

  const { sessions } = listSessions(fixture.project);
  assert.equal(sessions.length, 2);
  assert.equal(sessions[1].id, first.id);
  assert.equal(sessions[1].title, 'first question');
  assert.equal(sessions[1].turns, 1);
  assert.equal(sessions[0].id, second.id);
  assert.equal(sessions[0].title, 'second question');
});

test('readSession ignores corrupt lines and respects the limit', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);
  assert.ok(created.ok);

  writeFileSync(
    sessionPath(fixture.project, created.id),
    [
      JSON.stringify({ role: 'user', content: 'one' }),
      '{ broken',
      JSON.stringify({ role: 'assistant', content: 'two' }),
      '',
      JSON.stringify({ role: 'user', content: 'three' }),
    ].join('\n'),
  );

  const { entries } = readSession(fixture.project, created.id, { limit: 2 });
  assert.deepEqual(
    entries.map(entry => entry.content),
    ['two', 'three'],
  );
});

test('readSession rejects ids that could escape the sessions directory', t => {
  const fixture = createFixture(t);

  assert.equal(readSession(fixture.project, '../config').ok, false);
  assert.equal(appendSessionEntry(fixture.project, '../config', { role: 'user' }).ok, false);
  assert.equal(deleteSession(fixture.project, '../config').ok, false);
});

test('clearSession empties one conversation but keeps the file', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);
  assert.ok(created.ok);
  appendSessionEntry(fixture.project, created.id, { role: 'user', content: 'hello' });

  const cleared = clearSession(fixture.project, created.id);
  assert.ok(cleared.ok);
  assert.deepEqual(readSession(fixture.project, created.id), { ok: true, entries: [] });
  assert.equal(existsSync(sessionPath(fixture.project, created.id)), true);
});

test('deleteSession removes the file and detaches an active session', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);
  assert.ok(created.ok);

  const removed = deleteSession(fixture.project, created.id);
  assert.ok(removed.ok);
  assert.equal(existsSync(sessionPath(fixture.project, created.id)), false);
  assert.equal(currentSessionId(fixture.project), null);
  assert.equal(loadProjectState(fixture.project).currentSession, null);
});

test('setCurrentSession ignores sessions that do not exist', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);
  assert.ok(created.ok);

  setCurrentSession(fixture.project, '20990101-000000-abcdef');
  assert.equal(currentSessionId(fixture.project), null);

  setCurrentSession(fixture.project, created.id);
  assert.equal(currentSessionId(fixture.project), created.id);
});

test('hasSession only matches ids with an existing session file', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);
  assert.ok(created.ok);

  assert.equal(hasSession(fixture.project, created.id), true);
  assert.equal(hasSession(fixture.project, '20990101-000000-abcdef'), false);
  assert.equal(hasSession(fixture.project, '../config'), false);
  assert.equal(hasSession(fixture.project, null), false);
});

test('ensureSession reuses the active session or creates one', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);
  assert.equal(currentSessionId(fixture.project), null);

  const first = ensureSession(fixture.project);
  assert.ok(first.ok);
  assert.equal(first.created, true);

  const second = ensureSession(fixture.project);
  assert.ok(second.ok);
  assert.equal(second.id, first.id);
  assert.equal(second.created, false);
});

test('a legacy history.jsonl is migrated into the first session', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  writeFileSync(
    projectHistoryPath(fixture.project),
    [
      JSON.stringify({ at: '2024-01-01T10:00:00.000Z', role: 'user', content: 'old question' }),
      JSON.stringify({ at: '2024-01-01T10:00:05.000Z', role: 'assistant', content: 'old answer' }),
      '',
    ].join('\n'),
  );

  const project = ensureProject(fixture.project);
  assert.equal(existsSync(projectHistoryPath(fixture.project)), false);
  assert.ok(project.ok);
  assert.equal(typeof currentSessionId(fixture.project), 'string');
  assert.equal(loadProjectState(fixture.project).currentSession, currentSessionId(fixture.project));
  assert.equal(Object.hasOwn(readConfig(fixture.project), 'currentSession'), false);

  const activeId = currentSessionId(fixture.project);
  assert.ok(activeId);
  const { entries } = readSession(fixture.project, activeId);
  assert.deepEqual(
    entries.map(entry => entry.content),
    ['old question', 'old answer'],
  );

  const { sessions } = listSessions(fixture.project);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].title, 'old question');

  assert.equal(
    existsSync(join(legacyArchiveDirectory(fixture.project), 'history.jsonl.legacy')),
    true,
  );
});

test('legacy project sessions are moved out of the repository', t => {
  const fixture = createFixture(t);
  const legacyId = '20240101-100000-abcdef';

  mkdirSync(projectLegacySessionsDirectory(fixture.project), { recursive: true });
  writeFileSync(
    projectLegacySessionPath(fixture.project, legacyId),
    `${JSON.stringify({ at: '2024-01-01T10:00:00.000Z', role: 'user', content: 'old chat' })}\n`,
  );

  // Simulate the old config, which stored the active session in the project.
  mkdirSync(projectDataDirectory(fixture.project), { recursive: true });
  writeFileSync(
    projectConfigPath(fixture.project),
    JSON.stringify({
      version: 1,
      model: 'deepseek-chat',
      currentSession: legacyId,
      createdAt: '2024-01-01T09:00:00.000Z',
      updatedAt: '2024-01-01T10:00:00.000Z',
    }),
  );

  const ensured = ensureProject(fixture.project);
  assert.ok(ensured.ok);

  assert.equal(existsSync(sessionPath(fixture.project, legacyId)), true);
  assert.equal(existsSync(projectLegacySessionsDirectory(fixture.project)), false);
  assert.equal(loadProjectState(fixture.project).currentSession, legacyId);
  assert.equal(readConfig(fixture.project).model, 'deepseek-chat');
  assert.equal(Object.hasOwn(readConfig(fixture.project), 'currentSession'), false);

  assert.deepEqual(
    readSession(fixture.project, legacyId).entries.map(entry => entry.content),
    ['old chat'],
  );
});

test('old history archives and generated gitignores leave .ragtag', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  const dataDirectory = projectDataDirectory(fixture.project);
  writeFileSync(join(dataDirectory, 'history.jsonl.legacy'), '{"role":"user","content":"old"}\n');
  writeFileSync(
    join(dataDirectory, '.gitignore'),
    `${['history.jsonl', 'history.jsonl.legacy', 'sessions/'].join('\n')}\n`,
  );

  ensureProject(fixture.project);

  assert.equal(existsSync(join(dataDirectory, 'history.jsonl.legacy')), false);
  assert.equal(existsSync(join(dataDirectory, '.gitignore')), false);
  assert.equal(
    existsSync(join(legacyArchiveDirectory(fixture.project), 'history.jsonl.legacy')),
    true,
  );

  // The oldest releases generated a one-line ignore file.
  writeFileSync(join(dataDirectory, '.gitignore'), 'history.jsonl\n');
  ensureProject(fixture.project);
  assert.equal(existsSync(join(dataDirectory, '.gitignore')), false);
});

test('reading or resuming migrates legacy sessions before ensureProject runs', t => {
  const fixture = createFixture(t);
  const legacyId = '20240101-100000-abcdef';

  mkdirSync(projectLegacySessionsDirectory(fixture.project), { recursive: true });
  writeFileSync(
    projectLegacySessionPath(fixture.project, legacyId),
    `${JSON.stringify({ at: '2024-01-01T10:00:00.000Z', role: 'user', content: 'resume me' })}\n`,
  );

  assert.equal(hasSession(fixture.project, legacyId), true);
  assert.equal(existsSync(sessionPath(fixture.project, legacyId)), true);

  const { sessions } = listSessions(fixture.project);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, legacyId);
  assert.deepEqual(
    readSession(fixture.project, legacyId).entries.map(entry => entry.content),
    ['resume me'],
  );
});

test('projects with the same basename keep separate session stores', t => {
  const fixture = createFixture(t);
  const first = join(fixture.root, 'one', 'project');
  const second = join(fixture.root, 'two', 'project');
  mkdirSync(first, { recursive: true });
  mkdirSync(second, { recursive: true });

  ensureProject(first);
  ensureProject(second);

  assert.notEqual(projectKey(first), projectKey(second));
  assert.notEqual(projectStoreDirectory(first), projectStoreDirectory(second));
});

test('legacy history helpers read and write the active session', t => {
  const fixture = createFixture(t);
  assert.equal(readHistory(fixture.project).entries.length, 0);

  appendHistoryEntry(fixture.project, { role: 'user', content: 'hello' });
  appendHistoryEntry(fixture.project, { role: 'assistant', content: 'hi' });

  const { entries } = readHistory(fixture.project);
  assert.deepEqual(
    entries.map(entry => entry.content),
    ['hello', 'hi'],
  );

  const cleared = clearHistory(fixture.project);
  assert.ok(cleared.ok);
  assert.deepEqual(readHistory(fixture.project), { ok: true, entries: [] });
});

test('readHistory returns an empty list when no session exists', t => {
  const fixture = createFixture(t);

  assert.deepEqual(readHistory(fixture.project), { ok: true, entries: [] });
});
