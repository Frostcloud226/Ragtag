import assert from 'node:assert/strict';
import test from 'node:test';
import stringWidth from 'string-width';
import { translate } from '../i18n/index.js';
import type { TranslateFn } from '../i18n/index.js';
import { buildTranscriptLines } from '../output/format.js';
import { markdownLines } from '../output/markdown.js';

const t: TranslateFn = (key, values) => translate('en', key, values);

// The renderer emits ANSI escapes when the terminal supports colour, which it
// does when the test runner writes to a TTY. Assertions compare plain text.
// eslint-disable-next-line no-control-regex
const stripAnsi = (value: string): string => value.replace(/\u001B\[[\d;]*m/g, '');

const texts = (lines: readonly { text: string }[]): string[] =>
  lines.map(line => stripAnsi(line.text));

const widthOf = (line: { text: string }): number => stringWidth(stripAnsi(line.text));

test('headings drop their markers', () => {
  assert.deepEqual(texts(markdownLines('## Release notes', { width: 40 })), [
    'Release notes',
  ]);
});

test('inline emphasis and code spans lose their markers', () => {
  assert.deepEqual(
    texts(markdownLines('A **bold** and `code` here', { width: 80 })),
    ['A bold and code here'],
  );
});

test('italics are skipped inside identifiers', () => {
  assert.deepEqual(texts(markdownLines('snake_case_name', { width: 40 })), [
    'snake_case_name',
  ]);
  assert.deepEqual(texts(markdownLines('_slanted_', { width: 40 })), ['slanted']);
});

test('emphasis markers surrounded by spaces are left alone', () => {
  assert.deepEqual(texts(markdownLines('2 * 3 * 4', { width: 40 })), ['2 * 3 * 4']);
});

test('links keep their label and expose the target', () => {
  assert.deepEqual(texts(markdownLines('see [docs](https://x.dev)', { width: 80 })), [
    'see docs (https://x.dev)',
  ]);
});

test('bullet lists indent continuation lines', () => {
  assert.deepEqual(texts(markdownLines('- alpha beta gamma', { width: 12 })), [
    '• alpha',
    '  beta gamma',
  ]);
});

test('ordered lists keep their numbers', () => {
  assert.deepEqual(texts(markdownLines('1. first\n2. second', { width: 40 })), [
    '1. first',
    '2. second',
  ]);
});

test('blockquotes render with a bar', () => {
  assert.deepEqual(texts(markdownLines('> quoted text', { width: 40 })), [
    '│ quoted text',
  ]);
});

test('closed code fences render without the fence markers', () => {
  assert.deepEqual(texts(markdownLines('```js\nconst a = 1;\n```', { width: 40 })), [
    '  const a = 1;',
  ]);
});

test('unterminated code fences are tolerated while streaming', () => {
  assert.deepEqual(texts(markdownLines('text\n```js\nconst a = 1', { width: 40 })), [
    'text',
    '',
    '  const a = 1',
  ]);
});

test('rules render as a horizontal line', () => {
  const [line] = markdownLines('---', { width: 40 });
  assert.match(stripAnsi(line.text), /^─+$/);
});

test('tables keep their columns aligned and drop the delimiter row', () => {
  assert.deepEqual(
    texts(markdownLines('| name | qty |\n| --- | --- |\n| apple | 2 |', { width: 40 })),
    ['name  │ qty', '──────┼────', 'apple │ 2'],
  );
});

test('soft line breaks join and blank runs collapse', () => {
  assert.deepEqual(texts(markdownLines('one\ntwo', { width: 40 })), ['one two']);
  assert.deepEqual(texts(markdownLines('a\n\n\nb', { width: 40 })), ['a', '', 'b']);
});

test('long paragraphs wrap within the requested width', () => {
  const lines = markdownLines('word '.repeat(30).trim(), { width: 20 });

  assert.ok(lines.length > 1);

  for (const line of lines) {
    assert.ok(widthOf(line) <= 20, `line too wide: ${line.text}`);
  }
});

test('CJK paragraphs wrap by display width, not by code units', () => {
  const lines = markdownLines('这是很长的中文段落'.repeat(8), { width: 20 });

  assert.ok(lines.length > 1);

  for (const line of lines) {
    assert.ok(widthOf(line) <= 20, `line too wide: ${line.text}`);
  }
});

test('styled text is wrapped in escapes when colour is available', () => {
  const previous = process.env.FORCE_COLOR;
  process.env.FORCE_COLOR = '1';

  try {
    const [line] = markdownLines('A **bold** word', { width: 40 });

    assert.match(line.text, /\u001B\[/);
    assert.equal(stripAnsi(line.text), 'A bold word');
  } finally {
    if (previous === undefined) delete process.env.FORCE_COLOR;
    else process.env.FORCE_COLOR = previous;
  }
});

test('transcript renders assistant markdown instead of raw syntax', () => {
  const lines = buildTranscriptLines(
    [{ role: 'assistant', content: '## Plan\n\n- step one\n- step two' }],
    { width: 60, mode: 'standard', t, now: 0 },
  );
  const output = texts(lines).join('\n');

  assert.match(output, /^Plan$/m);
  assert.doesNotMatch(output, /##/);
  assert.doesNotMatch(output, /- step one/);
  assert.match(output, /• step one/);
});
