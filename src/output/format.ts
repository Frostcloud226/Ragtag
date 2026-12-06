import stringWidth from 'string-width';
import wrapAnsi from 'wrap-ansi';
import type { TranslateFn } from '../i18n/index.js';
import { asRecord } from '../types.js';
import type {
  ConversationEntry,
  OutputFormat,
  ToolCallRecord,
} from '../types.js';
import { markdownLines } from './markdown.js';

const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

/** Colours the transcript renderer knows about. */
export type Tone =
  | 'default'
  | 'user'
  | 'muted'
  | 'faint'
  | 'accent'
  | 'success'
  | 'danger'
  | 'reasoning'
  | 'diffAdd'
  | 'diffRemove'
  | 'strong'
  | 'heading'
  | 'code'
  | 'link'
  | 'quote'
  | 'hr'
  | 'notice';

export interface TranscriptSegment {
  text: string;
  tone?: Tone | null;
  bold?: boolean;
  italic?: boolean;
}

export interface TranscriptLine extends TranscriptSegment {
  segments?: TranscriptSegment[];
}

/** A conversation entry plus the timing fields the transcript renders. */
export interface TranscriptEntry extends ConversationEntry {
  startedAt?: number;
  finishedAt?: number;
  reasoningFinishedAt?: number;
}

export interface BuildTranscriptOptions {
  width: number;
  mode?: OutputFormat;
  t: TranslateFn;
  now?: number;
}

function plainText(value: unknown): string {
  return String(value ?? '').replace(ANSI_PATTERN, '').replace(/\r\n/g, '\n');
}

export function displayWidth(value: unknown): number {
  return stringWidth(plainText(value));
}

export function formatDuration(ms: unknown): string {
  const seconds = Math.max(0, Number(ms)) / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  return `${Math.round(seconds)}s`;
}

export function wrapText(value: unknown, width: number): string[] {
  const maxWidth = Math.max(10, width);
  return plainText(value)
    .split('\n')
    .flatMap(line => {
      if (line === '') return [''];
      return wrapAnsi(line, maxWidth, { hard: true, trim: false, wordWrap: true })
        .split('\n')
        .map(part => part.trimEnd());
    });
}

function clampLines(
  lines: string[],
  limit: number,
): { lines: string[]; hidden: number } {
  if (lines.length <= limit) return { lines, hidden: 0 };
  return { lines: lines.slice(0, limit), hidden: lines.length - limit };
}

const DIFF_CONTEXT = 3;

/** A diff row as read from tool metadata; fields stay untyped until rendered. */
interface DiffRow {
  kind?: unknown;
  oldLine?: unknown;
  newLine?: unknown;
  text?: unknown;
  hidden?: number;
}

function readDiffRow(value: unknown): DiffRow {
  const row = asRecord(value);
  return {
    kind: row?.kind,
    oldLine: row?.oldLine,
    newLine: row?.newLine,
    text: row?.text,
    hidden: typeof row?.hidden === 'number' ? row.hidden : undefined,
  };
}

/**
 * Keep the changed rows of a diff plus `context` surrounding lines, replacing
 * every larger run of untouched rows with an ellipsis row. Unlike slicing the
 * head and tail, this keeps the window on the actual change even in a long
 * file.
 */
