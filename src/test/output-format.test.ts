import assert from 'node:assert/strict';
import test from 'node:test';
import { translate } from '../i18n/index.js';
import type { TranslateFn } from '../i18n/index.js';
import {
  buildTranscriptLines,
  formatDuration,
  toolSummary,
  toolTitle,
  wrapText,
} from '../output/format.js';
import type { TranscriptEntry } from '../output/format.js';
import type { ToolCallRecord } from '../types.js';

const t: TranslateFn = (key, values) => translate('en', key, values);

const commandTool: ToolCallRecord = {
  id: 'call_1',
  name: 'run_command',
  status: 'done',
  arguments: { command: 'make test' },
  result: {
    ok: true,
    output: 'all tests passed\nextra line',
    meta: { exitCode: 0, stdout: 'all tests passed\nextra line', durationMs: 400 },
  },
};

const conversation: TranscriptEntry[] = [
  { role: 'user', content: 'run the tests' },
  {
    role: 'assistant',
    content: 'Everything passes.',
    reasoning: 'I should inspect the project first.\nThen run the tests.',
    startedAt: 0,
    reasoningFinishedAt: 1500,
    finishedAt: 2000,
    usage: { input_tokens: 12, output_tokens: 34 },
    toolCalls: [commandTool],
  },
];

function text(lines: readonly { text: string }[]): string {
  return lines.map(line => line.text).join('\n');
}

test('duration and wrapping helpers are stable', () => {
  assert.equal(formatDuration(1500), '1.5s');
  assert.equal(formatDuration(12400), '12s');
  assert.deepEqual(wrapText('one two three', 7), ['one two', 'three']);
  assert.ok(wrapText('这是一个很长的中文句子需要换行', 10).length > 1);
});

test('tool titles and summaries match the compact output style', () => {
  assert.equal(toolTitle(commandTool, t), 'Terminal (make test)');
  assert.equal(toolSummary(commandTool, t), 'Exited (Exit Code: 0)');

  assert.equal(
    toolSummary(
      {
        ...commandTool,
        status: 'error',
        result: { ok: false, meta: { exitCode: 1 }, output: 'boom' },
      },
      t,
    ),
    'Failed (Exit Code: 1)',
  );

  assert.equal(
    toolSummary(
      {
        id: 'call_2',
        name: 'write_file',
        status: 'done',
        arguments: { path: 'a.txt' },
        result: { ok: true, meta: { added: 24, removed: 0 } },
      },
      t,
    ),
    '+24 lines -0 lines',
  );

  const searchTool: ToolCallRecord = {
    id: 'call_3',
    name: 'web_search',
    status: 'done',
    arguments: { query: 'latest node release' },
    result: {
      ok: true,
      output: '1. Example\n   https://example.com',
      meta: { kind: 'search', count: 3 },
    },
  };
  assert.equal(toolTitle(searchTool, t), 'Web search (latest node release)');
  assert.equal(toolSummary(searchTool, t), '3 results');
});

test('file change summaries color additions green and deletions red', () => {
  const lines = buildTranscriptLines(
    [
      {
        role: 'assistant',
        toolCalls: [
          {
            id: 'call_4',
            name: 'edit_file',
            status: 'done',
            arguments: { path: 'a.txt' },
            result: { ok: true, meta: { added: 3, removed: 2 } },
          },
        ],
      },
    ],
    { width: 80, mode: 'standard', t, now: 2000 },
  );

  const summaryLine = lines.find(line => line.text.includes('+3 lines'));
  assert.ok(summaryLine);
  assert.ok(summaryLine.segments);
  assert.deepEqual(
    summaryLine.segments.map(segment => [segment.text, segment.tone]),
    [
      ['⎿  ', 'muted'],
      ['+3 lines', 'success'],
      [' ', 'muted'],
      ['-2 lines', 'danger'],
    ],
  );
});

test('standard output hides reasoning content and tool output', () => {
  const output = text(
    buildTranscriptLines(conversation, { width: 80, mode: 'standard', t, now: 2000 }),
  );

  assert.match(output, /-- Thinking \.\.\. \(1\.5s\)/);
  assert.match(output, />_ Terminal \(make test\)/);
  assert.match(output, /⎿  Exited \(Exit Code: 0\)/);
  assert.match(output, /Everything passes\./);
  assert.doesNotMatch(output, /I should inspect/);
  assert.doesNotMatch(output, /all tests passed/);
});

test('expanded output reveals argument and output snippets', () => {
  const output = text(
    buildTranscriptLines(conversation, { width: 80, mode: 'expanded', t, now: 2000 }),
  );

  assert.match(output, /I should inspect the project first\./);
  assert.match(output, /Then run the tests\./);
  assert.doesNotMatch(output, /tokens:/);
  assert.match(output, /command: make test/);
  assert.match(output, /all tests passed/);
  assert.match(output, /Everything passes\./);
});

