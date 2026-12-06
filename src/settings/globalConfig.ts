import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { normalizeLocale } from '../i18n/index.js';
import { asRecord } from '../types.js';
import type {
  ModelEntry,
  OutputFormat,
  Permission,
  Provider,
  ProviderFormat,
  ProjectMode,
  ThinkingLevel,
} from '../types.js';
import type {
  GlobalConfig,
  GlobalConfigOptions,
  Language,
  SaveGlobalConfigResult,
  SearchProviderId,
  SearchProviderMeta,
  WebSearchConfig,
  WebSearchProvider,
} from './types.js';
import { canonicalDirectory, globalConfigPath } from './paths.js';

export const GLOBAL_CONFIG_VERSION = 2;

export const MODES = {
  AGENT: 'agent',
  CHAT: 'chat',
} as const;

export const PROVIDER_FORMATS = {
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
} as const;

export const THINKING_LEVELS: ThinkingLevel[] = ['off', 'low', 'medium', 'high'];

export const OUTPUT_FORMATS: OutputFormat[] = ['standard', 'expanded', 'detailed'];

export const PERMISSIONS = {
  READ_ONLY: 'readonly',
  WORKSPACE: 'workspace',
  FULL: 'full',
} as const;

export const PERMISSION_LEVELS: Permission[] = [
  PERMISSIONS.READ_ONLY,
  PERMISSIONS.WORKSPACE,
  PERMISSIONS.FULL,
];

/**
 * Search backends available to the `web_search` tool. These are deliberately
 * separate from model providers: Ragtag can talk to any OpenAI/Anthropic
 * compatible endpoint while searching through a dedicated search API.
 *
 * `keyless` backends need a base URL instead of an API key (SearXNG).
 */
export const SEARCH_PROVIDERS: SearchProviderMeta[] = [
  {
    id: 'tavily',
    name: 'Tavily',
    defaultBaseUrl: 'https://api.tavily.com',
    envKey: 'TAVILY_API_KEY',
    keyHint: 'tvly-...',
  },
  {
    id: 'brave',
    name: 'Brave Search',
    defaultBaseUrl: 'https://api.search.brave.com',
    envKey: 'BRAVE_SEARCH_API_KEY',
    keyHint: 'Brave Search subscription token',
  },
  {
    id: 'exa',
    name: 'Exa',
    defaultBaseUrl: 'https://api.exa.ai',
    envKey: 'EXA_API_KEY',
    keyHint: 'exa API key',
  },
  {
    id: 'serper',
    name: 'Serper',
    defaultBaseUrl: 'https://google.serper.dev',
    envKey: 'SERPER_API_KEY',
    keyHint: 'Serper API key',
  },
  {
    id: 'bocha',
    name: 'Bocha',
    defaultBaseUrl: 'https://api.bocha.cn',
    envKey: 'BOCHA_API_KEY',
    keyHint: 'sk-...',
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot)',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    envKey: 'MOONSHOT_API_KEY',
    keyHint: 'sk-...',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    envKey: 'DEEPSEEK_API_KEY',
    keyHint: 'sk-...',
  },
  {
    id: 'zhipu',
    name: 'Zhipu (GLM)',
    defaultBaseUrl: 'https://open.bigmodel.cn/api',
    envKey: 'ZHIPU_API_KEY',
    keyHint: 'API key',
  },
  {
    id: 'searxng',
    name: 'SearXNG',
    defaultBaseUrl: '',
    baseUrlEnv: 'SEARXNG_URL',
    keyless: true,
    keyHint: '',
  },
];

export const SEARCH_PROVIDER_IDS: SearchProviderId[] = SEARCH_PROVIDERS.map(
  provider => provider.id,
);

export const DEFAULT_SEARCH_RESULTS = 5;
export const MAX_SEARCH_RESULTS = 10;

export function webSearchProviderMeta(providerId: string): SearchProviderMeta | null {
  return SEARCH_PROVIDERS.find(provider => provider.id === providerId) ?? null;
}

export function emptyWebSearch(): WebSearchConfig {
  return {
    provider: 'off',
    maxResults: DEFAULT_SEARCH_RESULTS,
    apiKeys: Object.fromEntries(
      SEARCH_PROVIDERS.map(provider => [provider.id, '']),
    ) as Record<SearchProviderId, string>,
    baseUrls: Object.fromEntries(
      SEARCH_PROVIDERS.map(provider => [provider.id, '']),
    ) as Record<SearchProviderId, string>,
  };
}

interface ProviderPreset {
  id: string;
  name: string;
  format: ProviderFormat;
  baseUrl: string;
  models: ModelEntry[];
}

const PROVIDER_PRESETS: ProviderPreset[] = [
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
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', source: 'custom' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', source: 'custom' },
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

const PROVIDER_DEFAULTS: Record<ProviderFormat, { name: string; baseUrl: string }> = {
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
  },
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
  },
};

