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
import type { Locale, TranslateFn } from './i18n/index.js';
import Onboarding from './onboarding/Onboarding.js';
import type { OnboardingDecision } from './onboarding/Onboarding.js';
import ModelPanel from './panels/ModelPanel.js';
import type { ModelPanelStatus } from './panels/ModelPanel.js';
import SessionPanel from './panels/SessionPanel.js';
import SettingsPanel from './panels/SettingsPanel.js';
import type { SettingsChangeResult } from './panels/SettingsPanel.js';
import StaticPanel from './panels/StaticPanel.js';
import { buildHelpSections } from './panels/content.js';
import { buildSettingsGroups, buildSettingsInfoSections } from './panels/settings.js';
import { resolveSlashInput } from './commands.js';
import { streamChat } from './ai/client.js';
import type { ApprovalDecision, ApprovalHandler, ApprovalRequest } from './ai/approval.js';
import ApprovalPrompt from './components/ApprovalPrompt.js';
import { fetchProviderModels, mergeModelLists } from './ai/models.js';
import { isLocalEndpoint } from './ai/providers.js';
import { isWebSearchReady } from './ai/search.js';
import { buildSystemPrompt } from './ai/systemPrompt.js';
import { executeTool, toolsForSession } from './ai/tools.js';
import { buildTranscriptLines } from './output/format.js';
import {
  PROVIDER_FORMATS,
  THINKING_LEVELS,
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
  setWebSearchApiKey,
  setWebSearchBaseUrl,
  setWebSearchMaxResults,
  setWebSearchProvider,
  updateProvider,
  webSearchProviderMeta,
} from './settings/globalConfig.js';
import {
  appendSessionEntry,
  clearSession,
  createSession,
  deleteSession,
  ensureProject,
  hasSession,
  listSessions,
  readSession,
  setCurrentSession,
} from './settings/projectConfig.js';
import type {
  GlobalConfig,
  SaveGlobalConfigResult,
  SessionEntry,
  SessionSummary,
} from './settings/types.js';
import type {
  ConversationEntry,
  ModelEntry,
  ProjectMode,
  ProviderFormat,
  ThinkingLevel,
  TokenUsage,
  ToolCallRecord,
  ToolResult,
} from './types.js';
import { asRecord } from './types.js';
import { colors } from './theme.js';

const h = React.createElement;

type Screen = 'onboarding' | 'home' | 'chat' | 'help' | 'config' | 'models' | 'sessions';

interface AppProps {
  resumeSessionId?: string | null;
}

interface SessionDecision {
  mode: ProjectMode;
  trusted: boolean;
}

/** One in-flight approval request, plus the resolver the tool is awaiting. */
interface PendingApproval {
  request: ApprovalRequest;
  resolve: (decision: ApprovalDecision) => void;
}

interface InitialState {
  config: GlobalConfig;
  mode: ProjectMode | null;
  sessionId: string | null;
  resumed: boolean;
  resumeMissing: boolean;
  conversation: AppEntry[];
  screen: Screen;
  locale: Locale;
}

/** A tool call plus the finish stamp the transcript/persistence layer keeps. */
interface AppToolCall extends ToolCallRecord {
  finishedAt?: number;
}

/**
 * Conversation entry as this screen keeps it. Streamed timestamps live here
 * instead of `src/types.ts` because only the TUI needs them.
 */
interface AppEntry extends ConversationEntry {
  id: string;
  role: ConversationEntry['role'];
  content: string;
  toolCalls?: AppToolCall[];
  startedAt?: number;
  finishedAt?: number;
  reasoningStartedAt?: number | null;
  reasoningFinishedAt?: number;
}

