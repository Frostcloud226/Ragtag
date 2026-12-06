/**
 * Transcript Markdown renderer, built on marked + marked-terminal.
 *
 * The transcript consumes a plain line model (`{ text, tone }`), so this module
 * turns marked-terminal's ANSI output into one entry per rendered line. Colour
 * lives in escape codes now; Ink's `<Text>` renders escapes as-is and measures
 * them with `string-width`, so they do not affect layout.
 *
 * Three things are done here instead of by marked-terminal:
 *
 * - Wrapping, because its reflow measures code units rather than columns and
 *   would let CJK text overflow (Ink would then truncate it). The reflow is
 *   given an effectively infinite width so it only joins soft line breaks, and
 *   `wrap-ansi` does the real, width-aware wrapping.
 * - Code blocks, blockquotes, rules and tables, which keep the layout and the
 *   palette the transcript has always used.
 * - Colour detection, so piped output and `NO_COLOR` sessions stay plain.
 */

import { Marked } from 'marked';
import type { Token, Tokens } from 'marked';
import { markedTerminal } from 'marked-terminal';
import stringWidth from 'string-width';
import wrapAnsi from 'wrap-ansi';
import { colors } from '../theme.js';

const ESC = '\u001B[';

const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

type StyleAttribute = 'bold' | 'italic' | 'underline' | 'dim' | 'strike';

interface Style {
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  dim?: boolean;
  strike?: boolean;
}

/** The subset of marked's parser the custom renderers call into. */
interface ParserLike {
  parse(tokens: Token[]): string;
  parseInline(tokens: Token[]): string;
}

const CLOSE: Record<'color' | StyleAttribute, string> = {
  color: `${ESC}39m`,
  bold: `${ESC}22m`,
  italic: `${ESC}23m`,
  underline: `${ESC}24m`,
  dim: `${ESC}22m`,
  strike: `${ESC}29m`,
};

const OPEN: Record<StyleAttribute, string> = {
  bold: `${ESC}1m`,
  italic: `${ESC}3m`,
  underline: `${ESC}4m`,
  dim: `${ESC}2m`,
  strike: `${ESC}9m`,
};

const ATTRIBUTES: readonly StyleAttribute[] = [
  'bold',
  'italic',
  'underline',
  'dim',
  'strike',
];

const MIN_WIDTH = 12;
const MAX_TABLE_CELL = 24;
// marked-terminal only reflows when it can measure a width; a huge one keeps it
// at "join soft breaks, never wrap".
const NO_REFLOW_WIDTH = 100000;

const STYLES = {
  strong: { color: colors.strong, bold: true },
  em: { italic: true },
  codespan: { color: colors.code },
  heading: { color: colors.heading, bold: true },
  firstHeading: { color: colors.accent, bold: true, underline: true },
  link: { color: colors.link },
  href: { color: colors.faint },
  del: { dim: true, strike: true },
  html: { color: colors.faint },
  hr: { color: colors.hr },
  code: { color: colors.code },
  faint: { color: colors.faint },
} satisfies Record<string, Style>;

let activeWidth = 80;
let activeColor = false;

function colorEnabled(): boolean {
  const { env } = process;

  if ('FORCE_COLOR' in env) return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  if ('NO_COLOR' in env || 'NODE_DISABLE_COLORS' in env) return false;

  return process.stdout?.hasColors?.() ?? false;
}

