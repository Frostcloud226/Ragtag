import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import {
  MODES,
  addProvider,
  emptyGlobalConfig,
  loadGlobalConfig,
  projectMode,
  projectPermission,
  saveGlobalConfig,
  setActiveProvider,
  setLanguage,
  setOutputFormat,
  setProjectMode,
  setProjectPermission,
  setWebSearchApiKey,
  setWebSearchBaseUrl,
  setWebSearchMaxResults,
  setWebSearchProvider,
  updateProvider,
} from '../settings/globalConfig.js';
import { canonicalDirectory, globalConfigPath } from '../settings/paths.js';
import { asRecord } from '../types.js';
import type { Provider } from '../types.js';

function createFixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ragtag-global-'));
  const project = join(root, 'project');
  const otherProject = join(root, 'other');
  const env = { RAGTAG_HOME: join(root, 'home') };

  mkdirSync(project);
  mkdirSync(otherProject);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  return {
    root,
    project,
    otherProject,
    env,
    configFile: globalConfigPath(env),
  };
}

test('global config starts empty and uses ~/.ragtag by default', t => {
  const fixture = createFixture(t);
  const config = loadGlobalConfig({ env: fixture.env });

  assert.deepEqual(config, emptyGlobalConfig());
  assert.equal(existsSync(fixture.configFile), false);
  assert.equal(
    globalConfigPath({ RAGTAG_HOME: '/tmp/custom-ragtag' }),
    '/tmp/custom-ragtag/config.json',
  );
  assert.equal(
    globalConfigPath({ OPENCHAT_HOME: '/tmp/legacy-openchat' }),
    '/tmp/legacy-openchat/config.json',
  );
});

test('trusted and chat-only projects are saved separately', t => {
  const fixture = createFixture(t);

  let config = emptyGlobalConfig();
  config = setProjectMode(config, fixture.project, MODES.AGENT);
  config = setProjectMode(config, fixture.otherProject, MODES.CHAT);

  const saved = saveGlobalConfig(config, { env: fixture.env });
  assert.equal(saved.ok, true);

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(projectMode(loaded, fixture.project), MODES.AGENT);
  assert.equal(projectMode(loaded, fixture.otherProject), MODES.CHAT);
  assert.deepEqual(loaded.trustedProjects, [canonicalDirectory(fixture.project)]);
  assert.deepEqual(loaded.chatOnlyProjects, [canonicalDirectory(fixture.otherProject)]);
});

test('changing mode removes the old project record', t => {
  const fixture = createFixture(t);
  let config = setProjectMode(emptyGlobalConfig(), fixture.project, MODES.AGENT);

  config = setProjectMode(config, fixture.project, MODES.CHAT);

  assert.equal(projectMode(config, fixture.project), MODES.CHAT);
  assert.deepEqual(config.trustedProjects, []);
  assert.deepEqual(config.chatOnlyProjects, [canonicalDirectory(fixture.project)]);
});

test('language is normalized and persisted', t => {
  const fixture = createFixture(t);

  const saved = saveGlobalConfig(setLanguage(emptyGlobalConfig(), 'zh_CN.UTF-8'), {
    env: fixture.env,
  });
  assert.equal(saved.ok, true);

  assert.equal(loadGlobalConfig({ env: fixture.env }).language, 'zh-CN');
});

test('corrupt or invalid global config falls back to defaults', t => {
  const fixture = createFixture(t);
  mkdirSync(join(fixture.root, 'home'), { recursive: true });
  writeFileSync(fixture.configFile, '{ broken json');

  assert.deepEqual(loadGlobalConfig({ env: fixture.env }), emptyGlobalConfig());
});

test('chat-only wins when a path appears in both lists', t => {
  const fixture = createFixture(t);
  mkdirSync(join(fixture.root, 'home'), { recursive: true });
  writeFileSync(
    fixture.configFile,
    JSON.stringify({
      version: 1,
      language: 'zh-CN',
      trustedProjects: [fixture.project, 'relative/path'],
      chatOnlyProjects: [fixture.project],
    }),
  );

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(projectMode(loaded, fixture.project), MODES.CHAT);
  assert.deepEqual(loaded.trustedProjects, []);
});

