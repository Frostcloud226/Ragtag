import { asRecord } from '../types.js';
import type { Env } from '../types.js';
import en from '../locales/en.js';
import zhCN from '../locales/zh-CN.js';

/** Supported interface locales. Mirrors `Language` in the settings layer. */
export type Locale = 'en' | 'zh-CN';

export type MessageValues = Record<string, unknown>;

export type TranslateFn = (key: string, values?: MessageValues) => string;

type MessageFunction = (values: MessageValues) => string;

interface LocaleEntry {
  name: string;
  messages: Record<string, unknown>;
}

export const LOCALES: Record<string, LocaleEntry> = {
  en: { name: en.name, messages: en },
  'zh-CN': { name: zhCN.name, messages: zhCN },
};

export const DEFAULT_LOCALE: Locale = 'en';

/** Accepts `zh`, `zh-CN`, `zh_CN`, `en-US`, ... and returns a known locale key. */
export function normalizeLocale(value: unknown): Locale | null {
  if (!value) return null;
  if (typeof value !== 'string') return null;

  const tag = value
    .trim()
    .toLowerCase()
    .replace(/_/g, '-')
    .split('.')[0]
    .split('@')[0];

  if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-CN';
  if (tag === 'en' || tag.startsWith('en-')) return 'en';

  return null;
}

/**
 * Language priority: RAGTAG_LANG / APP_LANG, then the usual POSIX locale
 * variables, then English.
 */
export function detectLocale(env: Env = process.env): Locale {
  const candidates: (string | undefined)[] = [
    env.RAGTAG_LANG,
    env.OPENCHAT_LANG,
    env.APP_LANG,
    ...(env.LANGUAGE ? env.LANGUAGE.split(':') : []),
    env.LC_ALL,
    env.LC_MESSAGES,
    env.LANG,
  ];

  for (const candidate of candidates) {
    const locale = normalizeLocale(candidate);
    if (locale) return locale;
  }

  return DEFAULT_LOCALE;
}

export function alternateLocale(locale: Locale): Locale {
  return locale === 'en' ? 'zh-CN' : 'en';
}

/**
 * Startup language: explicit env override, then the saved global language,
 * then POSIX locale detection.
 */
export function resolveLocale({
  saved,
  env = process.env,
}: { saved?: unknown; env?: Env } = {}): Locale {
  return (
    normalizeLocale(env.RAGTAG_LANG) ??
    normalizeLocale(env.OPENCHAT_LANG) ??
    normalizeLocale(env.APP_LANG) ??
    normalizeLocale(saved) ??
    detectLocale(env)
  );
}

function isMessageFunction(value: unknown): value is MessageFunction {
  return typeof value === 'function';
}

function resolve(messages: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((value, part) => {
    const record = asRecord(value);
    return record ? record[part] : undefined;
  }, messages);
}

/**
 * Tiny translator: `translate(locale, 'notices.languageChanged', { language })`.
 * Messages may be strings or functions receiving the interpolation values.
 */
export function translate(
  locale: string,
  key: string,
  values: MessageValues = {},
): string {
  const messages = (LOCALES[locale] ?? LOCALES[DEFAULT_LOCALE]).messages;
  const message = resolve(messages, key);

  if (isMessageFunction(message)) return message(values);
  if (typeof message === 'string') {
    return message.replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
    );
  }

  return key;
}