interface ExitArm {
  key: string | null;
  message: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

interface ModelsPanelState {
  models: ModelEntry[];
  loading: boolean;
  error: string | null;
  status: ModelPanelStatus | null;
}

interface SwitchLanguageResult {
  ok: boolean;
  message: string;
}

type ConversationUpdater = AppEntry[] | ((previous: AppEntry[]) => AppEntry[]);

function parseTime(value: unknown, fallback = Date.now()): number {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function errorMessage(error: unknown): string {
  const message = asRecord(error)?.message;
  return typeof message === 'string' ? message : String(error);
}

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === 'string' && THINKING_LEVELS.some(level => level === value);
}

function isProviderFormat(value: unknown): value is ProviderFormat {
  return value === PROVIDER_FORMATS.OPENAI || value === PROVIDER_FORMATS.ANTHROPIC;
}

function toToolResult(value: unknown): ToolResult | null {
  const record = asRecord(value);
  if (!record) return null;

  const result: ToolResult = {};
  if (typeof record.ok === 'boolean') result.ok = record.ok;
  if (typeof record.output === 'string') result.output = record.output;
  if (typeof record.context === 'string') result.context = record.context;

  const meta = asRecord(record.meta);
  if (meta) result.meta = meta;

  return result;
}

function toTokenUsage(value: unknown): TokenUsage | null {
  const record = asRecord(value);
  if (!record) return null;

  const usage: TokenUsage = {};
  for (const [key, entry] of Object.entries(record)) {
    usage[key] = entry;
  }

  return usage;
}

function hydrateHistory(records: readonly SessionEntry[]): AppEntry[] {
  return records.flatMap((record): AppEntry[] => {
    if (record.role !== 'user' && record.role !== 'assistant') return [];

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

    const rawToolCalls = Array.isArray(record.toolCalls) ? record.toolCalls : [];
    const toolCalls = rawToolCalls.flatMap((raw): AppToolCall[] => {
      const tool = asRecord(raw);
      if (!tool || typeof tool.name !== 'string') return [];

      return [
        {
          id: typeof tool.id === 'string' ? tool.id : randomUUID(),
          name: tool.name,
          arguments: asRecord(tool.arguments) ?? {},
          rawArguments: typeof tool.rawArguments === 'string' ? tool.rawArguments : '',
          status: tool.status === 'done' || tool.status === 'error' ? tool.status : 'error',
          result: toToolResult(tool.result),
          error: typeof tool.error === 'string' ? tool.error : undefined,
          startedAt: typeof tool.startedAt === 'number' ? tool.startedAt : createdAt,
          finishedAt: typeof tool.finishedAt === 'number' ? tool.finishedAt : createdAt,
        },
      ];
    });

    const content = typeof record.content === 'string' ? record.content : '';
    const reasoning = typeof record.reasoning === 'string' ? record.reasoning : '';
    const error = typeof record.error === 'string' ? record.error : undefined;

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
        usage: toTokenUsage(record.usage),
        status: 'done',
        startedAt: typeof record.startedAt === 'number' ? record.startedAt : createdAt,
        finishedAt: typeof record.finishedAt === 'number' ? record.finishedAt : createdAt,
        reasoningFinishedAt:
          typeof record.reasoningFinishedAt === 'number'
            ? record.reasoningFinishedAt
            : undefined,
        error,
      },
    ];
  });
}