function truecolor(hex: unknown): string {
  const value = String(hex ?? '').replace(/^#/, '');
  if (!/^[\da-f]{6}$/i.test(value)) return '';

  const red = parseInt(value.slice(0, 2), 16);
  const green = parseInt(value.slice(2, 4), 16);
  const blue = parseInt(value.slice(4, 6), 16);

  return `${ESC}38;2;${red};${green};${blue}m`;
}

function openCodes(style: Style | null | undefined): string {
  if (!style) return '';

  let codes = style.color ? truecolor(style.color) : '';

  for (const attribute of ATTRIBUTES) {
    if (style[attribute]) codes += OPEN[attribute];
  }

  return codes;
}

function closeCodes(style: Style | null | undefined): string {
  if (!style) return '';

  let codes = '';

  for (const attribute of [...ATTRIBUTES].reverse()) {
    if (style[attribute]) codes += CLOSE[attribute];
  }

  return style.color ? `${codes}${CLOSE.color}` : codes;
}

/**
 * Re-open our attributes after every reset code the (already rendered) content
 * carries: an inner span closing its colour would otherwise leave the rest of
 * an enclosing heading or link unstyled.
 */
function reapply(value: string, style: Style): string {
  let body = value;

  if (style.color) {
    const fg = truecolor(style.color);
    if (fg) body = body.replaceAll(CLOSE.color, `${CLOSE.color}${fg}`);
  }

  for (const attribute of ATTRIBUTES) {
    if (style[attribute]) {
      body = body.replaceAll(CLOSE[attribute], `${CLOSE[attribute]}${OPEN[attribute]}`);
    }
  }

  return body;
}

/** Wrap `text` in the escapes for `style`, keeping nested spans intact. */
function paint(text: unknown, style: Style | null | undefined): string {
  const value = String(text ?? '');
  if (!activeColor || !style || !value) return value;

  const open = openCodes(style);
  if (!open) return value;

  return `${open}${reapply(value, style)}${closeCodes(style)}`;
}

function stripAnsi(value: unknown): string {
  return String(value ?? '').replace(ANSI_PATTERN, '');
}

function section(text: string): string {
  return `${text}\n\n`;
}

/** Fenced code: two-space indent, palette colour, no syntax highlighting. */
function renderCode(token?: Tokens.Code): string {
  const body = String(token?.text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n+$/, '');

  const painted = body
    .split('\n')
    .map(line => (line.trim() === '' ? '' : paint(`  ${line}`, STYLES.code)))
    .join('\n');

  return section(painted);
}

/** Blockquotes keep the `│ ` bar the transcript always drew. */
function renderBlockquote(parser: ParserLike, token?: Tokens.Blockquote): string {
  const body = parser.parse(token?.tokens ?? []).replace(/\n+$/, '');
  if (!body) return '\n\n';

  const bar = paint('│ ', STYLES.faint);
  const quoted = body
    .split('\n')
    .map(line => (line.trim() === '' ? '' : `${bar}${line}`))
    .join('\n');

  return section(quoted);
}

/** Links show their label in the link colour and the target muted. */
function renderLink(parser: ParserLike, token?: Tokens.Link): string {
  const href = String(token?.href ?? '').replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g,
    '',
  );
  const label = parser.parseInline(token?.tokens ?? []);

  if (!label || label === href) return paint(href, STYLES.link);

  return `${paint(label, STYLES.link)} (${paint(href, STYLES.href)})`;
}

/** Rules are drawn in the transcript width, not in the terminal width. */
function renderRule(): string {
  const length = Math.max(10, Math.min(activeWidth, 32));
  return section(paint('─'.repeat(length), STYLES.hr));
}

