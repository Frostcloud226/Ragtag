import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { PERMISSIONS } from '../settings/globalConfig.js';
import { executeTool, toolsForSession } from '../ai/tools.js';
import type { ApprovalRequest } from '../ai/approval.js';
import { asRecord } from '../types.js';
import type { ToolResult } from '../types.js';

function metaOf(result: ToolResult): Record<string, unknown> {
  assert.ok(result.meta, 'missing tool meta');
  return result.meta;
}

function outputOf(result: ToolResult): string {
  assert.ok(typeof result.output === 'string', 'missing tool output');
  return result.output;
}

interface DiffRow {
  kind: string;
  oldLine?: number;
  newLine?: number;
  text?: string;
}

function isDiffRow(value: unknown): value is DiffRow {
  return typeof asRecord(value)?.kind === 'string';
}

function diffOf(result: ToolResult): DiffRow[] {
  const diff = metaOf(result).diff;
  assert.ok(Array.isArray(diff));
  return diff.filter(isDiffRow);
}

function fixture(t: TestContext) {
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
    ['read_file', 'write_file', 'edit_file', 'list_files', 'run_command'],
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
      fetchImpl: async (url: string | URL | Request, init?: RequestInit) => {
        assert.equal(url, 'https://api.tavily.com/search');
        assert.ok(init);
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer tvly-test');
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
  assert.equal(metaOf(result).kind, 'search');
  assert.equal(metaOf(result).count, 1);
  assert.match(outputOf(result), /Ragtag/);
  assert.match(outputOf(result), /https:\/\/example\.com\/ragtag/);
});

test('web_search reports missing configuration as a tool error', async t => {
  const result = await executeTool(
    'web_search',
    { query: 'ragtag' },
    { cwd: fixture(t), search: { provider: 'off' } },
  );

  assert.equal(result.ok, false);
  assert.match(outputOf(result), /not configured/);
});

test('write, read, edit and list tools operate inside the project root', async t => {
  const root = fixture(t);

  const written = await executeTool(
    'write_file',
    { path: 'src/a.txt', content: 'one\ntwo\n' },
    { cwd: root },
  );
  assert.equal(written.ok, true);
  assert.equal(metaOf(written).added, 3);
  assert.equal(diffOf(written).filter(row => row.kind === 'add').length, 3);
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
  assert.ok(diffOf(edited).some(row => row.kind === 'add' && row.newLine === 2));
  assert.ok(diffOf(edited).some(row => row.kind === 'remove' && row.oldLine === 2));

  const listed = await executeTool('list_files', { path: '.', depth: 2 }, { cwd: root });
  assert.equal(listed.ok, true);
  assert.match(outputOf(listed), /file src\/a\.txt/);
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
    { added: metaOf(inserted).added, removed: metaOf(inserted).removed },
    { added: 1, removed: 0 },
  );

  const replaced = await executeTool(
    'edit_file',
    { path: 'big.txt', old_string: 'line 25', new_string: 'LINE TWENTY FIVE' },
    { cwd: root },
  );
  assert.equal(replaced.ok, true);
  assert.deepEqual(
    { added: metaOf(replaced).added, removed: metaOf(replaced).removed },
    { added: 1, removed: 1 },
  );

  const deleted = await executeTool(
    'edit_file',
    { path: 'big.txt', old_string: 'line 10\nline 11\n', new_string: 'line 10\n' },
    { cwd: root },
  );
  assert.equal(deleted.ok, true);
  assert.deepEqual(
    { added: metaOf(deleted).added, removed: metaOf(deleted).removed },
    { added: 0, removed: 1 },
  );

  const unchanged = await executeTool(
    'write_file',
    { path: 'big.txt', content: readFileSync(join(root, 'big.txt'), 'utf8') },
    { cwd: root },
  );
  assert.equal(unchanged.ok, true);
  assert.deepEqual(
    { added: metaOf(unchanged).added, removed: metaOf(unchanged).removed },
    { added: 0, removed: 0 },
  );
});

test('file tools reject paths outside the project root', async t => {
  const root = fixture(t);
  const outside = await executeTool('read_file', { path: '../outside.txt' }, { cwd: root });
  assert.equal(outside.ok, false);
  assert.match(outputOf(outside), /escapes the working directory/);
});

