import assert from 'node:assert/strict';
import test from 'node:test';
import { asRecord } from '../types.js';
import {
  DEFAULT_LOCALE,
  LOCALES,
  alternateLocale,
  detectLocale,
  normalizeLocale,
  resolveLocale,
  translate,
} from '../i18n/index.js';

function flattenKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => {
    if (key === 'name') return [];
    const path = prefix ? `${prefix}.${key}` : key;
    const record = asRecord(child);
    if (record) return flattenKeys(record, path);
    return [path];
  });
}

test('normalizeLocale accepts common tags and aliases', () => {
  assert.equal(normalizeLocale('zh'), 'zh-CN');
  assert.equal(normalizeLocale('zh_CN.UTF-8'), 'zh-CN');
  assert.equal(normalizeLocale('ZH-Hans'), 'zh-CN');
  assert.equal(normalizeLocale('en_US.UTF-8'), 'en');
  assert.equal(normalizeLocale('en-GB'), 'en');
  assert.equal(normalizeLocale('fr'), null);
  assert.equal(normalizeLocale(''), null);
});

test('detectLocale respects env priority and legacy OPENCHAT_LANG', () => {
  assert.equal(detectLocale({ RAGTAG_LANG: 'zh' }), 'zh-CN');
  assert.equal(detectLocale({ OPENCHAT_LANG: 'zh' }), 'zh-CN');
  assert.equal(detectLocale({ APP_LANG: 'en', LANG: 'zh_CN.UTF-8' }), 'en');
  assert.equal(detectLocale({ LANGUAGE: 'zh_CN:en' }), 'zh-CN');
  assert.equal(detectLocale({ LC_ALL: 'en_US.UTF-8' }), 'en');
  assert.equal(detectLocale({ LANG: 'C.UTF-8' }), DEFAULT_LOCALE);
  assert.equal(detectLocale({}), DEFAULT_LOCALE);
});

test('alternateLocale toggles between supported locales', () => {
  assert.equal(alternateLocale('en'), 'zh-CN');
  assert.equal(alternateLocale('zh-CN'), 'en');
});

test('resolveLocale prefers env over saved config over system locale', () => {
  assert.equal(resolveLocale({ saved: 'zh-CN', env: { RAGTAG_LANG: 'en' } }), 'en');
  assert.equal(
    resolveLocale({ saved: 'zh-CN', env: { LANG: 'en_US.UTF-8' } }),
    'zh-CN',
  );
  assert.equal(resolveLocale({ saved: null, env: { LANG: 'zh_CN.UTF-8' } }), 'zh-CN');
  assert.equal(resolveLocale({ saved: 'fr', env: {} }), DEFAULT_LOCALE);
});

test('translate interpolates messages and falls back safely', () => {
  assert.match(translate('en', 'welcome', { username: 'ada' }), /ada/);
  assert.match(translate('zh-CN', 'welcome', { username: 'ada' }), /ada/);
  assert.equal(translate('zh-CN', 'missing.key'), 'missing.key');
  assert.equal(
    translate('en', 'chat.missingKey', { extra: 'x' }),
    asRecord(LOCALES.en.messages.chat)?.missingKey,
  );
  assert.equal(
    translate('fr', 'footer.help'),
    asRecord(LOCALES.en.messages.footer)?.help,
  );
});

test('every locale exposes the same message keys', () => {
  const reference = flattenKeys(LOCALES.en.messages).sort();

  for (const [locale, { messages }] of Object.entries(LOCALES)) {
    assert.deepEqual(flattenKeys(messages).sort(), reference, `keys differ for ${locale}`);
  }
});