function diffHunkRows(diff: DiffRow[], context: number): DiffRow[] {
  const ranges: { start: number; end: number }[] = [];

  for (let index = 0; index < diff.length; index += 1) {
    const row = diff[index];
    if (row.kind !== 'add' && row.kind !== 'remove') continue;

    const start = Math.max(0, index - context);
    const end = Math.min(diff.length - 1, index + context);
    const last = ranges[ranges.length - 1];

    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const rows: DiffRow[] = [];
  let cursor = 0;

  for (const { start, end } of ranges) {
    if (start > cursor) rows.push({ kind: 'ellipsis', hidden: start - cursor });
    for (let index = start; index <= end; index += 1) rows.push(diff[index]);
    cursor = end + 1;
  }

  if (cursor < diff.length) {
    rows.push({ kind: 'ellipsis', hidden: diff.length - cursor });
  }

  return rows;
}

/**
 * Trim an oversized diff window in the middle, counting both omitted rows and
 * the rows already folded into an ellipsis. Reached only when even the
 * change-anchored window is too large (for example, a whole-file rewrite).
 */
function trimDiffWindow(rows: DiffRow[], limit: number): DiffRow[] {
  const maxRows = Math.max(2, limit);
  if (rows.length <= maxRows) return rows;

  const headCount = Math.ceil((maxRows - 1) / 2);
  const tailCount = Math.floor((maxRows - 1) / 2);
  const hidden = rows
    .slice(headCount, rows.length - tailCount)
    .reduce(
      (total, row) => total + (row.kind === 'ellipsis' ? (row.hidden ?? 0) : 1),
      0,
    );

  return [
    ...rows.slice(0, headCount),
    { kind: 'ellipsis', hidden },
    ...rows.slice(rows.length - tailCount),
  ];
}

export function toolLabel(name: string, t: TranslateFn): string {
  switch (name) {
    case 'write_file':
      return t('output.tools.writeFile');
    case 'edit_file':
      return t('output.tools.editFile');
    case 'read_file':
      return t('output.tools.readFile');
    case 'list_files':
      return t('output.tools.listFiles');
    case 'run_command':
      return t('output.tools.runCommand');
    case 'web_search':
      return t('output.tools.webSearch');
    default:
      return name;
  }
}

function basename(path: unknown): string {
  return String(path ?? '').split('/').filter(Boolean).pop() ?? '.';
}

export function toolTitle(tool: ToolCallRecord, t: TranslateFn): string {
  const args = tool.arguments ?? {};
  const label = toolLabel(tool.name, t);

  switch (tool.name) {
    case 'write_file':
    case 'edit_file':
      return `${label} (${basename(args.path)})`;
    case 'read_file':
      return `${label} (${basename(args.path)})`;
    case 'list_files':
      return `${label} (${args.path || '.'})`;
    case 'run_command':
      return `${label} (${args.command ?? ''})`;
    case 'web_search':
      return `${label} (${args.query ?? ''})`;
    default:
      return label;
  }
}

/**
 * Colored segments for file-change summaries: additions in green, deletions
 * in red. Returns null when the tool is not a successful file write/edit.
 */
export function changeSegments(
  tool: ToolCallRecord,
  t: TranslateFn,
): TranscriptSegment[] | null {
  if (tool.name !== 'write_file' && tool.name !== 'edit_file') return null;
  if (!tool.result?.ok) return null;

  const meta = tool.result.meta ?? {};
  return [
    { text: t('output.linesAdded', { count: meta.added ?? 0 }), tone: 'success' },
    { text: ' ', tone: 'muted' },
    { text: t('output.linesRemoved', { count: meta.removed ?? 0 }), tone: 'danger' },
  ];
}

export function toolSummary(tool: ToolCallRecord, t: TranslateFn): string {
  if (tool.status === 'running' || tool.status === 'pending') {
    return t('output.running');
  }

  const result = tool.result;
  if (!result) return tool.error ?? t('output.failed');

  if (!result.ok) {
    if (tool.name === 'run_command' && result.meta?.exitCode !== undefined) {
      return `${t('output.failed')} (${t('output.exitCode', { code: result.meta.exitCode })})`;
    }

    return t('output.failedWith', {
      message: tool.error ?? result.output ?? 'unknown error',
    });
  }

  const meta = result.meta ?? {};

  switch (tool.name) {
    case 'write_file':
    case 'edit_file':
      return t('output.linesChanged', {
        added: meta.added ?? 0,
        removed: meta.removed ?? 0,
      });
    case 'read_file':
      return t('output.linesRead', { count: meta.lines ?? 0 });
    case 'list_files':
      return t('output.items', { count: meta.count ?? 0 });
    case 'run_command':
      if (meta.approved) return t('output.approvedOnce');
      return meta.exitCode === 0
        ? `${t('output.exited')} (${t('output.exitCode', { code: 0 })})`
        : `${t('output.failed')} (${t('output.exitCode', { code: meta.exitCode ?? 1 })})`;
    case 'web_search':
      return t('output.searchResults', { count: meta.count ?? 0 });
    default:
      return t('output.done');
  }
}

function pushArgs(
  lines: TranscriptLine[],
  tool: ToolCallRecord,
  t: TranslateFn,
  tone: Tone = 'faint',
): void {
  const args = tool.arguments ?? {};

  if (tool.name === 'run_command') {
    lines.push({ text: `   ${t('output.args.command')}: ${args.command ?? ''}`, tone });
    if (args.cwd) lines.push({ text: `   ${t('output.args.cwd')}: ${args.cwd}`, tone });
    if (args.reason) {
      lines.push({ text: `   ${t('output.args.reason')}: ${args.reason}`, tone });
    }
    return;
  }

  if (tool.name === 'web_search') {
    lines.push({ text: `   ${t('output.args.query')}: ${args.query ?? ''}`, tone });
    return;
  }

  if (args.path) {
    lines.push({ text: `   ${t('output.args.path')}: ${args.path}`, tone });
  }

  if (tool.name === 'read_file') {
    if (args.offset) lines.push({ text: `   ${t('output.args.offset')}: ${args.offset}`, tone });
    if (args.limit) lines.push({ text: `   ${t('output.args.limit')}: ${args.limit}`, tone });
  }

  if (tool.name === 'list_files' && args.depth) {
    lines.push({ text: `   ${t('output.args.depth')}: ${args.depth}`, tone });
  }
}

function outputLines(tool: ToolCallRecord): string[] {
  const result = tool.result;
  if (!result) return [];

  const meta = result.meta ?? {};
  if (tool.name === 'run_command') {
    return plainText([meta.stdout, meta.stderr].filter(Boolean).join('\n')).split('\n');
  }

  if (tool.name === 'write_file' || tool.name === 'edit_file') return [];
  return plainText(result.output ?? '').split('\n');
}

function pushIndentedText(
  lines: TranscriptLine[],
  text: unknown,
  {
    tone,
    prefix = '   ',
    limit,
    width,
  }: { tone: Tone; prefix?: string; limit?: number; width?: number },
): void {
  const wrapped = wrapText(text, Math.max(10, (width ?? 80) - displayWidth(prefix)));
  const clipped = limit ? clampLines(wrapped, limit) : { lines: wrapped, hidden: 0 };

  for (const line of clipped.lines) {
    lines.push({ text: `${prefix}${line}`, tone });
  }

  if (clipped.hidden > 0) {
    lines.push({ text: `${prefix}… +${clipped.hidden} lines`, tone: 'faint' });
  }
}

export function buildTranscriptLines(
  conversation: readonly TranscriptEntry[],
  { width, mode = 'standard', t, now = Date.now() }: BuildTranscriptOptions,
): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const contentWidth = Math.max(20, width);

  const push = (
    text: string,
    tone: Tone = 'default',
    options: {
      italic?: boolean;
      bold?: boolean;
      segments?: TranscriptSegment[];
    } = {},
  ) => {
    lines.push({ text, tone, ...options });
  };

  const pushWrapped = (
    text: string,
    {
      tone = 'default',
      prefix = '',
      italic = false,
      bold = false,
    }: { tone?: Tone; prefix?: string; italic?: boolean; bold?: boolean } = {},
  ) => {
    const available = Math.max(10, contentWidth - displayWidth(prefix));
    for (const part of wrapText(text, available)) {
      push(`${prefix}${part}`, tone, { italic, bold });
    }
  };

  const pushBlank = () => {
    if (lines.length > 0 && lines[lines.length - 1].text !== '') {
      push('', 'faint');
    }
  };

  // Git-style diff: a two-column line-number gutter, red rows for removals,
  // green rows for additions. Context rows keep their surroundings so the
  // change reads like `git diff`.
  //
  // When `limit` is set (expanded mode) the diff is anchored to the changed
  // rows instead of the file head and tail: each change keeps `DIFF_CONTEXT`
  // untouched lines on either side, and every longer run of untouched lines
  // collapses into an ellipsis row. An oversized window is still trimmed in
  // the middle so a full-file rewrite cannot flood the transcript.
  const pushDiff = (diff: unknown, { limit }: { limit?: number } = {}) => {
    if (!Array.isArray(diff) || diff.length === 0) return;

    const rows = diff.map(readDiffRow);
    if (!rows.some(row => row.kind === 'add' || row.kind === 'remove')) return;

    const visible = limit ? trimDiffWindow(diffHunkRows(rows, DIFF_CONTEXT), limit) : rows;

    const oldWidth = Math.max(
      1,
      ...rows.map(row => (row.oldLine === undefined ? 0 : String(row.oldLine).length)),
    );
    const newWidth = Math.max(
      1,
      ...rows.map(row => (row.newLine === undefined ? 0 : String(row.newLine).length)),
    );
    const blankOld = ' '.repeat(oldWidth);
    const blankNew = ' '.repeat(newWidth);
    const gutterWidth = `   ${blankOld} ${blankNew}   `.length;
    const available = Math.max(10, contentWidth - gutterWidth);

    for (const row of visible) {
      if (row.kind === 'ellipsis') {
        push(`   … ${t('output.diffHidden', { count: row.hidden })}`, 'faint');
        continue;
      }

      const oldNo =
        row.oldLine === undefined ? blankOld : String(row.oldLine).padStart(oldWidth);
      const newNo =
        row.newLine === undefined ? blankNew : String(row.newLine).padStart(newWidth);
      const sign = row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' ';
      const tone =
        row.kind === 'add' ? 'diffAdd' : row.kind === 'remove' ? 'diffRemove' : 'muted';
      const prefix = `   ${oldNo} ${newNo} ${sign} `;
      const parts = wrapText(row.text, available);

      parts.forEach((part, index) => {
        const lead = index === 0 ? prefix : `   ${blankOld} ${blankNew}   `;
        push(`${lead}${part}`, tone);
      });
    }
  };

  for (const entry of conversation) {
    if (entry.role === 'user') {
      pushWrapped(entry.content ?? '', { prefix: '❯ ', tone: 'user', italic: false });
      pushBlank();
      continue;
    }

    if (entry.role !== 'assistant') continue;

    if (entry.reasoning) {
      const duration = formatDuration(
        (entry.reasoningFinishedAt ?? entry.finishedAt ?? now) - (entry.startedAt ?? now),
      );
      push(`-- ${t('output.thinking')} ... (${duration})`, 'reasoning', { italic: true });

      if (mode === 'expanded') {
        pushIndentedText(lines, entry.reasoning, {
          tone: 'reasoning',
          limit: 4,
          width: contentWidth,
        });
      } else if (mode === 'detailed') {
        pushIndentedText(lines, entry.reasoning, { tone: 'reasoning', width: contentWidth });
      }

      pushBlank();
    }

    for (const tool of entry.toolCalls ?? []) {
      pushWrapped(toolTitle(tool, t), { prefix: '>_ ', tone: 'accent', bold: true });

      if (mode !== 'standard') {
        pushArgs(lines, tool, t);
      }

      const summary = toolSummary(tool, t);
      const failed = tool.status === 'error' || tool.result?.ok === false;
      const segments = failed ? null : changeSegments(tool, t);

      if (segments) {
        const prefix: TranscriptSegment = { text: '⎿  ', tone: 'muted' };
        const parts = [prefix, ...segments];
        push(parts.map(part => part.text).join(''), 'muted', { segments: parts });
      } else {
        push(`⎿  ${summary}`, failed ? 'danger' : 'muted');
      }

      if (mode !== 'standard' && tool.status !== 'running') {
        const output = outputLines(tool);

        if (output.length > 0 && output[0] !== '') {
          pushIndentedText(lines, output.join('\n'), {
            tone: 'muted',
            limit: mode === 'expanded' ? 6 : undefined,
            width: contentWidth,
          });
        }

        // Expanded mode renders only the hunks around changed rows and folds
        // untouched lines into an ellipsis; detailed mode shows every row.
        pushDiff(tool.result?.meta?.diff, {
          limit: mode === 'expanded' ? 20 : undefined,
        });

        if (mode === 'detailed') {
          const meta = tool.result?.meta ?? {};
          if (meta.durationMs !== undefined) {
            push(`   ${t('output.duration')}: ${formatDuration(meta.durationMs)}`, 'faint');
          }
        }
      }

      pushBlank();
    }

    if (entry.content) {
      // Markdown lines carry their own ANSI styling, so they are pushed as-is.
      for (const line of markdownLines(entry.content, { width: contentWidth })) {
        lines.push(line);
      }

      pushBlank();
    }

    if (entry.error) {
      pushWrapped(`✖ ${entry.error}`, { tone: 'danger' });
      pushBlank();
    }

    if (mode === 'detailed' && entry.usage) {
      const input = entry.usage.input_tokens ?? entry.usage.prompt_tokens ?? 0;
      const output = entry.usage.output_tokens ?? entry.usage.completion_tokens ?? 0;
      if (input || output) {
        push(t('output.tokens', { input, output }), 'faint');
        pushBlank();
      }
    }
  }

  while (lines.length > 0 && lines[lines.length - 1].text === '') {
    lines.pop();
  }

  return lines;
}
