/**
 * Types owned by the settings layer.
 *
 * Shared domain shapes (`Provider`, `ModelEntry`, ...) live in `src/types.ts`;
 * everything here is specific to global/project settings, the on-disk files and
 * the session store.
 */
import type { Env, OutputFormat, Permission, Provider } from '../types.js';

export type Language = 'en' | 'zh-CN';

/** Search backends available to the `web_search` tool. */
export type SearchProviderId =
  | 'tavily'
  | 'brave'
  | 'exa'
  | 'serper'
  | 'bocha'
  | 'kimi'
  | 'deepseek'
  | 'zhipu'
  | 'searxng';

export type WebSearchProvider = 'off' | SearchProviderId;

export interface SearchProviderMeta {
  id: SearchProviderId;
  name: string;
  defaultBaseUrl: string;
  envKey?: string;
  baseUrlEnv?: string;
  keyless?: boolean;
  keyHint: string;
}

export interface WebSearchConfig {
  provider: WebSearchProvider;
  maxResults: number;
  apiKeys: Record<SearchProviderId, string>;
  baseUrls: Record<SearchProviderId, string>;
}

export interface GlobalConfig {
  version: number;
  language: Language | null;
  trustedProjects: string[];
  chatOnlyProjects: string[];
  outputFormat: OutputFormat;
  activeProviderId: string;
  providers: Provider[];
  projectPermissions: Record<string, Permission>;
  webSearch: WebSearchConfig;
}

export interface GlobalConfigOptions {
  env?: Env;
}

export interface GlobalConfigSaveSuccess {
  ok: true;
  file: string;
  config: GlobalConfig;
}

export interface OperationFailure {
  ok: false;
  error: unknown;
}

export type SaveGlobalConfigResult =
  | GlobalConfigSaveSuccess
  | (OperationFailure & { file: string });

/** Project-wide settings that are safe to commit and share. */
export interface ProjectConfig {
  version: number;
  model: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Per-user project state such as the active session; never committed. */
export interface ProjectState {
  version: number;
  currentSession: string | null;
  updatedAt: string | null;
}

/** One parsed JSONL record from a session file. */
export type SessionEntry = Record<string, unknown>;

/** Metadata derived from one session file. */
export interface SessionSummary {
  id: string;
  title: string;
  messageCount: number;
  turns: number;
  updatedAt: string;
}

export interface EnsureProjectSuccess {
  ok: true;
  directory: string;
  store: string;
  config: ProjectConfig;
  created: boolean;
}

export type EnsureProjectResult = EnsureProjectSuccess | OperationFailure;

export interface ProjectConfigWriteSuccess {
  ok: true;
  config: ProjectConfig;
}

export type SetProjectModelResult = ProjectConfigWriteSuccess | OperationFailure;

export interface ProjectStateWriteSuccess {
  ok: true;
  state: ProjectState;
}

export type SetCurrentSessionResult = ProjectStateWriteSuccess | OperationFailure;

export interface CreateSessionSuccess {
  ok: true;
  id: string;
}

export type CreateSessionResult = CreateSessionSuccess | OperationFailure;

export interface EnsureSessionSuccess {
  ok: true;
  id: string;
  created: boolean;
}

export type EnsureSessionResult = EnsureSessionSuccess | OperationFailure;

export interface SessionListSuccess {
  ok: true;
  sessions: SessionSummary[];
}

export interface SessionEntriesSuccess {
  ok: true;
  entries: SessionEntry[];
}

export interface SessionEntriesFailure {
  ok: false;
  entries: SessionEntry[];
  error: Error;
}

export type SessionEntriesResult = SessionEntriesSuccess | SessionEntriesFailure;

export interface AppendSessionEntrySuccess {
  ok: true;
  entry: SessionEntry;
}

export type AppendSessionEntryResult = AppendSessionEntrySuccess | OperationFailure;

export type SimpleResult = { ok: true } | OperationFailure;