test('global config ships with OpenAI, Anthropic and regional provider presets', t => {
  const fixture = createFixture(t);
  const config = loadGlobalConfig({ env: fixture.env });
  const ids = config.providers.map(provider => provider.id);

  assert.equal(config.outputFormat, 'standard');
  assert.equal(config.activeProviderId, 'openai');
  assert.deepEqual(ids.slice(0, 2), ['openai', 'anthropic']);
  for (const id of [
    'deepseek',
    'kimi',
    'kimi-anthropic',
    'doubao',
    'qwen',
    'qwen-intl',
    'hunyuan',
    'xiaomi-mimo',
    'xiaomi-mimo-token',
  ]) {
    assert.ok(ids.includes(id), `missing preset ${id}`);
  }

  function byId(id: string): Provider {
    const provider = config.providers.find(candidate => candidate.id === id);
    assert.ok(provider, `missing preset ${id}`);
    return provider;
  }
  assert.equal(byId('deepseek').baseUrl, 'https://api.deepseek.com');
  assert.deepEqual(
    byId('deepseek').models.map(model => model.id),
    ['deepseek-flash', 'deepseek-v4-pro'],
  );
  assert.equal(byId('kimi').baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(byId('kimi-anthropic').format, 'anthropic');
  assert.equal(byId('doubao').baseUrl, 'https://ark.cn-beijing.volces.com/api/v3');
  assert.equal(
    byId('qwen').baseUrl,
    'https://dashscope.aliyuncs.com/compatible-mode/v1',
  );
  assert.equal(
    byId('qwen-intl').baseUrl,
    'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  );
  assert.equal(
    byId('hunyuan').baseUrl,
    'https://api.hunyuan.cloud.tencent.com/v1',
  );
  assert.equal(byId('xiaomi-mimo').baseUrl, 'https://api.xiaomimimo.com/v1');
  assert.equal(
    byId('xiaomi-mimo-token').baseUrl,
    'https://token-plan-cn.xiaomimimo.com/v1',
  );
});

test('provider settings, models and api keys persist', t => {
  const fixture = createFixture(t);
  let config = setOutputFormat(emptyGlobalConfig(), 'detailed');
  config = setActiveProvider(config, 'anthropic');
  config = updateProvider(config, 'anthropic', {
    apiKey: 'sk-ant-test',
    model: 'claude-sonnet-4-5',
    thinking: 'high',
    baseUrl: 'https://example.test/v1',
    models: [
      { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', source: 'remote' },
    ],
  });

  const saved = saveGlobalConfig(config, { env: fixture.env });
  assert.equal(saved.ok, true);

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(loaded.activeProviderId, 'anthropic');
  assert.equal(loaded.outputFormat, 'detailed');

  const anthropic = loaded.providers.find(provider => provider.id === 'anthropic');
  assert.ok(anthropic);
  assert.equal(anthropic.apiKey, 'sk-ant-test');
  assert.equal(anthropic.model, 'claude-sonnet-4-5');
  assert.equal(anthropic.thinking, 'high');
  assert.equal(anthropic.baseUrl, 'https://example.test/v1');
  assert.deepEqual(anthropic.models, [
    { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', source: 'remote' },
  ]);
});

test('custom providers are appended, selected and normalized', t => {
  const fixture = createFixture(t);
  const config = addProvider(emptyGlobalConfig(), {
    name: 'Local',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
  });

  assert.equal(config.providers.length, 12);
  assert.equal(config.activeProviderId, config.providers[11].id);
  assert.equal(config.providers[11].name, 'Local');
  assert.equal(config.providers[11].format, 'openai');
  assert.equal(config.providers[11].thinking, 'off');

  const saved = saveGlobalConfig(config, { env: fixture.env });
  assert.equal(saved.ok, true);

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(loaded.providers.length, 12);
  assert.equal(loaded.providers[11].name, 'Local');
});

test('invalid provider and output values fall back to defaults', t => {
  const fixture = createFixture(t);
  mkdirSync(join(fixture.root, 'home'), { recursive: true });
  writeFileSync(
    fixture.configFile,
    JSON.stringify({
      version: 1,
      language: 'en',
      activeProviderId: 'missing',
      outputFormat: 'loud',
      providers: [
        {
          id: 'custom',
          name: 'Custom',
          format: 'weird',
          baseUrl: '',
          thinking: 'extreme',
        },
      ],
    }),
  );

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(loaded.activeProviderId, 'custom');
  assert.equal(loaded.outputFormat, 'standard');
  assert.equal(loaded.providers[0].format, 'openai');
  assert.equal(loaded.providers[0].thinking, 'off');
  assert.equal(loaded.providers[0].baseUrl, 'https://api.openai.com/v1');
});

test('agent projects default to workspace permission and can be changed', t => {
  const fixture = createFixture(t);
  let config = setProjectMode(emptyGlobalConfig(), fixture.project, MODES.AGENT);

  assert.equal(projectPermission(config, fixture.project), 'workspace');

  config = setProjectPermission(config, fixture.project, 'full');
  assert.equal(projectPermission(config, fixture.project), 'full');

  const saved = saveGlobalConfig(config, { env: fixture.env });
  assert.equal(saved.ok, true);

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(projectPermission(loaded, fixture.project), 'full');
});

test('web search settings persist with per-provider keys and base URLs', t => {
  const fixture = createFixture(t);
  let config = emptyGlobalConfig();

  assert.equal(config.webSearch.provider, 'off');
  assert.equal(config.webSearch.maxResults, 5);

  config = setWebSearchProvider(config, 'tavily');
  config = setWebSearchApiKey(config, 'tavily', '  tvly-test  ');
  config = setWebSearchBaseUrl(config, 'tavily', 'https://search.example/v1/');
  config = setWebSearchMaxResults(config, 8);

  const saved = saveGlobalConfig(config, { env: fixture.env });
  assert.equal(saved.ok, true);

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(loaded.webSearch.provider, 'tavily');
  assert.equal(loaded.webSearch.maxResults, 8);
  assert.equal(loaded.webSearch.apiKeys.tavily, 'tvly-test');
  assert.equal(loaded.webSearch.apiKeys.brave, '');
  assert.equal(loaded.webSearch.baseUrls.tavily, 'https://search.example/v1');
});

test('invalid web search settings fall back to safe defaults', t => {
  const fixture = createFixture(t);
  mkdirSync(join(fixture.root, 'home'), { recursive: true });
  writeFileSync(
    fixture.configFile,
    JSON.stringify({
      version: 2,
      webSearch: {
        provider: 'unknown',
        maxResults: 99,
        apiKeys: { tavily: 'key', unknown: 'nope' },
        baseUrls: { tavily: 'file:///etc/passwd', searxng: 'https://searx.example/' },
      },
    }),
  );

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(loaded.webSearch.provider, 'off');
  assert.equal(loaded.webSearch.maxResults, 10);
  assert.equal(loaded.webSearch.apiKeys.tavily, 'key');
  assert.equal(asRecord(loaded.webSearch.apiKeys)?.unknown, undefined);
  assert.equal(loaded.webSearch.baseUrls.tavily, '');
  assert.equal(loaded.webSearch.baseUrls.searxng, 'https://searx.example');
});

test('permissions are validated on load and unknown values fall back to workspace', t => {
  const fixture = createFixture(t);
  mkdirSync(join(fixture.root, 'home'), { recursive: true });
  writeFileSync(
    fixture.configFile,
    JSON.stringify({
      version: 2,
      trustedProjects: [fixture.project],
      projectPermissions: {
        [fixture.project]: 'root',
        relative: 'full',
      },
    }),
  );

  const loaded = loadGlobalConfig({ env: fixture.env });
  assert.equal(projectPermission(loaded, fixture.project), 'workspace');
  assert.deepEqual(loaded.projectPermissions, {});
});