test('file tools ask for approval instead of dead-ending outside the workspace', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'outside');

  const requests: ApprovalRequest[] = [];
  const read = await executeTool(
    'read_file',
    { path: outside, reason: 'compare with the sibling file the user mentioned' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async request => {
        requests.push(request);
        return 'allow';
      },
    },
  );

  assert.equal(read.ok, true);
  assert.equal(outputOf(read), 'outside');
  assert.equal(metaOf(read).approved, true);

  // One prompt, and it names the absolute target so the user can see where
  // the read really lands.
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.equal(request.kind, 'workspace');
  assert.equal(request.tool, 'read_file');
  assert.equal(request.target, outside);
  assert.equal(request.outside, true);
  assert.equal(request.command, `read_file ${outside}`);
  assert.equal(request.reason, 'compare with the sibling file the user mentioned');
  assert.match(request.detail, /escapes the workspace/);
});

test('a file tool crossing without a reason never reaches the user', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));

  let asked = false;
  const result = await executeTool(
    'write_file',
    { path: outside, content: 'x' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async () => {
        asked = true;
        return 'allow';
      },
    },
  );

  assert.equal(asked, false);
  assert.equal(result.ok, false);
  assert.equal(metaOf(result).needsReason, true);
  assert.equal(metaOf(result).approvalKind, 'workspace');
  assert.match(outputOf(result), /no reason was provided/);
  assert.throws(() => readFileSync(outside, 'utf8'));
});

test('denying a file approval leaves the file untouched', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'original');

  const result = await executeTool(
    'write_file',
    { path: outside, content: 'clobbered', reason: 'rewrite the note the user mentioned' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async () => 'deny',
    },
  );

  assert.equal(result.ok, false);
  assert.equal(metaOf(result).blocked, true);
  assert.equal(metaOf(result).approved, false);
  assert.match(outputOf(result), /denied approval/);
  assert.equal(readFileSync(outside, 'utf8'), 'original');
});

test('overwriting an existing file outside is flagged as destructive', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'original');

  const requests: ApprovalRequest[] = [];
  const result = await executeTool(
    'write_file',
    { path: outside, content: 'new', reason: 'the user asked me to update this note' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async request => {
        requests.push(request);
        return 'allow';
      },
    },
  );

  assert.equal(result.ok, true);
  assert.equal(requests[0].kind, 'destructive');
  assert.equal(metaOf(result).approvalKind, 'destructive');
  assert.equal(readFileSync(outside, 'utf8'), 'new');
});

test('a symlink inside the workspace cannot smuggle an outside path', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'secret');

  symlinkSync(outside, join(root, 'link.txt'));

  const result = await executeTool('read_file', { path: 'link.txt' }, { cwd: root });

  assert.equal(result.ok, false);
  assert.match(outputOf(result), /escapes the working directory/);
});

test('credential files are escalated even inside the workspace', async t => {
  const root = fixture(t);
  writeFileSync(join(root, 'id_rsa'), 'key');

  const requests: ApprovalRequest[] = [];
  const result = await executeTool(
    'read_file',
    { path: 'id_rsa', reason: 'the user asked me to inspect the key' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async request => {
        requests.push(request);
        return 'deny';
      },
    },
  );

  assert.equal(result.ok, false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].kind, 'high-risk');
  assert.match(requests[0].detail, /credential material/);
});

test('run_command returns stdout, exit code and failures', async t => {
  const root = fixture(t);

  const ok = await executeTool(
    'run_command',
    { command: "printf 'hello'" },
    { cwd: root, permission: PERMISSIONS.FULL },
  );
  assert.equal(ok.ok, true);
  assert.equal(metaOf(ok).exitCode, 0);
  assert.equal(metaOf(ok).stdout, 'hello');

  const failed = await executeTool(
    'run_command',
    { command: 'exit 3' },
    { cwd: root, permission: PERMISSIONS.FULL },
  );
  assert.equal(failed.ok, false);
  assert.equal(metaOf(failed).exitCode, 3);
});

test('unknown tools return an error instead of throwing', async t => {
  const result = await executeTool('nope', {}, { cwd: fixture(t) });
  assert.equal(result.ok, false);
  assert.match(outputOf(result), /Unknown tool/);
});


