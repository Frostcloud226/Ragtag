import React, { useEffect, useRef, useState } from 'react';
import { randomUUID } from 'node:crypto';
import { Box, Text, useApp, useInput, useWindowSize } from 'ink';
import Footer from './components/Footer.js';
import Header from './components/Header.js';
import PromptInput from './components/PromptInput.js';
import Transcript from './components/Transcript.js';
import { APP_NAME, USERNAME, prettyCwd } from './config.js';
import {
  LOCALES,
  alternateLocale,
  normalizeLocale,
  resolveLocale,
  translate,
} from './i18n/index.js';
import Onboarding from './onboarding/Onboarding.js';
import ModelPanel from './panels/ModelPanel.js';
import SettingsPanel from './panels/SettingsPanel.js';
import StaticPanel from './panels/StaticPanel.js';
import { buildHelpSections } from './panels/content.js';
import { buildSettingsGroups, buildSettingsInfoSections } from './panels/settings.js';
import { streamChat } from './ai/client.js';
import { fetchProviderModels, mergeModelLists } from './ai/models.js';
import { isLocalEndpoint } from './ai/providers.js';
import { buildSystemPrompt } from './ai/systemPrompt.js';
import { executeTool, toolsForSession } from './ai/tools.js';
import { buildTranscriptLines } from './output/format.js';
import {
  activeProvider,
  addProvider,
  loadGlobalConfig,
  projectMode,
  projectPermission,
  saveGlobalConfig,
  setActiveProvider,
  setLanguage,
  setOutputFormat,
  setProjectMode,
  setProjectPermission,
  updateProvider,
} from './settings/globalConfig.js';
import {
  appendHistoryEntry,
  clearHistory,
  ensureProject,
  readHistory,
} from './settings/projectConfig.js';
import { colors } from './theme.js';

const h = React.createElement;
const MAX_TOOL_ROUNDS = 12;

function parseTime(value, fallback = Date.now()) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function hydrateHistory(records) {
  return records.flatMap(record => {
    if (!record || (record.role !== 'user' && record.role !== 'assistant')) return [];

    const id = typeof record.id === 'string' ? record.id : randomUUID();
    const createdAt = parseTime(record.at);

    if (record.role === 'user') {
      return [
        {
          id,
          role: 'user',
          content: typeof record.content === 'string' ? record.content : '',
          createdAt,
        },
      ];
    }

    const toolCalls = Array.isArray(record.toolCalls)
      ? record.toolCalls
          .filter(tool => tool && typeof tool.name === 'string')
          .map(tool => ({
            id: typeof tool.id === 'string' ? tool.id : randomUUID(),
            name: tool.name,
            arguments: tool.arguments ?? {},
            rawArguments: tool.rawArguments ?? '',
            status: tool.status === 'done' || tool.status === 'error' ? tool.status : 'error',
            result: tool.result ?? null,
            error: tool.error ?? null,
            startedAt: tool.startedAt ?? createdAt,
            finishedAt: tool.finishedAt ?? createdAt,
          }))
      : [];

    const content = typeof record.content === 'string' ? record.content : '';
    const reasoning = typeof record.reasoning === 'string' ? record.reasoning : '';
    const error = typeof record.error === 'string' ? record.error : null;

    if (!content && !reasoning && toolCalls.length === 0 && !error) return [];

    return [
      {
        id,
        role: 'assistant',
        content,
        reasoning,
        reasoningSignature:
          typeof record.reasoningSignature === 'string' ? record.reasoningSignature : null,
        toolCalls,
        usage: record.usage ?? null,
        status: 'done',
        startedAt: typeof record.startedAt === 'number' ? record.startedAt : createdAt,
        finishedAt: typeof record.finishedAt === 'number' ? record.finishedAt : createdAt,
        reasoningFinishedAt:
          typeof record.reasoningFinishedAt === 'number' ? record.reasoningFinishedAt : null,
        error,
      },
    ];
  });
}

