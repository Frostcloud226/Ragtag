import assert from 'node:assert/strict';
import test from 'node:test';
import { translate } from '../i18n/index.js';
import {
  buildTranscriptLines,
  formatDuration,
  toolSummary,
  toolTitle,
  wrapText,
} from '../output/format.js';

const t = (key, values) => translate('en', key, values);

const commandTool = {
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

const conversation = [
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

function text(lines) {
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
        name: 'write_file',
        status: 'done',
        arguments: { path: 'a.txt' },
        result: { ok: true, meta: { added: 24, removed: 0 } },
      },
      t,
    ),
    '+24 lines -0 lines',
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
