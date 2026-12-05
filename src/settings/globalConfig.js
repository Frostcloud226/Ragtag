import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { normalizeLocale } from '../i18n/index.js';
import { canonicalDirectory, globalConfigPath } from './paths.js';

export const GLOBAL_CONFIG_VERSION = 2;

export const MODES = {
  AGENT: 'agent',
  CHAT: 'chat',
};

export const PROVIDER_FORMATS = {
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
};

export const THINKING_LEVELS = ['off', 'low', 'medium', 'high'];

export const OUTPUT_FORMATS = ['standard', 'expanded', 'detailed'];

export const PERMISSIONS = {
  READ_ONLY: 'readonly',
  WORKSPACE: 'workspace',
  FULL: 'full',
};

export const PERMISSION_LEVELS = [
  PERMISSIONS.READ_ONLY,
  PERMISSIONS.WORKSPACE,
  PERMISSIONS.FULL,
];

const PROVIDER_PRESETS = [
  {
    id: 'openai',
    name: 'OpenAI',
    format: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: [],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    format: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: [],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    format: 'openai',
    baseUrl: 'https://api.deepseek.com',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek Chat', source: 'custom' },
      { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', source: 'custom' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot)',
    format: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'moonshot-v1-8k', name: 'Moonshot v1 8K', source: 'custom' },
      { id: 'moonshot-v1-32k', name: 'Moonshot v1 32K', source: 'custom' },
      { id: 'moonshot-v1-128k', name: 'Moonshot v1 128K', source: 'custom' },
    ],
  },
  {
    id: 'kimi-anthropic',
    name: 'Kimi (Anthropic)',
    format: 'anthropic',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    models: [
      { id: 'moonshot-v1-8k', name: 'Moonshot v1 8K', source: 'custom' },
      { id: 'moonshot-v1-32k', name: 'Moonshot v1 32K', source: 'custom' },
      { id: 'moonshot-v1-128k', name: 'Moonshot v1 128K', source: 'custom' },
    ],
  },
  {
    id: 'doubao',
    name: 'Doubao (Volcengine)',
    format: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [],
  },
  {
    id: 'qwen',
    name: 'Qwen (Beijing)',
    format: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen-plus', name: 'Qwen Plus', source: 'custom' },
      { id: 'qwen-max', name: 'Qwen Max', source: 'custom' },
      { id: 'qwen-turbo', name: 'Qwen Turbo', source: 'custom' },
    ],
  },
  {
    id: 'qwen-intl',
    name: 'Qwen (Singapore)',
    format: 'openai',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen-plus', name: 'Qwen Plus', source: 'custom' },
      { id: 'qwen-max', name: 'Qwen Max', source: 'custom' },
      { id: 'qwen-turbo', name: 'Qwen Turbo', source: 'custom' },
    ],
  },
  {
    id: 'hunyuan',
    name: 'Tencent Hunyuan',
    format: 'openai',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: [
      { id: 'hunyuan-turbos-latest', name: 'Hunyuan TurboS', source: 'custom' },
      { id: 'hunyuan-t1-latest', name: 'Hunyuan T1', source: 'custom' },
    ],
  },
  {
    id: 'xiaomi-mimo',
    name: 'Xiaomi MiMo',
    format: 'openai',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    models: [],
  },
  {
    id: 'xiaomi-mimo-token',
    name: 'Xiaomi MiMo (Token Plan)',
    format: 'openai',
    baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
    models: [],
  },
];

const PROVIDER_DEFAULTS = {
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
  },
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
  },
};

export function defaultProviders() {
  return PROVIDER_PRESETS.map(preset => ({
    id: preset.id,
    name: preset.name,
    format: preset.format,
    baseUrl: preset.baseUrl,
    apiKey: '',
    model: '',
    thinking: 'off',
    models: normalizeModels(preset.models),
  }));
}

export function emptyGlobalConfig() {
  return {
    version: GLOBAL_CONFIG_VERSION,
    language: null,
    trustedProjects: [],
    chatOnlyProjects: [],
    outputFormat: 'standard',
    activeProviderId: 'openai',
    providers: defaultProviders(),
    projectPermissions: {},
  };
}