export default function App() {
  const { columns, rows } = useWindowSize();
  const { exit } = useApp();

  const [initial] = useState(() => {
    const config = loadGlobalConfig();
    const mode = projectMode(config, process.cwd());
    const restored = hydrateHistory(readHistory(process.cwd(), { limit: 100 }).entries);

    return {
      config,
      mode,
      conversation: restored,
      screen: mode ? (restored.length > 0 ? 'chat' : 'home') : 'onboarding',
      locale: resolveLocale({ saved: config.language }),
    };
  });

  const [globalConfig, setGlobalConfig] = useState(initial.config);
  const configRef = useRef(initial.config);
  const [screen, setScreen] = useState(initial.screen);
  const [session, setSession] = useState(
    initial.mode ? { mode: initial.mode, trusted: initial.mode === 'agent' } : null,
  );
  const [onboardingReturn, setOnboardingReturn] = useState('home');
  const [panelReturn, setPanelReturn] = useState('home');
  const [settingsFocus, setSettingsFocus] = useState(null);
  const [locale, setLocale] = useState(initial.locale);
  const [notice, setNotice] = useState(null);
  const [inputKey, setInputKey] = useState(0);

  const [conversation, setConversation] = useState(initial.conversation);
  const conversationRef = useRef(initial.conversation);
  const [running, setRunning] = useState(false);
  const [scrollFromBottom, setScrollFromBottom] = useState(0);
  const abortRef = useRef(null);

  const [modelsPanel, setModelsPanel] = useState({
    models: [],
    loading: false,
    error: null,
    status: null,
  });
  const [modelsReturn, setModelsReturn] = useState('home');
  const modelRequestRef = useRef(0);

  const t = (key, values) => translate(locale, key, values);
  const provider = activeProvider(globalConfig);
  const chatViewport = Math.max(3, rows - 10);

  const setConversationState = next => {
    const value = typeof next === 'function' ? next(conversationRef.current) : next;
    conversationRef.current = value;
    setConversation(value);
  };

  const commitConfig = next => {
    const saved = saveGlobalConfig(next);
    const value = saved.ok ? saved.config : next;
    configRef.current = value;
    setGlobalConfig(value);
    return saved;
  };

  useEffect(() => {
    if (session) {
      ensureProject(process.cwd());
    }
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const patchEntry = (id, updater) => {
    setConversationState(previous =>
      previous.map(entry => (entry.id === id ? updater(entry) : entry)),
    );
  };

  const patchTool = (entryId, toolId, patch) => {
    patchEntry(entryId, entry => ({
      ...entry,
      toolCalls: (entry.toolCalls ?? []).map(tool =>
        tool.id === toolId ? { ...tool, ...patch } : tool,
      ),
    }));
  };

  const runAgent = async text => {
    const currentProvider = activeProvider(configRef.current);

    if (!currentProvider?.model) {
      setNotice(t('chat.missingModel'));
      return;
    }

    if (!currentProvider.apiKey && !isLocalEndpoint(currentProvider.baseUrl)) {
      setNotice(t('chat.missingKey'));
      return;
    }

    setNotice(null);
    setScreen('chat');
    setRunning(true);
    setScrollFromBottom(0);
    setInputKey(key => key + 1);

    const controller = new AbortController();
    abortRef.current = controller;

    const cwd = process.cwd();
    const permission = projectPermission(configRef.current, cwd);
    const tools = toolsForSession({
      mode: session?.mode,
      trusted: session?.trusted ?? false,
      permission,
    });
    const system = buildSystemPrompt({
      mode: session?.mode ?? 'chat',
      trusted: session?.trusted ?? false,
      permission,
      directory: cwd,
    });

    const persistAssistant = entry => {
      const toolCalls = (entry.toolCalls ?? []).map(tool =>
        tool.result
          ? { ...tool, result: { ...tool.result, context: undefined } }
          : tool,
      );

      appendHistoryEntry(cwd, {
        id: entry.id,
        role: 'assistant',
        content: entry.content ?? '',
        reasoning: entry.reasoning ?? '',
        reasoningSignature: entry.reasoningSignature ?? null,
        toolCalls,
        usage: entry.usage ?? null,
        status: entry.status ?? 'done',
        startedAt: entry.startedAt ?? null,
        finishedAt: entry.finishedAt ?? Date.now(),
        reasoningFinishedAt: entry.reasoningFinishedAt ?? null,
        error: entry.error ?? null,
        providerId: currentProvider.id,
        model: currentProvider.model,
      });
    };

    const userEntry = {
      id: randomUUID(),
      role: 'user',
      content: text,
      createdAt: Date.now(),
    };

    let working = [...conversationRef.current, userEntry];
    setConversationState(working);
    appendHistoryEntry(cwd, {
      id: userEntry.id,
      role: 'user',
      content: text,
      providerId: currentProvider.id,
      model: currentProvider.model,
    });

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        const assistantId = randomUUID();
        const startedAt = Date.now();
        const placeholder = {
          id: assistantId,
          role: 'assistant',
          content: '',
          reasoning: '',
          reasoningSignature: null,
          toolCalls: [],
          status: 'streaming',
          startedAt,
        };

        working = [...working, placeholder];
        setConversationState(working);

        let reasoningStartedAt = null;
        const result = await streamChat(currentProvider, {
          system,
          history: working.slice(0, -1),
          tools,
          signal: controller.signal,
          onEvent: event => {
            if (event.type === 'reasoning' && reasoningStartedAt === null) {
              reasoningStartedAt = Date.now();
            }

            patchEntry(assistantId, entry => {
              if (event.type === 'text') {
                return {
                  ...entry,
                  content: entry.content + event.text,
                  reasoningFinishedAt:
                    entry.reasoning && !entry.reasoningFinishedAt
                      ? Date.now()
                      : entry.reasoningFinishedAt,
                };
              }

              return {
                ...entry,
                reasoning: entry.reasoning + event.text,
                reasoningStartedAt: reasoningStartedAt ?? entry.reasoningStartedAt,
              };
            });
          },
        });

        let finalEntry = {
          ...placeholder,
          content: result.text,
          reasoning: result.reasoning,
          reasoningSignature: result.reasoningSignature,
          usage: result.usage,
          toolCalls: (result.toolCalls ?? []).map(call => ({
            ...call,
            status: 'pending',
          })),
          status: 'done',
          finishedAt: Date.now(),
          reasoningFinishedAt: result.reasoning ? Date.now() : null,
        };

        working = [...working.slice(0, -1), finalEntry];
        setConversationState(working);

        if (finalEntry.toolCalls.length === 0) {
          persistAssistant(finalEntry);
          break;
        }

        for (const call of finalEntry.toolCalls) {
          if (controller.signal.aborted) {
            const abortError = new Error('Aborted');
            abortError.name = 'AbortError';
            throw abortError;
          }

          patchTool(assistantId, call.id, { status: 'running', startedAt: Date.now() });
          const execution = await executeTool(call.name, call.arguments, {
            cwd,
            permission,
            signal: controller.signal,
          });
          const updated = {
            ...call,
            status: execution.ok ? 'done' : 'error',
            result: execution,
            finishedAt: Date.now(),
          };

          finalEntry = {
            ...finalEntry,
            toolCalls: finalEntry.toolCalls.map(tool =>
              tool.id === call.id ? updated : tool,
            ),
          };
          patchTool(assistantId, call.id, updated);
        }

        working = [...working.slice(0, -1), finalEntry];
        setConversationState(working);

        if (round === MAX_TOOL_ROUNDS - 1) {
          finalEntry = { ...finalEntry, error: t('chat.maxRounds') };
          working = [...working.slice(0, -1), finalEntry];
          setConversationState(working);
        }

        persistAssistant(finalEntry);
      }
    } catch (error) {
      const assistants = conversationRef.current.filter(entry => entry.role === 'assistant');
      const last = assistants[assistants.length - 1];

      if (last) {
        const cancelled = controller.signal.aborted || error.name === 'AbortError';
        const failedEntry = {
          ...last,
          status: 'done',
          finishedAt: Date.now(),
          error: cancelled
            ? t('chat.cancelled')
            : t('chat.error', { message: error.message ?? String(error) }),
        };
        patchEntry(last.id, () => failedEntry);
        persistAssistant(failedEntry);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const refreshModels = async providerId => {
    const target = configRef.current.providers.find(entry => entry.id === providerId);
    if (!target) return;

    const requestId = modelRequestRef.current + 1;
    modelRequestRef.current = requestId;
    setModelsPanel(previous => ({ ...previous, loading: true, error: null, status: null }));

    try {
      const models = await fetchProviderModels(target);
      if (requestId !== modelRequestRef.current) return;

      const latest =
        configRef.current.providers.find(entry => entry.id === target.id) ?? target;
      const merged = mergeModelLists(models, latest.models ?? []);
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { models: merged }),
      );
      setModelsPanel({
        models: merged,
        loading: false,
        error: null,
        status: saved.ok ? { kind: 'saved' } : { kind: 'error' },
      });
    } catch (error) {
      if (requestId !== modelRequestRef.current) return;
      setModelsPanel(previous => ({
        ...previous,
        loading: false,
        error: error.message ?? String(error),
      }));
    }
  };

  const openModelPanel = returnTo => {
    const target = activeProvider(configRef.current);
    if (!target) {
      setNotice(t('chat.missingModel'));
      return;
    }

    setModelsReturn(returnTo);
    setModelsPanel({
      models: target.models ?? [],
      loading: false,
      error: null,
      status: null,
    });
    setScreen('models');

    const models = target.models ?? [];
    const hasRemote = models.some(model => model.source === 'remote');
    const canFetch = Boolean(target.apiKey) || isLocalEndpoint(target.baseUrl);

    if (!hasRemote && canFetch) {
      refreshModels(target.id);
    } else if (!hasRemote && !canFetch && models.length === 0) {
      setModelsPanel(previous => ({
        ...previous,
        error: t('panel.models.noKey'),
      }));
    }
  };

  const selectModel = modelId => {
    const target = activeProvider(configRef.current);
    if (!target) return;

    const models = target.models ?? [];
    const nextModels = models.some(model => model.id === modelId)
      ? models
      : [...models, { id: modelId, name: modelId, source: 'custom' }];

    commitConfig(
      updateProvider(configRef.current, target.id, {
        model: modelId,
        models: nextModels,
      }),
    );
    setNotice(null);
    setScreen(modelsReturn);
    setInputKey(key => key + 1);
  };

  useInput(
    (input, key) => {
      if (screen === 'home' && key.escape) {
        exit();
        return;
      }

      if (screen !== 'chat') return;

      if (key.pageUp) {
        setScrollFromBottom(value => Math.min(9999, value + Math.max(1, chatViewport - 1)));
        return;
      }

      if (key.pageDown) {
        setScrollFromBottom(value => Math.max(0, value - Math.max(1, chatViewport - 1)));
        return;
      }

      if (key.escape) {
        if (running) {
          abortRef.current?.abort();
        } else {
          setScreen('home');
        }
      }
    },
    { isActive: screen === 'home' || screen === 'chat' },
  );

  const completeOnboarding = decision => {
    let nextConfig = setProjectMode(configRef.current, process.cwd(), decision.mode);
    if (decision.mode === 'agent' && decision.permission) {
      nextConfig = setProjectPermission(nextConfig, process.cwd(), decision.permission);
    }
    nextConfig = setLanguage(nextConfig, locale);
    const saved = commitConfig(nextConfig);
    const project = ensureProject(process.cwd());
    const returnTo = onboardingReturn;

    setSession(decision);
    setScreen(returnTo);
    setOnboardingReturn('home');
    setInputKey(key => key + 1);

    if (returnTo !== 'home') {
      setNotice(null);
      return;
    }

    if (!saved.ok) {
      setNotice(translate(locale, 'onboarding.saveFailed'));
    } else if (!project.ok) {
      setNotice(translate(locale, 'onboarding.projectFailed'));
    } else {
      setNotice(
        decision.mode === 'agent'
          ? translate(locale, 'onboarding.ready.agentPermission', {
              permission: translate(locale, `permission.${decision.permission}`),
            })
          : translate(locale, 'onboarding.ready.chat'),
      );
    }
  };

  const closePanel = () => {
    setScreen(panelReturn === 'chat' ? 'chat' : 'home');
    setPanelReturn('home');
    setInputKey(key => key + 1);
  };

  const switchLanguage = requested => {
    const next = requested ? normalizeLocale(requested) : alternateLocale(locale);

    if (!next) {
      return { ok: false, message: t('notices.unknownLocale', { value: requested }) };
    }

    const saved = commitConfig(setLanguage(configRef.current, next));
    setLocale(next);

    return {
      ok: saved.ok,
      message: saved.ok
        ? translate(next, 'notices.languageChanged', { language: LOCALES[next].name })
        : translate(next, 'notices.languageSaveFailed'),
    };
  };

  const handleSettingChange = (id, value) => {
    if (id === 'outputFormat') {
      const saved = commitConfig(setOutputFormat(configRef.current, value));
      return { ok: saved.ok };
    }

    if (id === 'language') {
      const result = switchLanguage(value);
      return { ok: result.ok };
    }

    if (id === 'provider') {
      const saved = commitConfig(setActiveProvider(configRef.current, value));
      return { ok: saved.ok };
    }

    if (id === 'providerName') {
      const target = activeProvider(configRef.current);
      if (!target || !value) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { name: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'thinking') {
      const target = activeProvider(configRef.current);
      if (!target) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { thinking: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'providerFormat') {
      const target = activeProvider(configRef.current);
      if (!target) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { format: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'baseUrl') {
      const target = activeProvider(configRef.current);
      if (!target || !value) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { baseUrl: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'apiKey') {
      const target = activeProvider(configRef.current);
      if (!target || !value) return { ok: true };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { apiKey: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'clearApiKey') {
      const target = activeProvider(configRef.current);
      if (!target) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { apiKey: '' }),
      );
      return { ok: saved.ok };
    }

    if (id === 'addProvider') {
      const saved = commitConfig(addProvider(configRef.current));
      return { ok: saved.ok };
    }

    if (id === 'model') {
      setSettingsFocus('model');
      openModelPanel('config');
      return { ok: true, deferred: true };
    }

    if (id === 'permission') {
      const saved = commitConfig(
        setProjectPermission(configRef.current, process.cwd(), value),
      );
      return { ok: saved.ok };
    }

    if (id === 'mode') {
      setSettingsFocus('mode');
      setOnboardingReturn('config');
      setScreen('onboarding');
      return { ok: true, deferred: true };
    }

    return { ok: false };
  };

  const handleSubmit = value => {
    const trimmed = value.trim();
    if (!trimmed) return;

    if (!trimmed.startsWith('/')) {
      runAgent(trimmed);
      return;
    }

    const [rawCommand, ...args] = trimmed.split(/\s+/);
    const command = rawCommand.toLowerCase();
    setInputKey(key => key + 1);

    if (command === '/mode') {
      setNotice(null);
      setOnboardingReturn(screen === 'chat' ? 'chat' : 'home');
      setScreen('onboarding');
      return;
    }

    if (command === '/lang') {
      const result = switchLanguage(args[0]);
      setNotice(result.message);
      return;
    }

    if (command === '/help') {
      setNotice(null);
      setPanelReturn(screen === 'chat' ? 'chat' : 'home');
      setScreen('help');
      return;
    }

    if (command === '/config') {
      setNotice(null);
      setSettingsFocus(null);
      setPanelReturn(screen === 'chat' ? 'chat' : 'home');
      setScreen('config');
      return;
    }

    if (command === '/model') {
      setNotice(null);
      openModelPanel(screen === 'chat' ? 'chat' : 'home');
      return;
    }

    if (command === '/chat') {
      if (conversationRef.current.length === 0) {
        setNotice(t('notices.noHistory'));
        return;
      }

      setNotice(null);
      setScrollFromBottom(0);
      setScreen('chat');
      return;
    }

    if (command === '/clear') {
      clearHistory(process.cwd());
      setConversationState([]);
      setNotice(t('notices.cleared'));
      setScreen('home');
      return;
    }

    setNotice(t('notices.unknownCommand', { command: rawCommand }));
  };

  if (screen === 'onboarding') {
    return h(Onboarding, {
      columns,
      rows,
      t,
      directory: prettyCwd(),
      onComplete: completeOnboarding,
      onCancel: () => {
        if (session) {
          setScreen(onboardingReturn);
          setOnboardingReturn('home');
        } else {
          exit();
        }
      },
    });
  }

  if (screen === 'help') {
    return h(StaticPanel, {
      key: 'help',
      columns,
      rows,
      title: t('panel.help.title'),
      subtitle: t('panel.help.subtitle'),
      sections: buildHelpSections(t),
      footer: t('panel.scrollHint'),
      labelWidth: 18,
      onClose: closePanel,
    });
  }

  if (screen === 'config') {
    return h(SettingsPanel, {
      key: 'config',
      columns,
      rows,
      title: t('panel.config.title'),
      footer: t('panel.config.hints'),
      initialSelectedId: settingsFocus,
      labelWidth: 18,
      groups: buildSettingsGroups({
        t,
        locale,
        mode: session?.mode,
        provider,
        providers: globalConfig.providers,
        outputFormat: globalConfig.outputFormat,
        permission: projectPermission(globalConfig, process.cwd()),
      }),
      infoSections: buildSettingsInfoSections({ t }),
      savedText: t('panel.config.status.saved'),
      saveFailedText: t('panel.config.status.saveFailed'),
      onChange: handleSettingChange,
      onClose: closePanel,
    });
  }

  if (screen === 'models') {
    return h(ModelPanel, {
      key: 'models',
      columns,
      rows,
      title: t('panel.models.title'),
      subtitle: t('panel.models.subtitle', { provider: provider?.name ?? '' }),
      models: modelsPanel.models,
      currentModel: provider?.model ?? '',
      loading: modelsPanel.loading,
      error: modelsPanel.error,
      status: modelsPanel.status,
      savedText: t('panel.config.status.saved'),
      t,
      onSelect: selectModel,
      onRefresh: () => provider && refreshModels(provider.id),
      onClose: () => {
        setScreen(modelsReturn);
        setInputKey(key => key + 1);
      },
    });
  }

  if (screen === 'chat') {
    const transcript = buildTranscriptLines(conversation, {
      width: Math.max(20, columns - 4),
      mode: globalConfig.outputFormat,
      t,
      now: Date.now(),
    });
    const maxScroll = Math.max(0, transcript.length - chatViewport);
    const offset = Math.max(0, maxScroll - Math.min(scrollFromBottom, maxScroll));
    const sessionLabel = provider
      ? t('chat.session', {
          provider: provider.name,
          model: provider.model || t('status.noModel'),
        })
      : '';
    const modeLabel = t(`panel.config.values.${globalConfig.outputFormat}`);
    const thinkingLabel = t(`panel.config.values.${provider?.thinking ?? 'off'}`);

    return h(
      Box,
      { height: rows, paddingX: 2, paddingY: 1, flexDirection: 'column' },
      h(
        Box,
        { justifyContent: 'space-between' },
        h(
          Box,
          { flexGrow: 1, minWidth: 0 },
          h(
            Text,
            { wrap: 'truncate' },
            h(Text, { color: colors.accent, bold: true }, '✻ '),
            h(Text, { bold: true }, APP_NAME),
            h(Text, { color: colors.faint }, `  ${sessionLabel}`),
          ),
        ),
        h(
          Box,
          { flexShrink: 0, marginLeft: 1 },
          h(Text, { color: colors.faint }, `${modeLabel} · ${thinkingLabel}`),
        ),
      ),
      h(
        Box,
        { marginTop: 1, flexDirection: 'column' },
        h(Transcript, { lines: transcript, offset, height: chatViewport }),
      ),
      h(PromptInput, {
        inputKey,
        placeholder: running ? t('chat.runningPlaceholder') : t('chat.placeholder'),
        isDisabled: running,
        onSubmit: handleSubmit,
        onChange: () => {
          if (notice) setNotice(null);
        },
      }),
      h(
        Box,
        { marginTop: 1, justifyContent: 'space-between' },
        h(
          Box,
          { width: 0, flexGrow: 1, minWidth: 0 },
          h(
            Text,
            { color: notice ? colors.notice : colors.faint, wrap: 'truncate' },
            notice ?? t('chat.footer'),
          ),
        ),
        transcript.length > chatViewport
          ? h(
              Text,
              { color: colors.faint, marginLeft: 1 },
              `${offset + 1}-${Math.min(offset + chatViewport, transcript.length)} / ${transcript.length}`,
            )
          : null,
      ),
    );
  }

  const isAgentMode = session?.mode === 'agent';
  const permission = projectPermission(globalConfig, process.cwd());
  const ready = Boolean(
    provider?.model && (provider.apiKey || isLocalEndpoint(provider.baseUrl)),
  );
  const modelStatus = !provider?.model
    ? t('status.noModel')
    : ready
      ? t('status.ready')
      : t('status.missingKey');

  return h(
    Box,
    { flexDirection: 'column', height: rows, paddingX: 2, paddingY: 1 },
    h(Header, { columns, t }),
    h(
      Box,
      { flexDirection: 'column', marginTop: 1 },
      h(
        Text,
        null,
        h(Text, { color: colors.accent }, '✻ '),
        h(Text, { bold: true }, t('welcome', { username: USERNAME })),
      ),
      h(
        Box,
        null,
        h(
          Box,
          { width: 7, flexShrink: 0 },
          h(Text, { color: colors.faint }, t('meta.mode')),
        ),
        h(
          Text,
          { color: colors.muted, wrap: 'truncate' },
          isAgentMode ? t('mode.agent') : t('mode.chat'),
          h(
            Text,
            { color: colors.faint },
            `  ·  ${isAgentMode ? t(`permission.${permission}`) : t('mode.searchOnly')}`,
          ),
        ),
      ),
      h(
        Box,
        null,
        h(
          Box,
          { width: 7, flexShrink: 0 },
          h(Text, { color: colors.faint }, t('meta.cwd')),
        ),
        h(Text, { color: colors.muted, wrap: 'truncate' }, prettyCwd()),
      ),
      h(
        Box,
        null,
        h(
          Box,
          { width: 7, flexShrink: 0 },
          h(Text, { color: colors.faint }, t('meta.model')),
        ),
        h(
          Text,
          { color: colors.muted, wrap: 'truncate' },
          provider
            ? `${provider.name}${provider.model ? ` · ${provider.model}` : ''}`
            : t('status.noModel'),
          h(Text, { color: colors.faint }, `  ·  ${modelStatus}`),
        ),
      ),
    ),
    h(Box, { flexGrow: 1 }),
    h(PromptInput, {
      inputKey,
      placeholder: t('placeholder'),
      onSubmit: handleSubmit,
      onChange: () => {
        if (notice) setNotice(null);
      },
    }),
    notice
      ? h(
          Box,
          { paddingLeft: 1 },
          h(Text, { color: colors.notice }, '⏺ '),
          h(Text, { color: colors.muted }, notice),
        )
      : null,
    h(Footer, { columns, t }),
  );
}
