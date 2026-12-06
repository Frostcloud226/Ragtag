import {
  MAX_SEARCH_RESULTS,
  OUTPUT_FORMATS,
  PERMISSION_LEVELS,
  PERMISSIONS,
  PROVIDER_FORMATS,
  SEARCH_PROVIDERS,
  THINKING_LEVELS,
  emptyWebSearch,
  webSearchProviderMeta,
} from '../settings/globalConfig.js';
import { LOCALES } from '../i18n/index.js';
import type { TranslateFn } from '../i18n/index.js';
import { prettyPath } from '../config.js';
import { globalConfigPath, projectConfigPath } from '../settings/paths.js';
import type { WebSearchConfig } from '../settings/types.js';
import type { OutputFormat, Permission, ProjectMode, Provider } from '../types.js';
import type { PanelRow, PanelSection } from './content.js';

/** One value a cycle row can switch between. */
export interface SettingsOption {
  value: string | number;
  label: string;
}

export type SettingsItemType = 'cycle' | 'text' | 'action';

/** A selectable settings row. `rawValue` drives cycling; `value` is displayed. */
export interface SettingsItem extends PanelRow {
  id: string;
  type: SettingsItemType;
  label: string;
  description: string;
  value: string;
  rawValue?: string | number;
  options?: SettingsOption[];
  editValue?: string;
  editHint?: string;
  editFooter?: string;
  placeholder?: string;
  secret?: boolean;
}

export interface SettingsGroup {
  heading: string;
  items: SettingsItem[];
}

export interface BuildSettingsGroupsArgs {
  t: TranslateFn;
  locale: string;
  mode: ProjectMode | undefined;
  provider: Provider | null;
  providers: Provider[];
  outputFormat: OutputFormat;
  permission?: Permission;
  webSearch?: WebSearchConfig;
}

export interface BuildSettingsInfoSectionsArgs {
  t: TranslateFn;
  globalPath?: string;
  projectPath?: string;
}

function outputLabel(value: string, t: TranslateFn): string {
  return t(`panel.config.values.${value}`) ?? value;
}

function thinkingLabel(value: string, t: TranslateFn): string {
  return t(`panel.config.values.${value}`) ?? value;
}