function nonEmptyString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function normalizeProjects(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const projects = new Set();

  for (const entry of value) {
    if (typeof entry === 'string' && isAbsolute(entry)) {
      projects.add(entry);
    }
  }

  return [...projects].sort();
}

function normalizeModels(value) {
  if (!Array.isArray(value)) return [];

  const seen = new Set();
  const models = [];

  for (const entry of value) {
    const raw = typeof entry === 'string' ? { id: entry } : entry;
    if (!raw || typeof raw !== 'object') continue;

    const id = nonEmptyString(raw.id);
    if (!id || seen.has(id)) continue;

    seen.add(id);
    models.push({
      id,
      name: nonEmptyString(raw.name, id),
      source: raw.source === 'remote' ? 'remote' : 'custom',
    });
  }

  return models.sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeProvider(value, index) {
  const fallbackId = `provider-${index + 1}`;
  const id = nonEmptyString(value?.id, fallbackId);
  const format =
    value?.format === PROVIDER_FORMATS.ANTHROPIC
      ? PROVIDER_FORMATS.ANTHROPIC
      : PROVIDER_FORMATS.OPENAI;
  const defaults = PROVIDER_DEFAULTS[format];

  return {
    id,
    name: nonEmptyString(value?.name, defaults.name),
    format,
    baseUrl: nonEmptyString(value?.baseUrl, defaults.baseUrl),
    apiKey: typeof value?.apiKey === 'string' ? value.apiKey.trim() : '',
    model: nonEmptyString(value?.model),
    thinking: THINKING_LEVELS.includes(value?.thinking) ? value.thinking : 'off',
    models: normalizeModels(value?.models),
  };
}

function normalizeProviders(value) {
  if (!Array.isArray(value) || value.length === 0) {
    return defaultProviders();
  }

  const seen = new Set();
  const providers = [];

  for (const entry of value) {
    const provider = normalizeProvider(entry, providers.length);
    if (seen.has(provider.id)) continue;
    seen.add(provider.id);
    providers.push(provider);
  }

  if (providers.length === 0) {
    return defaultProviders();
  }

  // New presets are additive: existing provider credentials are preserved.
  for (const preset of defaultProviders()) {
    if (!seen.has(preset.id)) {
      seen.add(preset.id);
      providers.push(preset);
    }
  }

  return providers;
}

function normalizePermissions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};

  const permissions = {};

  for (const [directory, level] of Object.entries(value)) {
    if (!isAbsolute(directory) || !PERMISSION_LEVELS.includes(level)) continue;
    permissions[directory] = level;
  }

  return permissions;
}

function normalizeConfig(value) {
  const config = emptyGlobalConfig();

  if (!value || typeof value !== 'object') {
    return config;
  }

  config.language = normalizeLocale(value.language);
  config.trustedProjects = normalizeProjects(value.trustedProjects);
  config.chatOnlyProjects = normalizeProjects(value.chatOnlyProjects);
  config.providers = normalizeProviders(value.providers);
  config.activeProviderId = config.providers.some(
    provider => provider.id === value.activeProviderId,
  )
    ? value.activeProviderId
    : config.providers[0].id;
  config.outputFormat = OUTPUT_FORMATS.includes(value.outputFormat)
    ? value.outputFormat
    : 'standard';
  config.projectPermissions = normalizePermissions(value.projectPermissions);

  // Chat-only wins if the same path ever appears in both lists.
  const chatOnly = new Set(config.chatOnlyProjects);
  config.trustedProjects = config.trustedProjects.filter(project => !chatOnly.has(project));

  return config;
}

/**
 * Global config lives at ~/.ragtag/config.json and owns language, provider
 * credentials, model selection and trusted / chat-only project records.
 */
export function loadGlobalConfig({ env = process.env } = {}) {
  try {
    return normalizeConfig(JSON.parse(readFileSync(globalConfigPath(env), 'utf8')));
  } catch {
    return emptyGlobalConfig();
  }
}

