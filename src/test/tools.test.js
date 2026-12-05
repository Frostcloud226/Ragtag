import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PERMISSIONS } from '../settings/globalConfig.js';
import { executeTool, toolsForSession } from '../ai/tools.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('tools follow mode and permission level', () => {
  assert.equal(toolsForSession({ mode: 'chat', trusted: false }).length, 0);
  assert.deepEqual(
    toolsForSession({
      mode: 'agent',
      trusted: true,
      permission: PERMISSIONS.READ_ONLY,
    }).map(tool => tool.name),
    ['read_file', 'list_files'],
  );
  assert.deepEqual(
    toolsForSession({
      mode: 'agent',
      trusted: true,
      permission: PERMISSIONS.WORKSPACE,
    }).map(tool => tool.name),
    ['read_file', 'write_file', 'edit_file', 'list_files'],
  );
  assert.deepEqual(
    toolsForSession({
      mode: 'agent',
      trusted: true,
      permission: PERMISSIONS.FULL,
    }).map(tool => tool.name),
    ['read_file', 'write_file', 'edit_file', 'list_files', 'run_command'],
  );
});

test('web_search is exposed in chat-only mode and at every permission level', () => {
  assert.deepEqual(
    toolsForSession({ mode: 'chat', trusted: false, searchEnabled: true }).map(
      tool => tool.name,
    ),
    ['web_search'],
  );
  assert.deepEqual(
    toolsForSession({ mode: 'chat', trusted: false, searchEnabled: false }),
    [],
  );

  for (const permission of [
    PERMISSIONS.READ_ONLY,
    PERMISSIONS.WORKSPACE,
    PERMISSIONS.FULL,
  ]) {
    const names = toolsForSession({
      mode: 'agent',
      trusted: true,
      permission,
      searchEnabled: true,
    }).map(tool => tool.name);

    assert.ok(names.includes('web_search'), `missing web_search for ${permission}`);
  }
});

test('web_search returns normalized results through the tool layer', async t => {
  const root = fixture(t);
  const search = {
    provider: 'tavily',
    maxResults: 5,
    apiKeys: { tavily: 'tvly-test' },
    baseUrls: {},
  };

  const result = await executeTool(
    'web_search',
    { query: 'ragtag agent', max_results: 1 },
    {
      cwd: root,
      search,
      env: {},
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://api.tavily.com/search');
        assert.equal(init.headers.authorization, 'Bearer tvly-test');
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Ragtag',
                url: 'https://example.com/ragtag',
                content: 'A terminal agent.',
                published_date: '2026-01-01',
              },
            ],
          }),
          { status: 200 },
        );
      },
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.meta.kind, 'search');
  assert.equal(result.meta.count, 1);
  assert.match(result.output, /Ragtag/);
  assert.match(result.output, /https:\/\/example\.com\/ragtag/);
});

test('web_search reports missing configuration as a tool error', async t => {
  const result = await executeTool(
    'web_search',
    { query: 'ragtag' },
    { cwd: fixture(t), search: { provider: 'off' } },
  );

  assert.equal(result.ok, false);
  assert.match(result.output, /not configured/);
});

test('write, read, edit and list tools operate inside the project root', async t => {
  const root = fixture(t);

  const written = await executeTool(
    'write_file',
    { path: 'src/a.txt', content: 'one\ntwo\n' },
    { cwd: root },
  );
  assert.equal(written.ok, true);
  assert.equal(written.meta.added, 3);
  assert.equal(readFileSync(join(root, 'src/a.txt'), 'utf8'), 'one\ntwo\n');

  const read = await executeTool('read_file', { path: 'src/a.txt', offset: 2, limit: 1 }, { cwd: root });
  assert.equal(read.ok, true);
  assert.equal(read.output, 'two');

  const edited = await executeTool(
    'edit_file',
    { path: 'src/a.txt', old_string: 'two', new_string: 'three' },
    { cwd: root },
  );
  assert.equal(edited.ok, true);
  assert.equal(readFileSync(join(root, 'src/a.txt'), 'utf8'), 'one\nthree\n');

  const listed = await executeTool('list_files', { path: '.', depth: 2 }, { cwd: root });
  assert.equal(listed.ok, true);
  assert.match(listed.output, /file src\/a\.txt/);
});