/** Tables keep the transcript's `a │ b` look instead of cli-table3 borders. */
function renderTable(parser: ParserLike, token?: Tokens.Table): string {
  const parse = (cells: Tokens.TableCell[] | undefined): string[] =>
    (cells ?? []).map(cell =>
      (cell?.tokens ? parser.parseInline(cell.tokens) : '').trim(),
    );

  const header = parse(token?.header);
  const rows = (token?.rows ?? []).map(parse);
  const columns = Math.max(header.length, ...rows.map(row => row.length), 1);
  const widths: number[] = [];

  for (let column = 0; column < columns; column += 1) {
    const natural = Math.max(
      stringWidth(stripAnsi(header[column])),
      ...rows.map(row => stringWidth(stripAnsi(row[column]))),
    );
    widths.push(Math.max(1, Math.min(MAX_TABLE_CELL, natural)));
  }

  const row = (cells: string[], style?: Style): string =>
    widths
      .map((width, column) => {
        const cell = String(cells[column] ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        // The last column needs no filler, which keeps trailing spaces out of
        // the transcript.
        const padding =
          column === widths.length - 1
            ? ''
            : ' '.repeat(Math.max(0, width - stringWidth(stripAnsi(cell))));

        return paint(`${cell}${padding}`, style);
      })
      .join(paint(' │ ', STYLES.faint));

  const rule = widths.map(width => '─'.repeat(width)).join('─┼─');
  const lines = [row(header, STYLES.heading), paint(rule, STYLES.hr)];

  for (const cells of rows) {
    lines.push(row(cells));
  }

  return section(lines.join('\n'));
}

const parser = new Marked({ gfm: true, breaks: false });

parser.use(
  markedTerminal({
    code: text => paint(text, STYLES.code),
    blockquote: text => text,
    html: text => paint(text, STYLES.html),
    heading: text => paint(text, STYLES.heading),
    firstHeading: text => paint(text, STYLES.firstHeading),
    hr: text => paint(text, STYLES.hr),
    listitem: text => text,
    table: text => text,
    paragraph: text => text,
    strong: text => paint(text, STYLES.strong),
    em: text => paint(text, STYLES.em),
    codespan: text => paint(text, STYLES.codespan),
    del: text => paint(text, STYLES.del),
    text: text => text,
    unescape: true,
    emoji: false,
    hyperlinks: false,
    showSectionPrefix: false,
    reflowText: true,
    width: NO_REFLOW_WIDTH,
    tab: 2,
  }),
);

parser.use({
  renderer: {
    code: renderCode,
    blockquote(token) {
      return renderBlockquote(this.parser, token);
    },
    hr: renderRule,
    link(token) {
      return renderLink(this.parser, token);
    },
    table(token) {
      return renderTable(this.parser, token);
    },
  },
});

// A list bullet that may follow inline escapes, e.g. `- **Note**: …`.
const BULLET_LINE = /^((?:\u001B\[[\d;]*m)*[ \t]*)\* /;

function bulletize(line: string): string {
  return line.replace(BULLET_LINE, '$1• ');
}

/**
 * Wrap one rendered line. Continuation lines line up with the list marker or
 * the indentation of the first line.
 */
function wrapLine(line: string, width: number): string[] {
  const visible = stripAnsi(line);
  if (visible.trim() === '') return [''];

  if (stringWidth(visible) <= width) return [bulletize(line)];

  const indent = /^[ \t]*/.exec(visible)?.[0] ?? '';
  const marker = /^[ \t]*(?:[*+-]|\d{1,9}\.)[ \t]+/.exec(visible);
  const continuation = marker ? ' '.repeat(stringWidth(marker[0])) : indent;
  const available = Math.max(8, width - stringWidth(continuation));

  return wrapAnsi(line, available, { hard: true, wordWrap: true, trim: false })
    .split('\n')
    .map((part, position) => {
      const body =
        position === 0 ? part : `${continuation}${part.replace(/^[ \t]+/, '')}`;

      return bulletize(body.trimEnd());
    });
}

/** One rendered transcript line: text plus a `null` tone because ANSI carries the styling. */
export interface MarkdownLine {
  text: string;
  tone: null;
}

/**
 * Render Markdown into transcript lines.
 *
 * @param text
 * @param options visible width available for content
 */
export function markdownLines(
  text: unknown,
  { width = 80 }: { width?: number } = {},
): MarkdownLine[] {
  const contentWidth = Math.max(MIN_WIDTH, Math.floor(width) || 80);

  activeWidth = contentWidth;
  activeColor = colorEnabled();

  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  let rendered: string | Promise<string> = source;

  try {
    rendered = parser.parse(source);
  } catch {
    rendered = source;
  }

  if (typeof rendered !== 'string') rendered = source;
  rendered = rendered.replace(/\r\n?/g, '\n');

  const lines: MarkdownLine[] = [];

  for (const raw of rendered.split('\n')) {
    if (stripAnsi(raw).trim() === '') {
      if (lines.length > 0 && lines[lines.length - 1].text !== '') {
        lines.push({ text: '', tone: null });
      }
      continue;
    }

    for (const part of wrapLine(raw, contentWidth)) {
      lines.push({ text: part, tone: null });
    }
  }

  while (lines.length > 0 && lines[0].text === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].text === '') lines.pop();

  return lines;
}