test('expanded output renders file changes as a git-style diff', () => {
  const lines = buildTranscriptLines(
    [
      {
        role: 'assistant',
        toolCalls: [
          {
            id: 'call_4',
            name: 'edit_file',
            status: 'done',
            arguments: { path: 'a.txt' },
            result: {
              ok: true,
              meta: {
                added: 1,
                removed: 1,
                diff: [
                  { kind: 'context', oldLine: 1, newLine: 1, text: 'keep' },
                  { kind: 'remove', oldLine: 2, text: 'old line' },
                  { kind: 'add', newLine: 2, text: 'new line' },
                ],
              },
            },
          },
        ],
      },
    ],
    { width: 80, mode: 'expanded', t, now: 2000 },
  );

  const removal = lines.find(line => line.text.includes('- old line'));
  const addition = lines.find(line => line.text.includes('+ new line'));
  const context = lines.find(line => line.text.includes('keep'));

  assert.ok(removal, 'missing removal row');
  assert.equal(removal.tone, 'diffRemove');
  assert.ok(addition, 'missing addition row');
  assert.equal(addition.tone, 'diffAdd');
  assert.ok(context);
  assert.equal(context.tone, 'muted');
  assert.doesNotMatch(text(lines), /old_string/);
});

test('expanded output keeps context around a change instead of the file ends', () => {
  const diff = [];

  for (let line = 1; line <= 40; line += 1) {
    if (line === 20) {
      diff.push({ kind: 'add', newLine: 20, text: 'inserted line' });
    }

    diff.push({
      kind: 'context',
      oldLine: line,
      newLine: line < 20 ? line : line + 1,
      text: `line ${line}`,
    });
  }

  const entry: TranscriptEntry = {
    role: 'assistant',
    toolCalls: [
      {
        id: 'call_7',
        name: 'edit_file',
        status: 'done',
        arguments: { path: 'a.txt' },
        result: { ok: true, meta: { added: 1, removed: 0, diff } },
      },
    ],
  };

  const expanded = text(buildTranscriptLines([entry], { width: 100, mode: 'expanded', t }));

  // Three untouched lines survive on either side of the change.
  assert.match(expanded, /line 17\b/);
  assert.match(expanded, /line 22\b/);
  assert.match(expanded, /\+ inserted line/);
  // The two-column line-number gutter is still rendered.
  assert.match(expanded, /\b18\s+18\s+line 18/);
  // Distant head and tail lines are folded into ellipsis rows.
  assert.doesNotMatch(expanded, /line 16\b/);
  assert.doesNotMatch(expanded, /line 23\b/);
  assert.match(expanded, /… 16 more lines/);
  assert.match(expanded, /… 18 more lines/);

  const detailed = text(buildTranscriptLines([entry], { width: 100, mode: 'detailed', t }));
  assert.match(detailed, /line 1\b/);
  assert.match(detailed, /line 40\b/);
  assert.doesNotMatch(detailed, /more lines/);
});

test('expanded output truncates a long diff, detailed output keeps every row', () => {
  const diff = Array.from({ length: 60 }, (_, index) => ({
    kind: 'add',
    newLine: index + 1,
    text: `row ${index + 1}`,
  }));
  const entry: TranscriptEntry = {
    role: 'assistant',
    toolCalls: [
      {
        id: 'call_2',
        name: 'write_file',
        status: 'done',
        arguments: { path: 'a.txt' },
        result: { ok: true, meta: { added: 60, removed: 0, diff } },
      },
    ],
  };

  const expanded = text(buildTranscriptLines([entry], { width: 80, mode: 'expanded', t }));
  assert.match(expanded, /\+ row 1\b/);
  assert.match(expanded, /… 41 more lines/);
  assert.match(expanded, /\+ row 60\b/);
  assert.doesNotMatch(expanded, /\+ row 30\b/);

  const detailed = text(buildTranscriptLines([entry], { width: 80, mode: 'detailed', t }));
  assert.doesNotMatch(detailed, /more lines/);
  assert.match(detailed, /\+ row 30\b/);
});

test('detailed output reveals reasoning, full output, duration and usage', () => {
  const output = text(
    buildTranscriptLines(conversation, { width: 80, mode: 'detailed', t, now: 2000 }),
  );

  assert.match(output, /I should inspect the project first\./);
  assert.match(output, /Then run the tests\./);
  assert.match(output, /command: make test/);
  assert.match(output, /all tests passed\n   extra line/);
  assert.match(output, /duration: 0\.4s/);
  assert.match(output, /tokens: 12 in \/ 34 out/);
});

test('an approved command is marked and shows the stated reason', () => {
  const approvedTool: ToolCallRecord = {
    id: 'call_approved',
    name: 'run_command',
    status: 'done',
    arguments: { command: 'cat /etc/passwd', reason: 'read the system account list' },
    result: {
      ok: true,
      output: 'root:x:0:0',
      meta: { exitCode: 0, approved: true, approvalKind: 'workspace' },
    },
  };

  assert.equal(toolSummary(approvedTool, t), 'Approved once (outside the workspace guards)');

  const output = text(
    buildTranscriptLines(
      [{ role: 'assistant', toolCalls: [approvedTool] }],
      { width: 80, mode: 'expanded', t, now: 2000 },
    ),
  );

  assert.match(output, /reason: read the system account list/);
  assert.match(output, /Approved once/);
});
