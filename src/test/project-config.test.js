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
  clearHistory,
  ensureProject,
  loadProjectConfig,
  readHistory,
  setProjectModel,
} from '../settings/projectConfig.js';
import { projectConfigPath, projectDataDirectory, projectHistoryPath } from '../settings/paths.js';

function createFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-project-'));
  const project = join(root, 'project');

  mkdirSync(project);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  return { root, project };
}

test('ensureProject creates project config, history and a local gitignore', t => {
  const fixture = createFixture(t);
  const result = ensureProject(fixture.project);

  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(existsSync(projectDataDirectory(fixture.project)), true);
  assert.equal(existsSync(projectConfigPath(fixture.project)), true);
  assert.equal(existsSync(projectHistoryPath(fixture.project)), true);

  const config = JSON.parse(readFileSync(projectConfigPath(fixture.project), 'utf8'));
  assert.equal(config.version, 1);
  assert.equal(typeof config.createdAt, 'string');

  const ignore = readFileSync(join(projectDataDirectory(fixture.project), '.gitignore'), 'utf8');
  assert.match(ignore, /history\.jsonl/);
});

test('ensureProject is idempotent and preserves existing data', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  const first = loadProjectConfig(fixture.project);
  const second = ensureProject(fixture.project);

  assert.equal(second.created, false);
  assert.equal(loadProjectConfig(fixture.project).createdAt, first.createdAt);
});

test('history entries are appended and read back in order', t => {
  const fixture = createFixture(t);

  appendHistoryEntry(fixture.project, { role: 'user', content: 'hello' });
  appendHistoryEntry(fixture.project, { role: 'assistant', content: 'hi' });

  const { ok, entries } = readHistory(fixture.project);
  assert.equal(ok, true);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].content, 'hello');
  assert.equal(entries[1].content, 'hi');
  assert.equal(typeof entries[0].at, 'string');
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

test('readHistory ignores corrupt lines and respects the limit', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);

  writeFileSync(
    projectHistoryPath(fixture.project),
    [
      JSON.stringify({ role: 'user', content: 'one' }),
      '{ broken',
      JSON.stringify({ role: 'assistant', content: 'two' }),
      '',
      JSON.stringify({ role: 'user', content: 'three' }),
    ].join('\n'),
  );

  const { entries } = readHistory(fixture.project, { limit: 2 });
  assert.deepEqual(
    entries.map(entry => entry.content),
    ['two', 'three'],
  );
});

test('readHistory returns an empty list when no history exists', t => {
  const fixture = createFixture(t);

  assert.deepEqual(readHistory(fixture.project), { ok: true, entries: [] });
});

test('loadProjectConfig returns null for a corrupt project config', t => {
  const fixture = createFixture(t);
  ensureProject(fixture.project);
  writeFileSync(projectConfigPath(fixture.project), 'not json');

  assert.equal(loadProjectConfig(fixture.project), null);
});


test('clearHistory empties the persisted conversation', t => {
  const fixture = createFixture(t);
  appendHistoryEntry(fixture.project, { role: 'user', content: 'hello' });
  assert.equal(readHistory(fixture.project).entries.length, 1);

  const cleared = clearHistory(fixture.project);
  assert.equal(cleared.ok, true);
  assert.deepEqual(readHistory(fixture.project), { ok: true, entries: [] });
});
