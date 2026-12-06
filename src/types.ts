/**
 * Shared domain types.
 *
 * These are the shapes that cross module boundaries: the config files on disk,
 * the provider objects, and the model catalog. Anything that is only used
 * inside one module belongs in that module instead.
 */

/** Environment shape used across the project; `process.env` satisfies it. */
export type Env = Record<string, string | undefined>;

export type ProviderFormat = 'openai' | 'anthropic';

export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high';

export type Permission = 'readonly' | 'workspace' | 'full';

export type ProjectMode = 'agent' | 'chat';

export type OutputFormat = 'standard' | 'expanded' | 'detailed';

export type ModelSource = 'remote' | 'custom';

export interface ModelEntry {
  id: string;
  name: string;
  source: ModelSource;
}

/** One configured provider, after `normalizeProvider` has filled defaults. */
export interface Provider {
  id: string;
  name: string;
  format: ProviderFormat;
  baseUrl: string;
  apiKey: string;
  model: string;
  thinking: ThinkingLevel;
  models: ModelEntry[];
}

/** Narrow `unknown` to a plain object without casting blindly. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** First non-empty string in the list, or '' when none qualify. */
export function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

// ---------------------------------------------------------------------------
// Conversations and provider messages
// ---------------------------------------------------------------------------

export type ConversationRole = 'user' | 'assistant';

export type ToolCallStatus = 'pending' | 'running' | 'done' | 'error';

export type EntryStatus = 'streaming' | 'done';

/** Result payload attached to a finished tool call. */
export interface ToolResult {
  ok?: boolean;
  output?: string;
  context?: string;
  meta?: Record<string, unknown>;
}

/** One tool invocation inside an assistant turn, including its progress. */
export interface ToolCallRecord {
  id: string;
  name: string;
  arguments?: Record<string, unknown>;
  rawArguments?: string;
  status: ToolCallStatus;
  result?: ToolResult | null;
  error?: string;
  startedAt?: number;
  durationMs?: number;
}

/** A user or assistant turn as stored in a session file. */
export interface ConversationEntry {
  id?: string;
  role: ConversationRole;
  content?: string;
  reasoning?: string;
  reasoningSignature?: string | null;
  toolCalls?: ToolCallRecord[];
  usage?: TokenUsage | null;
  stopReason?: string | null;
  status?: EntryStatus;
  createdAt?: number;
  /** Persisted assistant turns can carry a terminal error. */
  error?: string;
}

export interface TokenUsage {
  input_tokens?: number;
  output_tokens?: number;
  [key: string]: unknown;
}

/** A tool definition as sent to the model. */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** A tool call parsed out of a stream, before it is executed. */
export interface ToolCallDraft {
  id: string;
  name: string;
  rawArguments: string;
  arguments: Record<string, unknown>;
}

export interface StreamResult {
  text: string;
  reasoning: string;
  reasoningSignature: string | null;
  toolCalls: ToolCallDraft[];
  usage: TokenUsage | null;
  stopReason: string | null;
}

export interface StreamEvent {
  type: 'text' | 'reasoning';
  text: string;
}

export interface StreamChatOptions {
  system?: string;
  history?: ConversationEntry[];
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  onEvent?: (event: StreamEvent) => void;
  fetchImpl?: typeof fetch;
}

interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
}

export interface AnthropicTextBlock {
  type: 'text';
  text: string;
}

export interface AnthropicThinkingBlock {
  type: 'thinking';
  thinking: string;
  signature: string;
}

export interface AnthropicToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AnthropicToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error: boolean;
}

export type AnthropicBlock =
  | AnthropicTextBlock
  | AnthropicThinkingBlock
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock;

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
}