export function defaultProviders(): Provider[] {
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

export function emptyGlobalConfig(): GlobalConfig {
  return {
    version: GLOBAL_CONFIG_VERSION,
    language: null,
    trustedProjects: [],
    chatOnlyProjects: [],
    outputFormat: 'standard',
    activeProviderId: 'openai',
    providers: defaultProviders(),
    projectPermissions: {},
    webSearch: emptyWebSearch(),
  };
}

function nonEmptyString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === 'string' && THINKING_LEVELS.includes(value as ThinkingLevel);
}

function isOutputFormat(value: unknown): value is OutputFormat {
  return typeof value === 'string' && OUTPUT_FORMATS.includes(value as OutputFormat);
}

function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && PERMISSION_LEVELS.includes(value as Permission);
}

function isSearchProviderId(value: unknown): value is SearchProviderId {
  return typeof value === 'string' && SEARCH_PROVIDER_IDS.includes(value as SearchProviderId);
}

function isWebSearchProvider(value: unknown): value is WebSearchProvider {
  return value === 'off' || isSearchProviderId(value);
}

const normalizeLocaleTyped: (value: unknown) => Language | null = normalizeLocale;

function normalizeProjects(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const projects = new Set<string>();

  for (const entry of value) {
    if (typeof entry === 'string' && isAbsolute(entry)) {
      projects.add(entry);
    }
  }

  return [...projects].sort();
}