test('read-only rejects the terminal, workspace runs it confined', async t => {
  const root = fixture(t);

  const blockedWrite = await executeTool(
    'write_file',
    { path: 'x.txt', content: 'x' },
    { cwd: root, permission: PERMISSIONS.READ_ONLY },
  );
  assert.equal(blockedWrite.ok, false);
  assert.match(outputOf(blockedWrite), /not allowed at permission level readonly/);

  const blockedShell = await executeTool(
    'run_command',
    { command: 'echo hi' },
    { cwd: root, permission: PERMISSIONS.READ_ONLY },
  );
  assert.equal(blockedShell.ok, false);
  assert.match(outputOf(blockedShell), /not allowed at permission level readonly/);

  const allowed = await executeTool(
    'run_command',
    { command: 'printf hi' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(allowed.ok, true);
  assert.equal(metaOf(allowed).stdout, 'hi');
  assert.equal(metaOf(allowed).confined, true);
});

test('workspace terminal rejects shell syntax and out-of-bounds paths', async t => {
  const root = fixture(t);

  const pipe = await executeTool(
    'run_command',
    { command: 'printf hi | wc -c' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(pipe.ok, false);
  assert.equal(metaOf(pipe).blocked, true);
  assert.match(outputOf(pipe), /shell syntax/);

  const absolute = await executeTool(
    'run_command',
    { command: 'cat /etc/passwd' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(absolute.ok, false);
  assert.match(outputOf(absolute), /escapes the workspace/);

  const relative = await executeTool(
    'run_command',
    { command: 'cat ../outside.txt' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(relative.ok, false);
  assert.match(outputOf(relative), /escapes the workspace/);

  const sudo = await executeTool(
    'run_command',
    { command: 'sudo ls' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(sudo.ok, false);
  assert.match(outputOf(sudo), /not allowed in workspace mode/);
});

test('workspace terminal keeps the working directory inside the root', async t => {
  const root = fixture(t);

  const result = await executeTool(
    'run_command',
    { command: 'pwd', cwd: '..' },
    { cwd: root, permission: PERMISSIONS.WORKSPACE },
  );
  assert.equal(result.ok, false);
  assert.match(outputOf(result), /escapes the working directory/);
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

test('an escalated command needs a reason before the user is asked', async t => {
  const root = fixture(t);
  let asked = false;

  const result = await executeTool(
    'run_command',
    { command: 'cat /etc/passwd' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async () => {
        asked = true;
        return 'allow';
      },
    },
  );

  assert.equal(asked, false);
  assert.equal(result.ok, false);
  assert.equal(metaOf(result).needsReason, true);
  assert.equal(metaOf(result).approvalKind, 'workspace');
  assert.match(outputOf(result), /no reason was provided/);
});

test('approval shows the command and reason, and denial stops execution', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'outside');

  const requests: ApprovalRequest[] = [];

  const denied = await executeTool(
    'run_command',
    {
      command: `cat ${outside}`,
      reason: 'compare with the sibling file the user mentioned',
    },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async request => {
        requests.push(request);
        return 'deny';
      },
    },
  );

  assert.equal(requests.length, 1);
  assert.equal(requests[0].kind, 'workspace');
  assert.equal(requests[0].command, `cat ${outside}`);
  assert.equal(requests[0].reason, 'compare with the sibling file the user mentioned');
  assert.match(requests[0].detail, /escapes the workspace/);

  assert.equal(denied.ok, false);
  assert.equal(metaOf(denied).blocked, true);
  assert.equal(metaOf(denied).approved, false);
  assert.match(outputOf(denied), /denied approval/);
});

test('approving a command runs it once outside the workspace guards', async t => {
  const root = fixture(t);
  const outside = `${root}-outside.txt`;
  t.after(() => rmSync(outside, { force: true }));
  writeFileSync(outside, 'outside');

  const allowed = await executeTool(
    'run_command',
    { command: `cat ${outside}`, reason: 'read the sibling file the user pointed at' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async () => 'allow',
    },
  );

  assert.equal(allowed.ok, true);
  assert.equal(metaOf(allowed).approved, true);
  assert.equal(metaOf(allowed).approvalKind, 'workspace');
  assert.equal(outputOf(allowed).trim(), 'outside');
});

test('an approved high-risk command runs despite the workspace deny list', async t => {
  const root = fixture(t);

  // `sh` is on the workspace deny list. The user approved this exact command,
  // so it is executed through the approved path instead of the guard.
  const result = await executeTool(
    'run_command',
    { command: 'sh -c "printf approved"', reason: 'the build script needs a small shell wrapper' },
    {
      cwd: root,
      permission: PERMISSIONS.WORKSPACE,
      approve: async () => 'allow',
    },
  );

  assert.equal(result.ok, true);
  assert.equal(metaOf(result).approved, true);
  assert.equal(metaOf(result).approvalKind, 'high-risk');
  assert.equal(metaOf(result).stdout, 'approved');
});
