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
  readHistory,
  readSession,
  setProjectModel,
  setCurrentSession,
} from '../settings/projectConfig.js';
import {
  projectConfigPath,
  projectDataDirectory,
  projectHistoryPath,
  projectSessionPath,
  projectSessionsDirectory,
} from '../settings/paths.js';

function createFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-project-'));
  const project = join(root, 'project');

  mkdirSync(project);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  return { root, project };
}

test('ensureProject creates project config, sessions dir and a local gitignore', t => {
  const fixture = createFixture(t);
  const result = ensureProject(fixture.project);

  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(existsSync(projectDataDirectory(fixture.project)), true);
  assert.equal(existsSync(projectConfigPath(fixture.project)), true);
  assert.equal(existsSync(projectSessionsDirectory(fixture.project)), true);

  const config = JSON.parse(readFileSync(projectConfigPath(fixture.project), 'utf8'));
  assert.equal(config.version, 1);
  assert.equal(typeof config.createdAt, 'string');

  const ignore = readFileSync(join(projectDataDirectory(fixture.project), '.gitignore'), 'utf8');
  assert.match(ignore, /sessions\//);
});

test('ensureProject is idempotent and preserves existing data', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  const first = loadProjectConfig(fixture.project);
  const second = ensureProject(fixture.project);

  assert.equal(second.created, false);
  assert.equal(loadProjectConfig(fixture.project).createdAt, first.createdAt);
});

test('project config can override the model without being overwritten', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  const configPath = projectConfigPath(fixture.project);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.model = 'deepseek-reasoner';
  writeFileSync(configPath, JSON.stringify(config));

  assert.equal(loadProjectConfig(fixture.project).model, 'deepseek-reasoner');

  ensureProject(fixture.project);
  assert.equal(loadProjectConfig(fixture.project).model, 'deepseek-reasoner');
});

test('setProjectModel writes an override and can clear it again', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);
  const original = loadProjectConfig(fixture.project);

  const saved = setProjectModel(fixture.project, '  deepseek-reasoner  ');
  assert.equal(saved.ok, true);
  assert.equal(saved.config.model, 'deepseek-reasoner');
  assert.equal(loadProjectConfig(fixture.project).model, 'deepseek-reasoner');
  assert.equal(loadProjectConfig(fixture.project).createdAt, original.createdAt);

  const cleared = setProjectModel(fixture.project, '');
  assert.equal(cleared.ok, true);
  assert.equal(cleared.config.model, null);
  assert.equal(loadProjectConfig(fixture.project).model, null);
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

  assert.equal(created.ok, true);
  assert.match(created.id, /^\d{8}-\d{6}-[0-9a-f]{6}$/);
  assert.equal(existsSync(projectSessionPath(fixture.project, created.id)), true);
  assert.equal(currentSessionId(fixture.project), created.id);
  assert.equal(loadProjectConfig(fixture.project).currentSession, created.id);
});

test('sessions keep separate histories and list newest first', t => {
  const fixture = createFixture(t);
  const first = createSession(fixture.project);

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

  writeFileSync(
    projectSessionPath(fixture.project, created.id),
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
  appendSessionEntry(fixture.project, created.id, { role: 'user', content: 'hello' });

  const cleared = clearSession(fixture.project, created.id);
  assert.equal(cleared.ok, true);
  assert.deepEqual(readSession(fixture.project, created.id), { ok: true, entries: [] });
  assert.equal(existsSync(projectSessionPath(fixture.project, created.id)), true);
});

test('deleteSession removes the file and detaches an active session', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);

  const removed = deleteSession(fixture.project, created.id);
  assert.equal(removed.ok, true);
  assert.equal(existsSync(projectSessionPath(fixture.project, created.id)), false);
  assert.equal(currentSessionId(fixture.project), null);
  assert.equal(loadProjectConfig(fixture.project).currentSession, null);
});

test('setCurrentSession ignores sessions that do not exist', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);

  setCurrentSession(fixture.project, '20990101-000000-abcdef');
  assert.equal(currentSessionId(fixture.project), null);

  setCurrentSession(fixture.project, created.id);
  assert.equal(currentSessionId(fixture.project), created.id);
});

test('hasSession only matches ids with an existing session file', t => {
  const fixture = createFixture(t);
  const created = createSession(fixture.project);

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
  assert.equal(first.ok, true);
  assert.equal(first.created, true);

  const second = ensureSession(fixture.project);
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
  assert.equal(project.config.currentSession, currentSessionId(fixture.project));

  const { entries } = readSession(fixture.project, currentSessionId(fixture.project));
  assert.deepEqual(
    entries.map(entry => entry.content),
    ['old question', 'old answer'],
  );

  const { sessions } = listSessions(fixture.project);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].title, 'old question');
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
  assert.equal(cleared.ok, true);
  assert.deepEqual(readHistory(fixture.project), { ok: true, entries: [] });
});

test('readHistory returns an empty list when no session exists', t => {
  const fixture = createFixture(t);

  assert.deepEqual(readHistory(fixture.project), { ok: true, entries: [] });
});
