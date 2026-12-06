/**
 * Slash-command registry plus the pure rules behind the input completions.
 *
 * The UI layer (`components/PromptInput.js`) only renders what
 * `suggestCommands()` returns and writes `item.completion` back into the
 * input, so the matching rules can be unit tested without Ink.
 */
import { LOCALES, normalizeLocale } from './i18n/index.js';
import type { TranslateFn } from './i18n/index.js';

interface CommandDefinition {
  id: string;
  args: () => string[];
}

export interface CommandSuggestion {
  kind: 'command' | 'argument';
  id: string;
  label: string;
  detail: string;
  completion: string;
}

/** Commands in display order. `args` returns the values the command accepts. */
const COMMAND_DEFS: CommandDefinition[] = [
  { id: 'help', args: () => [] },
  { id: 'config', args: () => [] },
  { id: 'model', args: () => [] },
  { id: 'mode', args: () => [] },
  { id: 'lang', args: () => ['en', 'zh'] },
  { id: 'chat', args: () => [] },
  { id: 'new', args: () => [] },
  { id: 'sessions', args: () => [] },
  { id: 'clear', args: () => [] },
];

export const COMMAND_IDS: string[] = COMMAND_DEFS.map(def => def.id);

/**
 * Rank a command id against a query. Lower is better, `null` means no match.
 * Exact beats prefix beats substring beats subsequence, so `/ne` finds `/new`
 * while `/nw` still gets there.
 */
function matchScore(id: string, query: string): number | null {
  if (!query) return 0;
  const target = id.toLowerCase();
  if (target === query) return 0;
  if (target.startsWith(query)) return 1;

  const index = target.indexOf(query);
  if (index !== -1) return 10 + index;

  let cursor = 0;
  for (const char of target) {
    if (char === query[cursor]) cursor += 1;
    if (cursor === query.length) return 50 + (target.length - query.length);
  }

  return null;
}

function commandItem(def: CommandDefinition, t: TranslateFn): CommandSuggestion {
  const usage = t(`panel.help.commands.${def.id}.usage`);
  const description = t(`panel.help.commands.${def.id}.description`);
  const takesArg = def.args().length > 0;

  return {
    kind: 'command',
    id: def.id,
    label: typeof usage === 'string' ? usage : `/${def.id}`,
    detail: typeof description === 'string' ? description : '',
    // A trailing space lets the argument list open right after completion.
    completion: takesArg ? `/${def.id} ` : `/${def.id}`,
  };
}

function argumentItem(def: CommandDefinition, option: string): CommandSuggestion {
  const locale = normalizeLocale(option);
  const name = locale ? LOCALES[locale]?.name : null;

  return {
    kind: 'argument',
    id: `${def.id}:${option}`,
    label: option,
    detail: name && name !== option ? name : '',
    completion: `/${def.id} ${option}`,
  };
}

/**
 * Suggestions for the current input value.
 *
 * - `/` or `/se` → matching commands
 * - `/lang ` or `/lang e` → that command's accepted values
 * - anything else (including normal chat text) → no suggestions
 */
export function suggestCommands(value: unknown, t: TranslateFn): CommandSuggestion[] {
  if (typeof value !== 'string') return [];

  const text = value.trimStart();
  if (!text.startsWith('/')) return [];

  const body = text.slice(1);
  const spaceIndex = body.search(/\s/);

  if (spaceIndex === -1) {
    const query = body.toLowerCase();

    return COMMAND_DEFS.map(def => ({ def, score: matchScore(def.id, query) }))
      .filter(
        (entry): entry is { def: CommandDefinition; score: number } => entry.score !== null,
      )
      .sort((a, b) => a.score - b.score)
      .map(({ def }) => commandItem(def, t));
  }

  const id = body.slice(0, spaceIndex).toLowerCase();
  const def = COMMAND_DEFS.find(entry => entry.id === id);
  if (!def) return [];

  const rest = body.slice(spaceIndex + 1);
  // Only the first argument is completable; anything after it is free text.
  if (/\s/.test(rest.trim())) return [];

  const query = rest.trim().toLowerCase();

  return def
    .args()
    .filter(option => option.toLowerCase().startsWith(query))
    .map(option => argumentItem(def, option));
}

/**
 * Expand a typed `/command` before it is dispatched.
 *
 * Pressing enter on `/se` should behave like `/sessions`, and `/lang e` like
 * `/lang en`. Unknown or ambiguous input is returned untouched so the caller
 * can keep reporting unknown commands.
 */
export function resolveSlashInput(value: string): string;
export function resolveSlashInput(value: unknown): unknown;
export function resolveSlashInput(value: unknown): unknown {
  if (typeof value !== 'string') return value;

  const text = value.trim();
  if (!text.startsWith('/')) return value;

  const body = text.slice(1);
  const spaceIndex = body.search(/\s/);
  const token = (spaceIndex === -1 ? body : body.slice(0, spaceIndex)).toLowerCase();
  const rest = spaceIndex === -1 ? '' : body.slice(spaceIndex + 1).trim();

  const exact = COMMAND_DEFS.find(def => def.id === token);
  if (!exact && !token) return text;

  // Prefixes only: expanding subsequence hits on enter would be too surprising
  // for text that merely starts with a slash.
  const prefixMatches = exact
    ? [exact]
    : COMMAND_DEFS.filter(def => def.id.startsWith(token));
  if (prefixMatches.length !== 1) return text;

  const def = prefixMatches[0];
  const options = def.args();

  if (options.length === 0) return rest ? `/${def.id} ${rest}` : `/${def.id}`;
  if (!rest) return `/${def.id}`;

  const [first, ...others] = rest.split(/\s+/);
  const exactOption = options.find(
    option => option.toLowerCase() === first.toLowerCase(),
  );
  const prefixOptions = exactOption
    ? [exactOption]
    : options.filter(option => option.toLowerCase().startsWith(first.toLowerCase()));

  if (prefixOptions.length !== 1) return exact ? text : `/${def.id} ${rest}`;

  const tail = others.length > 0 ? ` ${others.join(' ')}` : '';
  return `/${def.id} ${prefixOptions[0]}${tail}`;
}
