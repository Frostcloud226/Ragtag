import stringWidth from 'string-width';
import wrapAnsi from 'wrap-ansi';
import { markdownLines } from './markdown.js';

const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

function plainText(value) {
  return String(value ?? '').replace(ANSI_PATTERN, '').replace(/\r\n/g, '\n');
}

export function displayWidth(value) {
  return stringWidth(plainText(value));
}

export function formatDuration(ms) {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  return `${Math.round(seconds)}s`;
}

export function wrapText(value, width) {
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

function clampLines(lines, limit) {
  if (lines.length <= limit) return { lines, hidden: 0 };
  return { lines: lines.slice(0, limit), hidden: lines.length - limit };
}

export function toolLabel(name, t) {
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

function basename(path) {
  return String(path ?? '').split('/').filter(Boolean).pop() ?? '.';
}

export function toolTitle(tool, t) {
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
export function changeSegments(tool, t) {
  if (tool.name !== 'write_file' && tool.name !== 'edit_file') return null;
  if (!tool.result?.ok) return null;

  const meta = tool.result.meta ?? {};
  return [
    { text: t('output.linesAdded', { count: meta.added ?? 0 }), tone: 'success' },
    { text: ' ', tone: 'muted' },
    { text: t('output.linesRemoved', { count: meta.removed ?? 0 }), tone: 'danger' },
  ];
}

export function toolSummary(tool, t) {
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
      return meta.exitCode === 0
        ? `${t('output.exited')} (${t('output.exitCode', { code: 0 })})`
        : `${t('output.failed')} (${t('output.exitCode', { code: meta.exitCode ?? 1 })})`;
    case 'web_search':
      return t('output.searchResults', { count: meta.count ?? 0 });
    default:
      return t('output.done');
  }
}

function pushArgs(lines, tool, t, tone = 'faint') {
  const args = tool.arguments ?? {};

  if (tool.name === 'run_command') {
    lines.push({ text: `   ${t('output.args.command')}: ${args.command ?? ''}`, tone });
    if (args.cwd) lines.push({ text: `   ${t('output.args.cwd')}: ${args.cwd}`, tone });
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

function outputLines(tool) {
  const result = tool.result;
  if (!result) return [];

  const meta = result.meta ?? {};
  if (tool.name === 'run_command') {
    return plainText([meta.stdout, meta.stderr].filter(Boolean).join('\n')).split('\n');
  }

  if (tool.name === 'write_file' || tool.name === 'edit_file') return [];
  return plainText(result.output ?? '').split('\n');
}

function pushIndentedText(lines, text, { tone, prefix = '   ', limit, width }) {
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
  conversation,
  { width, mode = 'standard', t, now = Date.now() },
) {
  const lines = [];
  const contentWidth = Math.max(20, width);

  const push = (text, tone = 'default', options = {}) => {
    lines.push({ text, tone, ...options });
  };

  const pushWrapped = (
    text,
    { tone = 'default', prefix = '', italic = false, bold = false } = {},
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

  for (const entry of conversation) {
    if (entry.role === 'user') {
      pushWrapped(entry.content, { prefix: '❯ ', tone: 'user', italic: false });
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
        const prefix = { text: '⎿  ', tone: 'muted' };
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

        if (mode === 'detailed') {
          const meta = tool.result?.meta ?? {};
          if (meta.durationMs !== undefined) {
            push(`   ${t('output.duration')}: ${formatDuration(meta.durationMs)}`, 'faint');
          }

          if (tool.name === 'write_file' && typeof tool.arguments?.content === 'string') {
            push(`   ${t('output.args.content')}:`, 'faint');
            pushIndentedText(lines, tool.arguments.content, {
              tone: 'muted',
              width: contentWidth,
            });
          }

          if (tool.name === 'edit_file') {
            if (tool.arguments?.old_string) {
              push(`   old_string:`, 'faint');
              pushIndentedText(lines, tool.arguments.old_string, {
                tone: 'danger',
                width: contentWidth,
              });
            }
            if (tool.arguments?.new_string) {
              push(`   new_string:`, 'faint');
              pushIndentedText(lines, tool.arguments.new_string, {
                tone: 'success',
                width: contentWidth,
              });
            }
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