export function saveGlobalConfig(config, { env = process.env } = {}) {
  const file = globalConfigPath(env);
  const normalized = normalizeConfig(config);

  try {
    mkdirSync(dirname(file), { recursive: true });

    const temporaryFile = `${file}.${process.pid}.tmp`;
    writeFileSync(temporaryFile, `${JSON.stringify(normalized, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    renameSync(temporaryFile, file);

    return { ok: true, file, config: normalized };
  } catch (error) {
    return { ok: false, error, file };
  }
}

/** Returns 'agent', 'chat' or null (never decided) for a directory. */
export function projectMode(config, directory = process.cwd()) {
  const key = canonicalDirectory(directory);

  if (config.chatOnlyProjects.includes(key)) return MODES.CHAT;
  if (config.trustedProjects.includes(key)) return MODES.AGENT;

  return null;
}

/** Record a directory as trusted/agent or chat-only, removing any old record. */
export function setProjectMode(config, directory = process.cwd(), mode) {
  const key = canonicalDirectory(directory);
  const trusted = new Set(config.trustedProjects);
  const chatOnly = new Set(config.chatOnlyProjects);

  trusted.delete(key);
  chatOnly.delete(key);

  const projectPermissions = { ...config.projectPermissions };

  if (mode === MODES.AGENT) {
    trusted.add(key);
    projectPermissions[key] ??= PERMISSIONS.WORKSPACE;
  } else if (mode === MODES.CHAT) {
    chatOnly.add(key);
  }

  return {
    ...config,
    trustedProjects: [...trusted].sort(),
    chatOnlyProjects: [...chatOnly].sort(),
    projectPermissions,
  };
}

/** Permission level for a directory. Agent projects default to workspace. */
export function projectPermission(config, directory = process.cwd()) {
  const key = canonicalDirectory(directory);
  return PERMISSION_LEVELS.includes(config.projectPermissions?.[key])
    ? config.projectPermissions[key]
    : PERMISSIONS.WORKSPACE;
}

export function setProjectPermission(config, directory, permission) {
  const key = canonicalDirectory(directory);
  const next = PERMISSION_LEVELS.includes(permission) ? permission : PERMISSIONS.WORKSPACE;

  return {
    ...config,
    projectPermissions: {
      ...config.projectPermissions,
      [key]: next,
    },
  };
}

export function setLanguage(config, language) {
  return {
    ...config,
    language: normalizeLocale(language),
  };
}

export function activeProvider(config) {
  return (
    config.providers.find(provider => provider.id === config.activeProviderId) ??
    config.providers[0] ??
    null
  );
}

export function setActiveProvider(config, providerId) {
  if (!config.providers.some(provider => provider.id === providerId)) {
    return config;
  }

  return { ...config, activeProviderId: providerId };
}

export function updateProvider(config, providerId, patch) {
  return {
    ...config,
    providers: config.providers.map(provider =>
      provider.id === providerId ? { ...provider, ...patch } : provider,
    ),
  };
}

export function addProvider(config, input = {}) {
  const format =
    input.format === PROVIDER_FORMATS.ANTHROPIC
      ? PROVIDER_FORMATS.ANTHROPIC
      : PROVIDER_FORMATS.OPENAI;
  const defaults = PROVIDER_DEFAULTS[format];
  const id = nonEmptyString(input.id, `custom-${randomUUID()}`);
  const provider = normalizeProvider(
    {
      ...input,
      id,
      name: nonEmptyString(input.name, `Custom ${config.providers.length + 1}`),
      format,
      baseUrl: nonEmptyString(input.baseUrl, defaults.baseUrl),
    },
    config.providers.length,
  );

  return {
    ...config,
    providers: [...config.providers, provider],
    activeProviderId: provider.id,
  };
}

export function setOutputFormat(config, format) {
  return {
    ...config,
    outputFormat: OUTPUT_FORMATS.includes(format) ? format : config.outputFormat,
  };
}