test('change stats follow real edits instead of line offsets', async t => {
  const root = fixture(t);
  const original = `${Array.from({ length: 50 }, (_, index) => `line ${index + 1}`).join('\n')}\n`;
  writeFileSync(join(root, 'big.txt'), original);

  const inserted = await executeTool(
    'edit_file',
    { path: 'big.txt', old_string: 'line 1\n', new_string: 'line 1\ninserted\n' },
    { cwd: root },
  );
  assert.equal(inserted.ok, true);
  assert.deepEqual(
    { added: inserted.meta.added, removed: inserted.meta.removed },
    { added: 1, removed: 0 },
  );

  const replaced = await executeTool(
    'edit_file',
    { path: 'big.txt', old_string: 'line 25', new_string: 'LINE TWENTY FIVE' },
    { cwd: root },
  );
  assert.equal(replaced.ok, true);
  assert.deepEqual(
    { added: replaced.meta.added, removed: replaced.meta.removed },
    { added: 1, removed: 1 },
  );

  const deleted = await executeTool(
    'edit_file',
    { path: 'big.txt', old_string: 'line 10\nline 11\n', new_string: 'line 10\n' },
    { cwd: root },
  );
  assert.equal(deleted.ok, true);
  assert.deepEqual(
    { added: deleted.meta.added, removed: deleted.meta.removed },
    { added: 0, removed: 1 },
  );

  const unchanged = await executeTool(
    'write_file',
    { path: 'big.txt', content: readFileSync(join(root, 'big.txt'), 'utf8') },
    { cwd: root },
  );
  assert.equal(unchanged.ok, true);
  assert.deepEqual(
    { added: unchanged.meta.added, removed: unchanged.meta.removed },
    { added: 0, removed: 0 },
  );
});

test('file tools reject paths outside the project root', async t => {
  const root = fixture(t);
  const outside = await executeTool('read_file', { path: '../outside.txt' }, { cwd: root });
  assert.equal(outside.ok, false);
  assert.match(outside.output, /escapes the working directory/);
});

test('run_command returns stdout, exit code and failures', async t => {
  const root = fixture(t);

  const ok = await executeTool(
    'run_command',
    { command: "printf 'hello'" },
    { cwd: root, permission: PERMISSIONS.FULL },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.meta.exitCode, 0);
  assert.equal(ok.meta.stdout, 'hello');

  const failed = await executeTool(
    'run_command',
    { command: 'exit 3' },
    { cwd: root, permission: PERMISSIONS.FULL },
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.meta.exitCode, 3);
});

test('unknown tools return an error instead of throwing', async t => {
  const result = await executeTool('nope', {}, { cwd: fixture(t) });
  assert.equal(result.ok, false);
  assert.match(result.output, /Unknown tool/);
});


test('read-only and workspace permissions reject write and shell tools', async t => {
  const root = fixture(t);

  const write = await executeTool(
    'write_file',
    { path: 'x.txt', content: 'x' },
    { cwd: root, permission: PERMISSIONS.READ_ONLY },
  );
  assert.equal(write.ok, false);
  assert.match(write.output, /not allowed at permission level readonly/);

  const shell = await executeTool(
    'run_command',
    { command: 'echo hi' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(shell.ok, false);
  assert.match(shell.output, /not allowed at permission level workspace/);
});


test('full permission allows paths outside the workspace', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'outside');

  const read = await executeTool(
    'read_file',
    { path: outside },
    { cwd: root, permission: PERMISSIONS.FULL },
  );
  assert.equal(read.ok, true);
  assert.equal(read.output, 'outside');
});