export default function App({ resumeSessionId = null }: AppProps) {
  const { columns, rows } = useWindowSize();
  const { exit } = useApp();

  const [initial] = useState<InitialState>(() => {
    const config = loadGlobalConfig();
    const mode = projectMode(config, process.cwd());
    const cwd = process.cwd();
    // A normal start always begins a fresh session; only an explicit
    // `--resume <id>` brings back an earlier conversation.
    const sessionId = hasSession(cwd, resumeSessionId) ? resumeSessionId : null;
    const restored = sessionId
      ? hydrateHistory(readSession(cwd, sessionId, { limit: 100 }).entries)
      : [];

    return {
      config,
      mode,
      sessionId,
      resumed: Boolean(sessionId),
      resumeMissing: Boolean(resumeSessionId) && !sessionId,
      conversation: restored,
      screen: mode ? (sessionId ? 'chat' : 'home') : 'onboarding',
      locale: resolveLocale({ saved: config.language }),
    };
  });

  const [globalConfig, setGlobalConfig] = useState<GlobalConfig>(initial.config);
  const configRef = useRef<GlobalConfig>(initial.config);
  const [screen, setScreen] = useState<Screen>(initial.screen);
  const [session, setSession] = useState<SessionDecision | null>(
    initial.mode ? { mode: initial.mode, trusted: initial.mode === 'agent' } : null,
  );
  const [onboardingReturn, setOnboardingReturn] = useState<Screen>('home');
  const [panelReturn, setPanelReturn] = useState<Screen>('home');
  const [settingsFocus, setSettingsFocus] = useState<string | null>(null);
  const [locale, setLocale] = useState<Locale>(initial.locale);
  const [notice, setNotice] = useState<string | null>(null);
  const [exitPrompt, setExitPrompt] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const [conversation, setConversation] = useState<AppEntry[]>(initial.conversation);
  const conversationRef = useRef<AppEntry[]>(initial.conversation);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initial.sessionId);
  const sessionRef = useRef<string | null>(initial.sessionId);
  const [sessionList, setSessionList] = useState<SessionSummary[]>([]);
  const [sessionsReturn, setSessionsReturn] = useState<Screen>('home');
  const [running, setRunning] = useState(false);
  const [scrollFromBottom, setScrollFromBottom] = useState(0);
  const [suggestRows, setSuggestRows] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  // At most one tool asks for approval at a time (tool calls run in order).
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const approvalRef = useRef<PendingApproval | null>(null);
  // Exit is armed by the first ctrl+c / ctrl+d press and confirmed by a second
  // press of the same key, so a stray keypress never drops the session summary.
  const exitArmRef = useRef<ExitArm>({ key: null, message: null, timer: null });

  const [modelsPanel, setModelsPanel] = useState<ModelsPanelState>({
    models: [],
    loading: false,
    error: null,
    status: null,
  });
  const [modelsReturn, setModelsReturn] = useState<Screen>('home');
  const modelRequestRef = useRef(0);

  const t: TranslateFn = (key, values) => translate(locale, key, values);
  const provider = activeProvider(globalConfig);
  // The completion list and the approval dialog sit under the prompt, so the
  // transcript gives up the same number of rows while either is open.
  const chatViewport = Math.max(3, rows - 10 - suggestRows - (approval ? 10 : 0));

  const setConversationState = (next: ConversationUpdater): void => {
    const value = typeof next === 'function' ? next(conversationRef.current) : next;
    conversationRef.current = value;
    setConversation(value);
  };

  const commitConfig = (next: GlobalConfig): SaveGlobalConfigResult => {
    const saved = saveGlobalConfig(next);
    const value = saved.ok ? saved.config : next;
    configRef.current = value;
    setGlobalConfig(value);
    return saved;
  };

  const setActiveSession = (id: string | null): void => {
    sessionRef.current = id ?? null;
    setActiveSessionId(id ?? null);
  };

  // Sessions are created lazily so merely opening a project never leaves an
  // empty conversation behind.
  const ensureActiveSession = (): string | null => {
    if (sessionRef.current) return sessionRef.current;

    const created = createSession(process.cwd());
    if (!created.ok) return null;

    setActiveSession(created.id);
    return created.id;
  };

  const refreshSessions = (): SessionSummary[] => {
    const { sessions } = listSessions(process.cwd());
    setSessionList(sessions);
    return sessions;
  };

  const sessionTitleOf = (records: readonly ConversationEntry[]): string => {
    const firstUser = records.find(
      entry => entry.role === 'user' && typeof entry.content === 'string' && entry.content.trim(),
    );
    const title = (firstUser?.content ?? '')
      .split('\n')
      .map(line => line.trim())
      .find(Boolean);

    return title || t('panel.sessions.untitled');
  };

  // Tell the user which session they are leaving behind so it can be resumed
  // later with `ragtag --resume <id>` or from the /sessions panel.
  const exitMessage = (): string | null => {
    const id = sessionRef.current;
    if (!id) return null;

    const untitled = t('panel.sessions.untitled');
    const stored = listSessions(process.cwd()).sessions.find(entry => entry.id === id);
    const fromConversation = sessionTitleOf(conversationRef.current);
    const title = fromConversation !== untitled ? fromConversation : stored?.title || untitled;

    return [t('exit.session', { title, id }), t('exit.resume', { id })].join('\n');
  };

  const disarmExit = (): void => {
    const timer = exitArmRef.current.timer;
    if (timer) clearTimeout(timer);
    exitArmRef.current = { key: null, message: null, timer: null };
  };

  const quit = (): void => {
    disarmExit();
    exit({ message: exitMessage() });
  };

  // Both ctrl+c and ctrl+d exit, but only after the same key is pressed twice.
  // The first press explains what will happen and disarms after a short pause.
  const requestExit = (keyName: string): void => {
    if (exitArmRef.current.key === keyName) {
      quit();
      return;
    }

    disarmExit();
    const message = t('exit.confirm', { key: keyName });
    setExitPrompt(message);
    exitArmRef.current = {
      key: keyName,
      message,
      timer: setTimeout(() => {
        exitArmRef.current = { key: null, message: null, timer: null };
        setExitPrompt(null);
      }, 3000),
    };
  };

  const startNewSession = (): void => {
    const created = createSession(process.cwd());
    if (!created.ok) {
      setNotice(t('notices.sessionCreateFailed'));
      return;
    }

    setActiveSession(created.id);
    setConversationState([]);
    setScrollFromBottom(0);
    setNotice(t('notices.newSession'));
    setScreen('chat');
    setInputKey(key => key + 1);
  };

  const openSession = (id: string): void => {
    const cwd = process.cwd();
    const { ok, entries } = readSession(cwd, id, { limit: 100 });
    if (!ok) {
      setNotice(t('notices.sessionOpenFailed'));
      return;
    }

    const restored = hydrateHistory(entries);
    setCurrentSession(cwd, id);
    setActiveSession(id);
    setConversationState(restored);
    setScrollFromBottom(0);
    setScreen('chat');
    setInputKey(key => key + 1);
    setNotice(t('notices.sessionOpened', { title: sessionTitleOf(restored) }));
  };

  const removeSession = (id: string): void => {
    const cwd = process.cwd();
    const result = deleteSession(cwd, id);
    if (!result.ok) {
      setNotice(t('notices.sessionDeleteFailed'));
      return;
    }

    if (sessionRef.current === id) {
      setActiveSession(null);
      setConversationState([]);
      // The chat view has nothing left to show, so return home on close.
      setSessionsReturn('home');
    }

    refreshSessions();
    setNotice(t('notices.sessionDeleted'));
  };

  const openSessionsPanel = (returnTo: Screen): void => {
    refreshSessions();
    setSessionsReturn(returnTo);
    setNotice(null);
    setScreen('sessions');
  };

  useEffect(() => {
    if (session) {
      ensureProject(process.cwd());
    }
  }, []);

  useEffect(() => {
    if (initial.resumed && initial.sessionId) {
      setCurrentSession(process.cwd(), initial.sessionId);
    } else if (initial.resumeMissing) {
      setNotice(t('notices.sessionResumeMissing', { id: resumeSessionId }));
    }
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(
    () => () => {
      const timer = exitArmRef.current.timer;
      if (timer) clearTimeout(timer);
    },
    [],
  );

  const patchEntry = (id: string, updater: (entry: AppEntry) => AppEntry): void => {
    setConversationState(previous =>
      previous.map(entry => (entry.id === id ? updater(entry) : entry)),
    );
  };

  const patchTool = (entryId: string, toolId: string, patch: Partial<AppToolCall>): void => {
    patchEntry(entryId, entry => ({
      ...entry,
      toolCalls: (entry.toolCalls ?? []).map(tool =>
        tool.id === toolId ? { ...tool, ...patch } : tool,
      ),
    }));
  };

  const requestApproval: ApprovalHandler = request =>
    new Promise<ApprovalDecision>(resolve => {
      const pending: PendingApproval = { request, resolve };
      approvalRef.current = pending;
      setApproval(pending);
    });

  // Resolve at most once; aborting the generation or denying the dialog both
  // end here so the tool never waits on a dead prompt.
  const settleApproval = (decision: ApprovalDecision): void => {
    const pending = approvalRef.current;
    if (!pending) return;

    approvalRef.current = null;
    setApproval(null);
    pending.resolve(decision);
  };

  const runAgent = async (text: string): Promise<void> => {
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
    const sessionId = ensureActiveSession();
    if (!sessionId) {
      setRunning(false);
      abortRef.current = null;
      setNotice(t('notices.sessionCreateFailed'));
      return;
    }

    const persist = (record: SessionEntry) => appendSessionEntry(cwd, sessionId, record);

    const permission = projectPermission(configRef.current, cwd);
    const search = configRef.current.webSearch;
    const searchEnabled = isWebSearchReady(search);
    const tools = toolsForSession({
      mode: session?.mode ?? 'chat',
      trusted: session?.trusted ?? false,
      permission,
      searchEnabled,
    });
    const system = buildSystemPrompt({
      mode: session?.mode ?? 'chat',
      trusted: session?.trusted ?? false,
      permission,
      directory: cwd,
      searchEnabled,
    });

    const persistAssistant = (entry: AppEntry): void => {
      const toolCalls = (entry.toolCalls ?? []).map(tool =>
        tool.result
          ? { ...tool, result: { ...tool.result, context: undefined } }
          : tool,
      );

      appendSessionEntry(cwd, sessionId, {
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

    const userEntry: AppEntry = {
      id: randomUUID(),
      role: 'user',
      content: text,
      createdAt: Date.now(),
    };

    let working: AppEntry[] = [...conversationRef.current, userEntry];
    setConversationState(working);
    persist({
      id: userEntry.id,
      role: 'user',
      content: text,
      providerId: currentProvider.id,
      model: currentProvider.model,
    });

    try {
      // Tool rounds are unbounded on purpose: the agent keeps working until the
      // model stops calling tools or the user cancels with ctrl+c.
      for (;;) {
        const assistantId = randomUUID();
        const startedAt = Date.now();
        const placeholder: AppEntry = {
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

        let reasoningStartedAt: number | null = null;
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
                reasoning: (entry.reasoning ?? '') + event.text,
                reasoningStartedAt: reasoningStartedAt ?? entry.reasoningStartedAt,
              };
            });
          },
        });

        let finalEntry: AppEntry = {
          ...placeholder,
          content: result.text,
          reasoning: result.reasoning,
          reasoningSignature: result.reasoningSignature,
          usage: result.usage,
          toolCalls: (result.toolCalls ?? []).map((call): AppToolCall => ({
            ...call,
            status: 'pending',
          })),
          status: 'done',
          finishedAt: Date.now(),
          reasoningFinishedAt: result.reasoning ? Date.now() : undefined,
        };

        working = [...working.slice(0, -1), finalEntry];
        setConversationState(working);

        if ((finalEntry.toolCalls ?? []).length === 0) {
          persistAssistant(finalEntry);
          break;
        }

        for (const call of finalEntry.toolCalls ?? []) {
          if (controller.signal.aborted) {
            const abortError = new Error('Aborted');
            abortError.name = 'AbortError';
            throw abortError;
          }

          patchTool(assistantId, call.id, { status: 'running', startedAt: Date.now() });
          const execution = await executeTool(call.name, call.arguments, {
            cwd,
            permission,
            search: configRef.current.webSearch,
            signal: controller.signal,
            approve: requestApproval,
          });
          const updated: AppToolCall = {
            ...call,
            status: execution.ok ? 'done' : 'error',
            result: execution,
            finishedAt: Date.now(),
          };

          finalEntry = {
            ...finalEntry,
            toolCalls: (finalEntry.toolCalls ?? []).map(tool =>
              tool.id === call.id ? updated : tool,
            ),
          };
          patchTool(assistantId, call.id, updated);
        }

        working = [...working.slice(0, -1), finalEntry];
        setConversationState(working);

        persistAssistant(finalEntry);
      }
    } catch (error) {
      const assistants = conversationRef.current.filter(entry => entry.role === 'assistant');
      const last = assistants[assistants.length - 1];

      if (last) {
        const cancelled =
          controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
        const failedEntry: AppEntry = {
          ...last,
          status: 'done',
          finishedAt: Date.now(),
          error: cancelled ? t('chat.cancelled') : t('chat.error', { message: errorMessage(error) }),
        };
        patchEntry(last.id, () => failedEntry);
        persistAssistant(failedEntry);
      }
    } finally {
      settleApproval('deny');
      setRunning(false);
      abortRef.current = null;
    }
  };

  const refreshModels = async (providerId: string): Promise<void> => {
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
        error: errorMessage(error),
      }));
    }
  };

  const openModelPanel = (returnTo: Screen): void => {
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

  const selectModel = (modelId: string): void => {
    const target = activeProvider(configRef.current);
    if (!target) return;

    const models = target.models ?? [];
    const nextModels: ModelEntry[] = models.some(model => model.id === modelId)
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

  // esc is reserved for closing panels and dialogs; the home and chat screens
  // only scroll in response to the paging keys.
  useInput(
    (input, key) => {
      if (screen !== 'chat') return;

      if (key.pageUp) {
        setScrollFromBottom(value => Math.min(9999, value + Math.max(1, chatViewport - 1)));
        return;
      }

      if (key.pageDown) {
        setScrollFromBottom(value => Math.max(0, value - Math.max(1, chatViewport - 1)));
      }
    },
    { isActive: screen === 'chat' },
  );

  // Ink's own ctrl+c handler is disabled in index.js, so both exit keys are
  // handled here: ctrl+c also cancels an in-flight generation.
  useInput(
    (input, key) => {
      if (!key.ctrl || (input !== 'c' && input !== 'd')) return;

      if (input === 'c' && running) {
        abortRef.current?.abort();
        settleApproval('deny');
      }

      requestExit(input);
    },
    { isActive: true },
  );

  const completeOnboarding = (decision: OnboardingDecision): void => {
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

  const closePanel = (): void => {
    setScreen(panelReturn === 'chat' ? 'chat' : 'home');
    setPanelReturn('home');
    setInputKey(key => key + 1);
  };

  const switchLanguage = (requested?: string | number): SwitchLanguageResult => {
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

  const handleSettingChange = (
    id: string,
    value?: string | number,
  ): SettingsChangeResult => {
    if (id === 'outputFormat') {
      const saved = commitConfig(setOutputFormat(configRef.current, value));
      return { ok: saved.ok };
    }

    if (id === 'language') {
      const result = switchLanguage(value);
      return { ok: result.ok };
    }

    if (id === 'provider') {
      const providerId = typeof value === 'string' ? value : '';
      const saved = commitConfig(setActiveProvider(configRef.current, providerId));
      return { ok: saved.ok };
    }

    if (id === 'providerName') {
      const target = activeProvider(configRef.current);
      if (!target || typeof value !== 'string' || !value) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { name: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'thinking') {
      const target = activeProvider(configRef.current);
      if (!target || !isThinkingLevel(value)) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { thinking: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'providerFormat') {
      const target = activeProvider(configRef.current);
      if (!target || !isProviderFormat(value)) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { format: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'baseUrl') {
      const target = activeProvider(configRef.current);
      if (!target || typeof value !== 'string' || !value) return { ok: false };
      const saved = commitConfig(
        updateProvider(configRef.current, target.id, { baseUrl: value }),
      );
      return { ok: saved.ok };
    }

    if (id === 'apiKey') {
      const target = activeProvider(configRef.current);
      if (!target || typeof value !== 'string' || !value) return { ok: true };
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

    if (id === 'webSearchProvider') {
      const saved = commitConfig(setWebSearchProvider(configRef.current, value));
      return { ok: saved.ok };
    }

    if (id === 'webSearchApiKey') {
      const meta = webSearchProviderMeta(configRef.current.webSearch.provider);
      if (!meta || meta.keyless || !value) return { ok: true };
      const saved = commitConfig(
        setWebSearchApiKey(configRef.current, meta.id, value),
      );
      return { ok: saved.ok };
    }

    if (id === 'clearWebSearchKey') {
      const meta = webSearchProviderMeta(configRef.current.webSearch.provider);
      if (!meta) return { ok: false };
      const saved = commitConfig(setWebSearchApiKey(configRef.current, meta.id, ''));
      return { ok: saved.ok };
    }

    if (id === 'webSearchBaseUrl') {
      const meta = webSearchProviderMeta(configRef.current.webSearch.provider);
      if (!meta) return { ok: false };
      const saved = commitConfig(
        setWebSearchBaseUrl(configRef.current, meta.id, value ?? ''),
      );
      return { ok: saved.ok };
    }

    if (id === 'webSearchMaxResults') {
      const saved = commitConfig(
        setWebSearchMaxResults(configRef.current, Number(value)),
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

  const handleSubmit = (value: string): void => {
    const trimmed = value.trim();
    if (!trimmed) return;

    if (!trimmed.startsWith('/')) {
      runAgent(trimmed);
      return;
    }

    const [rawCommand, ...args] = resolveSlashInput(trimmed).split(/\s+/);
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

    if (command === '/new') {
      startNewSession();
      return;
    }

    if (command === '/sessions') {
      openSessionsPanel(screen === 'chat' ? 'chat' : 'home');
      return;
    }

    if (command === '/clear') {
      const current = sessionRef.current;
      if (current) {
        clearSession(process.cwd(), current);
      }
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
      notice: exitPrompt,
      onComplete: completeOnboarding,
      onCancel: () => {
        // esc still walks back through the onboarding steps and closes it when
        // there is a screen to return to; exiting itself needs ctrl+c/ctrl+d.
        if (session) {
          setScreen(onboardingReturn);
          setOnboardingReturn('home');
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
      notice: exitPrompt,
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
      notice: exitPrompt,
      groups: buildSettingsGroups({
        t,
        locale,
        mode: session?.mode,
        provider,
        providers: globalConfig.providers,
        outputFormat: globalConfig.outputFormat,
        permission: projectPermission(globalConfig, process.cwd()),
        webSearch: globalConfig.webSearch,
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
      notice: exitPrompt,
      onSelect: selectModel,
      onRefresh: () => provider && refreshModels(provider.id),
      onClose: () => {
        setScreen(modelsReturn);
        setInputKey(key => key + 1);
      },
    });
  }

  if (screen === 'sessions') {
    return h(SessionPanel, {
      key: 'sessions',
      columns,
      rows,
      title: t('panel.sessions.title'),
      subtitle: t('panel.sessions.subtitle'),
      sessions: sessionList,
      currentId: activeSessionId,
      t,
      notice: exitPrompt,
      onOpen: openSession,
      onDelete: removeSession,
      onCreate: startNewSession,
      onClose: () => {
        setScreen(sessionsReturn);
        setSessionsReturn('home');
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
    const chatStatus = exitPrompt ?? notice;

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
      approval
        ? h(ApprovalPrompt, {
            key: 'approval',
            request: approval.request,
            t,
            onDecision: settleApproval,
          })
        : h(PromptInput, {
            inputKey,
            placeholder: running ? t('chat.runningPlaceholder') : t('chat.placeholder'),
            isDisabled: running,
            t,
            onSuggestCountChange: setSuggestRows,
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
            { color: chatStatus ? colors.notice : colors.faint, wrap: 'truncate' },
            chatStatus ?? t('chat.footer'),
          ),
        ),
        transcript.length > chatViewport
          ? h(
              Text,
              { color: colors.faint },
              `${offset + 1}-${Math.min(offset + chatViewport, transcript.length)} / ${transcript.length}`,
            )
          : null,
      ),
    );
  }

  const isAgentMode = session?.mode === 'agent';
  const permission = projectPermission(globalConfig, process.cwd());
  const webSearchReady = isWebSearchReady(globalConfig.webSearch);
  const ready = Boolean(
    provider?.model && (provider.apiKey || isLocalEndpoint(provider.baseUrl)),
  );
  const modelStatus = !provider?.model
    ? t('status.noModel')
    : ready
      ? t('status.ready')
      : t('status.missingKey');

  const firstUserMessage = conversation.find(entry => entry.role === 'user');
  const currentSessionTitle =
    (firstUserMessage?.content ?? '')
      .split('\n')
      .map(line => line.trim())
      .find(Boolean) ?? t('home.noSession');
  const homeStatus = exitPrompt ?? notice;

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
            `  ·  ${
              isAgentMode
                ? t(`permission.${permission}`)
                : webSearchReady
                  ? t('mode.searchOnly')
                  : t('mode.searchOff')
            }`,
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
      h(
        Box,
        null,
        h(
          Box,
          { width: 7, flexShrink: 0 },
          h(Text, { color: colors.faint }, t('meta.session')),
        ),
        h(
          Text,
          { color: colors.muted, wrap: 'truncate' },
          currentSessionTitle,
          h(Text, { color: colors.faint }, `  ·  ${t('home.sessionHint')}`),
        ),
      ),
    ),
    h(Box, { flexGrow: 1 }),
    h(PromptInput, {
      inputKey,
      placeholder: t('placeholder'),
      t,
      onSuggestCountChange: setSuggestRows,
      onSubmit: handleSubmit,
      onChange: () => {
        if (notice) setNotice(null);
      },
    }),
    homeStatus
      ? h(
          Box,
          { paddingLeft: 1 },
          h(Text, { color: colors.notice }, '⏺ '),
          h(Text, { color: colors.muted }, homeStatus),
        )
      : null,
    h(Footer, { columns, t }),
  );
}
