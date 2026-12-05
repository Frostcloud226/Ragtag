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
