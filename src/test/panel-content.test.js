import assert from 'node:assert/strict';
import test from 'node:test';
import { translate } from '../i18n/index.js';
import { buildHelpSections, panelLines } from '../panels/content.js';
import {
  buildSettingsGroups,
  buildSettingsInfoSections,
} from '../panels/settings.js';

function translator(locale) {
  return (key, values) => translate(locale, key, values);
}

function flattenRows(sections) {
  return sections.flatMap(section => section.rows);
}

test('help panel lists commands and shortcuts in both languages', () => {
  const en = buildHelpSections(translator('en'));
  const zh = buildHelpSections(translator('zh-CN'));

  assert.deepEqual(
    en.map(section => section.heading),
    ['Commands', 'Shortcuts'],
  );
  assert.deepEqual(
    zh.map(section => section.heading),
    ['命令', '快捷键'],
  );

  for (const sections of [en, zh]) {
    const labels = flattenRows(sections).map(row => row.label);
    assert.ok(labels.includes('/help'));
    assert.ok(labels.includes('/config'));
    assert.ok(labels.includes('/mode'));
    assert.ok(labels.includes('/lang [en|zh]'));
    assert.ok(labels.includes('/model'));
    assert.ok(labels.includes('esc'));
    assert.ok(labels.includes('ctrl+c / ctrl+d'));
  }
});

test('settings panel exposes output, provider, model and thinking', () => {
  const provider = {
    id: 'openai',
    name: 'OpenAI',
    format: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-test',
    model: 'gpt-4.1',
    thinking: 'high',
    models: [
      { id: 'gpt-4.1', name: 'GPT-4.1', source: 'remote' },
      { id: 'gpt-4.1-mini', name: 'GPT-4.1 mini', source: 'remote' },
    ],
  };

  const groups = buildSettingsGroups({
    t: translator('en'),
    locale: 'en',
    mode: 'agent',
    provider,
    providers: [provider],
    outputFormat: 'detailed',
  });

  assert.deepEqual(
    groups.map(group => group.heading),
    ['General', 'Model service', 'Web search', 'This directory'],
  );

  const items = groups.flatMap(group => group.items);
  assert.deepEqual(
    items.map(item => item.id),
    [
      'outputFormat',
      'language',
      'provider',
      'providerName',
      'model',
      'thinking',
      'providerFormat',
      'baseUrl',
      'apiKey',
      'clearApiKey',
      'addProvider',
      'webSearchProvider',
      'permission',
      'mode',
    ],
  );

  assert.equal(items.find(item => item.id === 'outputFormat').value, 'detailed');
  assert.equal(items.find(item => item.id === 'language').value, 'English');
  assert.equal(items.find(item => item.id === 'provider').value, 'OpenAI');
  assert.equal(items.find(item => item.id === 'model').value, 'gpt-4.1');
  assert.equal(items.find(item => item.id === 'thinking').value, 'high');
  assert.equal(items.find(item => item.id === 'providerFormat').value, 'OpenAI format');
  assert.equal(items.find(item => item.id === 'baseUrl').value, 'https://api.openai.com/v1');
  assert.equal(items.find(item => item.id === 'apiKey').value, 'set ••••••••');
  assert.equal(items.find(item => item.id === 'webSearchProvider').value, 'off');
  assert.equal(items.find(item => item.id === 'permission').value, 'Workspace only');
});

test('settings panel exposes search provider key, endpoint and result count', () => {
  const provider = {
    id: 'openai',
    name: 'OpenAI',
    format: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-test',
    model: 'gpt-4.1',
    thinking: 'off',
    models: [],
  };

  const groups = buildSettingsGroups({
    t: translator('en'),
    locale: 'en',
    mode: 'chat',
    provider,
    providers: [provider],
    outputFormat: 'standard',
    webSearch: {
      provider: 'tavily',
      maxResults: 8,
      apiKeys: { tavily: 'tvly-test' },
      baseUrls: {},
    },
  });

  const items = groups.flatMap(group => group.items);
  const find = id => items.find(item => item.id === id);

  assert.equal(find('webSearchProvider').value, 'Tavily');
  assert.equal(find('webSearchApiKey').value, 'set ••••••••');
  assert.equal(find('webSearchBaseUrl').value, 'https://api.tavily.com');
  assert.equal(find('webSearchMaxResults').value, '8 results');
  assert.ok(find('clearWebSearchKey'));
});

test('settings panel handles an empty provider without crashing', () => {
  const groups = buildSettingsGroups({
    t: translator('zh-CN'),
    locale: 'zh-CN',
    mode: 'chat',
    provider: null,
    providers: [],
    outputFormat: 'standard',
  });
  const items = groups.flatMap(group => group.items);
  const find = id => items.find(item => item.id === id);

  assert.equal(find('outputFormat').value, '标准');
  assert.equal(find('provider').value, '未设置');
  assert.equal(find('model').value, '未设置');
  assert.equal(find('thinking').value, '关闭');
  assert.equal(find('mode').value, '仅聊天');
});

test('settings info lists the global and project config paths', () => {
  const sections = buildSettingsInfoSections({
    t: translator('en'),
    globalPath: '/tmp/home/config.json',
    projectPath: '/tmp/project/.ragtag/config.json',
  });

  assert.equal(sections[0].heading, 'Config files');
  assert.deepEqual(
    sections[0].rows.map(row => row.value),
    ['/tmp/home/config.json', '/tmp/project/.ragtag/config.json'],
  );
});

test('panel lines separate sections, keep ids and custom editor rows', () => {
  const lines = panelLines([
    { heading: 'One', rows: [{ id: 'a', label: 'a', value: '1' }] },
    {
      heading: 'Two',
      rows: [
        { id: 'b', label: 'b', value: '2' },
        { kind: 'custom', key: 'editor-b', render: () => null },
      ],
    },
  ]);

  assert.deepEqual(
    lines.map(line => line.kind),
    ['heading', 'row', 'spacer', 'heading', 'row', 'custom'],
  );
  assert.equal(lines[1].id, 'a');
  assert.equal(lines[5].key, 'editor-b');
});