function normalizeModels(value: unknown): ModelEntry[] {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();
  const models: ModelEntry[] = [];

  for (const entry of value) {
    const raw = typeof entry === 'string' ? { id: entry } : entry;
    const record = asRecord(raw);
    if (!record) continue;

    const id = nonEmptyString(record.id);
    if (!id || seen.has(id)) continue;

    seen.add(id);
    models.push({
      id,
      name: nonEmptyString(record.name, id),
      source: record.source === 'remote' ? 'remote' : 'custom',
    });
  }

  return models.sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeProvider(value: unknown, index: number): Provider {
  const record = asRecord(value);
  const fallbackId = `provider-${index + 1}`;
  const id = nonEmptyString(record?.id, fallbackId);
  const format: ProviderFormat =
    record?.format === PROVIDER_FORMATS.ANTHROPIC
      ? PROVIDER_FORMATS.ANTHROPIC
      : PROVIDER_FORMATS.OPENAI;
  const defaults = PROVIDER_DEFAULTS[format];
  const thinking = record?.thinking;

  return {
    id,
    name: nonEmptyString(record?.name, defaults.name),
    format,
    baseUrl: nonEmptyString(record?.baseUrl, defaults.baseUrl),
    apiKey: typeof record?.apiKey === 'string' ? record.apiKey.trim() : '',
    model: nonEmptyString(record?.model),
    thinking: isThinkingLevel(thinking) ? thinking : 'off',
    models: normalizeModels(record?.models),
  };
}

function normalizeProviders(value: unknown): Provider[] {
  if (!Array.isArray(value) || value.length === 0) {
    return defaultProviders();
  }

  const seen = new Set<string>();
  const providers: Provider[] = [];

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

function normalizeHttpUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';

  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function normalizeWebSearch(value: unknown): WebSearchConfig {
  const search = emptyWebSearch();
  const record = asRecord(value);

  if (!record) {
    return search;
  }

  if (isSearchProviderId(record.provider)) {
    search.provider = record.provider;
  }

  const maxResults = Number(record.maxResults);
  if (Number.isInteger(maxResults)) {
    search.maxResults = Math.min(MAX_SEARCH_RESULTS, Math.max(1, maxResults));
  }

  const apiKeys = asRecord(record.apiKeys);
  const baseUrls = asRecord(record.baseUrls);

  for (const provider of SEARCH_PROVIDERS) {
    const key = apiKeys?.[provider.id];
    const baseUrl = baseUrls?.[provider.id];

    if (typeof key === 'string') search.apiKeys[provider.id] = key.trim();
    search.baseUrls[provider.id] = normalizeHttpUrl(baseUrl);
  }

  return search;
}

function normalizePermissions(value: unknown): Record<string, Permission> {
  const record = asRecord(value);
  if (!record) return {};

  const permissions: Record<string, Permission> = {};

  for (const [directory, level] of Object.entries(record)) {
    if (!isAbsolute(directory) || !isPermission(level)) continue;
    permissions[directory] = level;
  }

  return permissions;
}

function normalizeConfig(value: unknown): GlobalConfig {
  const config = emptyGlobalConfig();

  if (!value || typeof value !== 'object') {
    return config;
  }

  const record = value as Record<string, unknown>;

  config.language = normalizeLocaleTyped(record.language);
  config.trustedProjects = normalizeProjects(record.trustedProjects);
  config.chatOnlyProjects = normalizeProjects(record.chatOnlyProjects);
  config.providers = normalizeProviders(record.providers);
  const activeProviderId = record.activeProviderId;
  config.activeProviderId =
    typeof activeProviderId === 'string' &&
    config.providers.some(provider => provider.id === activeProviderId)
      ? activeProviderId
      : config.providers[0].id;
  config.outputFormat = isOutputFormat(record.outputFormat) ? record.outputFormat : 'standard';
  config.projectPermissions = normalizePermissions(record.projectPermissions);
  config.webSearch = normalizeWebSearch(record.webSearch);

  // Chat-only wins if the same path ever appears in both lists.
  const chatOnly = new Set(config.chatOnlyProjects);
  config.trustedProjects = config.trustedProjects.filter(project => !chatOnly.has(project));

  return config;
}

/**
 * Global config lives at ~/.ragtag/config.json and owns language, provider
 * credentials, model selection and trusted / chat-only project records.
 */
export function loadGlobalConfig({ env = process.env }: GlobalConfigOptions = {}): GlobalConfig {
  try {
    const parsed: unknown = JSON.parse(readFileSync(globalConfigPath(env), 'utf8'));
    return normalizeConfig(parsed);
  } catch {
    return emptyGlobalConfig();
  }
}

export function saveGlobalConfig(
  config: GlobalConfig,
  { env = process.env }: GlobalConfigOptions = {},
): SaveGlobalConfigResult {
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
export function projectMode(
  config: GlobalConfig,
  directory: string = process.cwd(),
): ProjectMode | null {
  const key = canonicalDirectory(directory);

  if (config.chatOnlyProjects.includes(key)) return MODES.CHAT;
  if (config.trustedProjects.includes(key)) return MODES.AGENT;

  return null;
}

/** Record a directory as trusted/agent or chat-only, removing any old record. */
export function setProjectMode(
  config: GlobalConfig,
  directory: string = process.cwd(),
  mode: string,
): GlobalConfig {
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
export function projectPermission(
  config: GlobalConfig,
  directory: string = process.cwd(),
): Permission {
  const key = canonicalDirectory(directory);
  const stored = config.projectPermissions?.[key];
  return isPermission(stored) ? stored : PERMISSIONS.WORKSPACE;
}

export function setProjectPermission(
  config: GlobalConfig,
  directory: string,
  permission: unknown,
): GlobalConfig {
  const key = canonicalDirectory(directory);
  const next = isPermission(permission) ? permission : PERMISSIONS.WORKSPACE;

  return {
    ...config,
    projectPermissions: {
      ...config.projectPermissions,
      [key]: next,
    },
  };
}

export function setLanguage(config: GlobalConfig, language: unknown): GlobalConfig {
  return {
    ...config,
    language: normalizeLocaleTyped(language),
  };
}

export function activeProvider(config: GlobalConfig): Provider | null {
  return (
    config.providers.find(provider => provider.id === config.activeProviderId) ??
    config.providers[0] ??
    null
  );
}

export function setActiveProvider(config: GlobalConfig, providerId: string): GlobalConfig {
  if (!config.providers.some(provider => provider.id === providerId)) {
    return config;
  }

  return { ...config, activeProviderId: providerId };
}

export function updateProvider(
  config: GlobalConfig,
  providerId: string,
  patch: Partial<Provider>,
): GlobalConfig {
  return {
    ...config,
    providers: config.providers.map(provider =>
      provider.id === providerId ? { ...provider, ...patch } : provider,
    ),
  };
}

export function addProvider(config: GlobalConfig, input: Partial<Provider> = {}): GlobalConfig {
  const format: ProviderFormat =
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

export function setOutputFormat(config: GlobalConfig, format: unknown): GlobalConfig {
  return {
    ...config,
    outputFormat: isOutputFormat(format) ? format : config.outputFormat,
  };
}

export function setWebSearchProvider(config: GlobalConfig, provider: unknown): GlobalConfig {
  if (!isWebSearchProvider(provider)) {
    return config;
  }

  return {
    ...config,
    webSearch: {
      ...config.webSearch,
      provider,
    },
  };
}

export function setWebSearchApiKey(
  config: GlobalConfig,
  provider: unknown,
  apiKey: unknown,
): GlobalConfig {
  if (!isSearchProviderId(provider)) return config;

  return {
    ...config,
    webSearch: {
      ...config.webSearch,
      apiKeys: {
        ...config.webSearch.apiKeys,
        [provider]: typeof apiKey === 'string' ? apiKey.trim() : '',
      },
    },
  };
}

export function setWebSearchBaseUrl(
  config: GlobalConfig,
  provider: unknown,
  baseUrl: unknown,
): GlobalConfig {
  if (!isSearchProviderId(provider)) return config;

  return {
    ...config,
    webSearch: {
      ...config.webSearch,
      baseUrls: {
        ...config.webSearch.baseUrls,
        [provider]: normalizeHttpUrl(baseUrl),
      },
    },
  };
}

export function setWebSearchMaxResults(config: GlobalConfig, maxResults: unknown): GlobalConfig {
  const value = Number(maxResults);
  if (!Number.isInteger(value)) return config;

  return {
    ...config,
    webSearch: {
      ...config.webSearch,
      maxResults: Math.min(MAX_SEARCH_RESULTS, Math.max(1, value)),
    },
  };
}