/** Selectable settings. `rawValue` drives cycling; `value` is what users see. */
export function buildSettingsGroups({
  t,
  locale,
  mode,
  provider,
  providers,
  outputFormat,
  permission = PERMISSIONS.WORKSPACE,
  webSearch = emptyWebSearch(),
}: BuildSettingsGroupsArgs): SettingsGroup[] {
  const isAgent = mode === 'agent';
  const providerOptions: SettingsOption[] = providers.map(entry => ({
    value: entry.id,
    label: entry.name,
  }));
  const searchMeta = webSearchProviderMeta(webSearch.provider);
  const searchKey =
    webSearch.provider === 'off'
      ? ''
      : (webSearch.apiKeys?.[webSearch.provider] ?? '');
  const searchBaseUrl =
    webSearch.provider === 'off'
      ? ''
      : (webSearch.baseUrls?.[webSearch.provider] ?? '');
  const maxResultsOptions: SettingsOption[] = Array.from(
    { length: MAX_SEARCH_RESULTS },
    (_, index) => {
      const value = index + 1;
      return { value, label: t('panel.config.values.results', { count: value }) };
    },
  );

  const generalItems: SettingsItem[] = [
    {
      id: 'outputFormat',
      type: 'cycle',
      label: t('panel.config.items.outputFormat.label'),
      description: t('panel.config.items.outputFormat.description'),
      value: outputLabel(outputFormat, t),
      rawValue: outputFormat,
      options: OUTPUT_FORMATS.map(value => ({
        value,
        label: outputLabel(value, t),
      })),
    },
    {
      id: 'language',
      type: 'cycle',
      label: t('panel.config.items.language.label'),
      description: t('panel.config.items.language.description'),
      value: LOCALES[locale]?.name ?? locale,
      rawValue: locale,
      options: Object.entries(LOCALES).map(([value, entry]) => ({
        value,
        label: entry.name,
      })),
    },
  ];

  const clearApiKeyItems: SettingsItem[] = provider?.apiKey
    ? [
        {
          id: 'clearApiKey',
          type: 'action',
          label: t('panel.config.items.clearApiKey.label'),
          description: t('panel.config.items.clearApiKey.description'),
          value: '×',
        },
      ]
    : [];

  const modelItems: SettingsItem[] = [
    {
      id: 'provider',
      type: 'cycle',
      label: t('panel.config.items.provider.label'),
      description: t('panel.config.items.provider.description'),
      value: provider?.name ?? t('panel.config.values.notSet'),
      rawValue: provider?.id ?? '',
      options: providerOptions,
    },
    {
      id: 'providerName',
      type: 'text',
      label: t('panel.config.items.providerName.label'),
      description: t('panel.config.items.providerName.description'),
      value: provider?.name ?? t('panel.config.values.notSet'),
      editValue: provider?.name ?? '',
      editHint: t('panel.config.items.providerName.editHint'),
      editFooter: t('panel.config.items.providerName.editFooter'),
      placeholder: 'OpenAI',
    },
    {
      id: 'model',
      type: 'action',
      label: t('panel.config.items.model.label'),
      description: t('panel.config.items.model.description'),
      value: provider?.model || t('panel.config.values.notSet'),
      note: provider?.models?.length
        ? t('panel.models.count', { count: provider.models.length })
        : null,
    },
    {
      id: 'thinking',
      type: 'cycle',
      label: t('panel.config.items.thinking.label'),
      description: t('panel.config.items.thinking.description'),
      value: thinkingLabel(provider?.thinking ?? 'off', t),
      rawValue: provider?.thinking ?? 'off',
      options: THINKING_LEVELS.map(value => ({
        value,
        label: thinkingLabel(value, t),
      })),
    },
    {
      id: 'providerFormat',
      type: 'cycle',
      label: t('panel.config.items.providerFormat.label'),
      description: t('panel.config.items.providerFormat.description'),
      value:
        provider?.format === PROVIDER_FORMATS.ANTHROPIC
          ? t('panel.config.values.formatAnthropic')
          : t('panel.config.values.formatOpenAI'),
      rawValue: provider?.format ?? PROVIDER_FORMATS.OPENAI,
      options: [
        { value: PROVIDER_FORMATS.OPENAI, label: t('panel.config.values.formatOpenAI') },
        {
          value: PROVIDER_FORMATS.ANTHROPIC,
          label: t('panel.config.values.formatAnthropic'),
        },
      ],
    },
    {
      id: 'baseUrl',
      type: 'text',
      label: t('panel.config.items.baseUrl.label'),
      description: t('panel.config.items.baseUrl.description'),
      value: provider?.baseUrl || t('panel.config.values.notSet'),
      editValue: provider?.baseUrl ?? '',
      editHint: t('panel.config.items.baseUrl.editHint'),
      editFooter: t('panel.config.items.baseUrl.editFooter'),
      placeholder: 'https://api.openai.com/v1',
    },
    {
      id: 'apiKey',
      type: 'text',
      label: t('panel.config.items.apiKey.label'),
      description: t('panel.config.items.apiKey.description'),
      value: provider?.apiKey
        ? t('panel.config.values.apiKeySet')
        : t('panel.config.values.notSet'),
      editValue: '',
      editHint: t('panel.config.items.apiKey.editHint'),
      editFooter: t('panel.config.items.apiKey.editFooter'),
      placeholder: t('panel.config.items.apiKey.placeholder'),
      secret: true,
    },
    ...clearApiKeyItems,
    {
      id: 'addProvider',
      type: 'action',
      label: t('panel.config.items.addProvider.label'),
      description: t('panel.config.items.addProvider.description'),
      value: '+',
    },
  ];

  const searchItems: SettingsItem[] = [
    {
      id: 'webSearchProvider',
      type: 'cycle',
      label: t('panel.config.items.webSearchProvider.label'),
      description: t('panel.config.items.webSearchProvider.description'),
      value: searchMeta?.name ?? t('panel.config.values.off'),
      rawValue: webSearch.provider,
      options: [
        { value: 'off', label: t('panel.config.values.off') },
        ...SEARCH_PROVIDERS.map(entry => ({ value: entry.id, label: entry.name })),
      ],
    },
  ];

  if (searchMeta) {
    if (!searchMeta.keyless) {
      searchItems.push({
        id: 'webSearchApiKey',
        type: 'text',
        label: t('panel.config.items.webSearchApiKey.label', {
          provider: searchMeta.name,
        }),
        description: t('panel.config.items.webSearchApiKey.description', {
          provider: searchMeta.name,
        }),
        value: searchKey
          ? t('panel.config.values.apiKeySet')
          : t('panel.config.values.notSet'),
        editValue: '',
        editHint: t('panel.config.items.webSearchApiKey.editHint'),
        editFooter: t('panel.config.items.webSearchApiKey.editFooter'),
        placeholder: searchMeta.keyHint || t('panel.config.values.notSet'),
        secret: true,
      });
    }

    searchItems.push({
      id: 'webSearchBaseUrl',
      type: 'text',
      label: t('panel.config.items.webSearchBaseUrl.label'),
      description: searchMeta.keyless
        ? t('panel.config.items.webSearchBaseUrl.descriptionRequired')
        : t('panel.config.items.webSearchBaseUrl.description'),
      value:
        searchBaseUrl ||
        searchMeta.defaultBaseUrl ||
        t('panel.config.values.notSet'),
      editValue: searchBaseUrl,
      editHint: t('panel.config.items.webSearchBaseUrl.editHint'),
      editFooter: t('panel.config.items.webSearchBaseUrl.editFooter'),
      placeholder:
        searchMeta.defaultBaseUrl || 'https://searxng.example.com',
    });

    if (searchKey && !searchMeta.keyless) {
      searchItems.push({
        id: 'clearWebSearchKey',
        type: 'action',
        label: t('panel.config.items.clearWebSearchKey.label', {
          provider: searchMeta.name,
        }),
        description: t(
          'panel.config.items.clearWebSearchKey.description',
        ),
        value: '×',
      });
    }

    searchItems.push({
      id: 'webSearchMaxResults',
      type: 'cycle',
      label: t('panel.config.items.webSearchMaxResults.label'),
      description: t('panel.config.items.webSearchMaxResults.description'),
      value: t('panel.config.values.results', {
        count: webSearch.maxResults,
      }),
      rawValue: webSearch.maxResults,
      options: maxResultsOptions,
    });
  }

  const directoryItems: SettingsItem[] = [
    {
      id: 'permission',
      type: 'cycle',
      label: t('panel.config.items.permission.label'),
      description: t('panel.config.items.permission.description'),
      value: t(`permission.${permission}`),
      rawValue: permission,
      options: PERMISSION_LEVELS.map(value => ({
        value,
        label: t(`permission.${value}`),
      })),
    },
    {
      id: 'mode',
      type: 'action',
      label: t('panel.config.items.mode.label'),
      description: t('panel.config.items.mode.description'),
      value: isAgent ? t('mode.agent') : t('mode.chat'),
      note: isAgent ? t('mode.trusted') : t('mode.searchOnly'),
    },
  ];

  return [
    {
      heading: t('panel.config.sections.general'),
      items: generalItems,
    },
    {
      heading: t('panel.config.sections.model'),
      items: modelItems,
    },
    {
      heading: t('panel.config.sections.webSearch'),
      items: searchItems,
    },
    {
      heading: t('panel.config.sections.directory'),
      items: directoryItems,
    },
  ];
}

/** Read-only file locations shown below the settings. */
export function buildSettingsInfoSections({
  t,
  globalPath = globalConfigPath(),
  projectPath = projectConfigPath(),
}: BuildSettingsInfoSectionsArgs): PanelSection[] {
  return [
    {
      heading: t('panel.config.sections.files'),
      rows: [
        {
          label: t('panel.config.labels.globalFile'),
          value: prettyPath(globalPath),
        },
        {
          label: t('panel.config.labels.projectFile'),
          value: prettyPath(projectPath),
        },
      ],
    },
  ];
}
