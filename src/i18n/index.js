import en from '../locales/en.js';
import zhCN from '../locales/zh-CN.js';

export const LOCALES = {
  en: { name: en.name, messages: en },
  'zh-CN': { name: zhCN.name, messages: zhCN },
};

export const DEFAULT_LOCALE = 'en';

/** Accepts `zh`, `zh-CN`, `zh_CN`, `en-US`, ... and returns a known locale key. */
export function normalizeLocale(value) {
  if (!value) return null;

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
export function detectLocale(env = process.env) {
  const candidates = [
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

export function alternateLocale(locale) {
  return locale === 'en' ? 'zh-CN' : 'en';
}

/**
 * Startup language: explicit env override, then the saved global language,
 * then POSIX locale detection.
 */
export function resolveLocale({ saved, env = process.env } = {}) {
  return (
    normalizeLocale(env.RAGTAG_LANG) ??
    normalizeLocale(env.OPENCHAT_LANG) ??
    normalizeLocale(env.APP_LANG) ??
    normalizeLocale(saved) ??
    detectLocale(env)
  );
}

function resolve(messages, key) {
  return key.split('.').reduce((value, part) => value?.[part], messages);
}

/**
 * Tiny translator: `translate(locale, 'notices.languageChanged', { language })`.
 * Messages may be strings or functions receiving the interpolation values.
 */
export function translate(locale, key, values = {}) {
  const messages = (LOCALES[locale] ?? LOCALES[DEFAULT_LOCALE]).messages;
  const message = resolve(messages, key);

  if (typeof message === 'function') return message(values);
  if (typeof message === 'string') {
    return message.replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
    );
  }

  return key;
}
