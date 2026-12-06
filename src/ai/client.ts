import { PROVIDER_FORMATS } from '../settings/globalConfig.js';
import { asRecord } from '../types.js';
import type {
  AnthropicMessage,
  ConversationEntry,
  OpenAIMessage,
  StreamChatOptions,
  StreamResult,
  TokenUsage,
  ToolCallDraft,
  ToolDefinition,
} from '../types.js';
import { buildAnthropicMessages, buildOpenAIMessages } from './messages.js';
import {
  AIError,
  apiUrl,
  isReasoningEnabled,
  providerHeaders,
  readErrorResponse,
  thinkingBudget,
} from './providers.js';
import type { Provider } from '../types.js';
import { readSSE } from './sse.js';

export const DEFAULT_MAX_TOKENS = 4096;

interface OpenAIToolPayload {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface AnthropicToolPayload {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

interface ReasoningEffortBody {
  model: string;
  messages: OpenAIMessage[];
  stream: true;
  tools?: OpenAIToolPayload[];
  tool_choice?: 'auto';
  reasoning_effort?: string;
}

interface AnthropicRequestBody {
  model: string;
  max_tokens: number;
  messages: AnthropicMessage[];
  stream: true;
  system?: string;
  tools?: AnthropicToolPayload[];
  thinking?: { type: 'enabled'; budget_tokens: number };
}

type RequestBody = ReasoningEffortBody | AnthropicRequestBody;

interface StreamContext {
  system?: string;
  history?: ConversationEntry[];
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  onEvent?: StreamChatOptions['onEvent'];
  fetchImpl: typeof fetch;
}

function toOpenAITool(tool: ToolDefinition): OpenAIToolPayload {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

function toAnthropicTool(tool: ToolDefinition): AnthropicToolPayload {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  };
}

function parseArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return asRecord(value) ?? {};
  } catch {
    return {};
  }
}

async function request(
  provider: Provider,
  path: string,
  body: RequestBody,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const response = await fetchImpl(apiUrl(provider, path), {
    method: 'POST',
    headers: providerHeaders(provider),
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    await readErrorResponse(response, provider);
  }

  return response;
}

export function openAIRequestBody(
  provider: Provider,
  { system, history, tools = [] }: { system?: string; history: ConversationEntry[]; tools?: ToolDefinition[] },
): ReasoningEffortBody {
  const body: ReasoningEffortBody = {
    model: provider.model,
    messages: buildOpenAIMessages(history, system),
    stream: true,
  };

  if (tools.length > 0) {
    body.tools = tools.map(toOpenAITool);
    body.tool_choice = 'auto';
  }

  if (isReasoningEnabled(provider)) {
    body.reasoning_effort = provider.thinking;
  }

  return body;
}

export function anthropicRequestBody(
  provider: Provider,
  { system, history, tools = [] }: { system?: string; history: ConversationEntry[]; tools?: ToolDefinition[] },
): AnthropicRequestBody {
  const body: AnthropicRequestBody = {
    model: provider.model,
    max_tokens: DEFAULT_MAX_TOKENS,
    messages: buildAnthropicMessages(history),
    stream: true,
  };

  if (system) body.system = system;

  if (tools.length > 0) {
    body.tools = tools.map(toAnthropicTool);
  }

  if (isReasoningEnabled(provider)) {
    const budget = thinkingBudget(provider.thinking);
    body.thinking = { type: 'enabled', budget_tokens: budget };
    body.max_tokens = Math.max(DEFAULT_MAX_TOKENS, budget + DEFAULT_MAX_TOKENS);
  }

  return body;
}

function parseJson(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

interface PendingOpenAICall {
  id: string;
  name: string;
  arguments: string;
}

async function streamOpenAI(provider: Provider, context: StreamContext): Promise<StreamResult> {
  const response = await request(
    provider,
    '/chat/completions',
    openAIRequestBody(provider, {
      system: context.system,
      history: context.history ?? [],
      tools: context.tools,
    }),
    context.signal,
    context.fetchImpl,
  );

  let text = '';
  let reasoning = '';
  let usage: TokenUsage | null = null;
  let stopReason: string | null = null;
  const calls = new Map<number, PendingOpenAICall>();

  for await (const { data } of readSSE(response)) {
    if (data === '[DONE]') break;

    const payload = asRecord(parseJson(data));
    if (!payload) continue;

    const rawUsage = asRecord(payload.usage);
    if (rawUsage) usage = rawUsage;

    const choices = Array.isArray(payload.choices) ? payload.choices : [];
    const choice = asRecord(choices[0]);
    if (!choice) continue;

    const finishReason = asString(choice.finish_reason);
    if (finishReason) stopReason = finishReason;

    const delta = asRecord(choice.delta) ?? {};

    const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoningDelta === 'string' && reasoningDelta) {
      reasoning += reasoningDelta;
      context.onEvent?.({ type: 'reasoning', text: reasoningDelta });
    }

    const contentDelta = asString(delta.content);
    if (contentDelta) {
      text += contentDelta;
      context.onEvent?.({ type: 'text', text: contentDelta });
    }

    const parts = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
    for (const rawPart of parts) {
      const part = asRecord(rawPart);
      if (!part) continue;

      const index = asNumber(part.index) ?? 0;
      let call = calls.get(index);

      if (!call) {
        call = { id: asString(part.id) ?? `call_${index}`, name: '', arguments: '' };
        calls.set(index, call);
      }

      const id = asString(part.id);
      if (id) call.id = id;

      const fn = asRecord(part.function);
      const name = asString(fn?.name);
      const args = asString(fn?.arguments);
      if (name) call.name += name;
      if (args) call.arguments += args;
    }
  }

  const toolCalls: ToolCallDraft[] = [...calls.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => ({
      id: call.id,
      name: call.name,
      rawArguments: call.arguments,
      arguments: parseArguments(call.arguments),
    }))
    .filter(call => call.name);

  return { text, reasoning, reasoningSignature: null, toolCalls, usage, stopReason };
}

interface PendingAnthropicBlock {
  type: string;
  id: string;
  name: string;
  arguments: string;
}

async function streamAnthropic(provider: Provider, context: StreamContext): Promise<StreamResult> {
  const response = await request(
    provider,
    '/messages',
    anthropicRequestBody(provider, {
      system: context.system,
      history: context.history ?? [],
      tools: context.tools,
    }),
    context.signal,
    context.fetchImpl,
  );

  let text = '';
  let reasoning = '';
  let reasoningSignature = '';
  const usage: TokenUsage = { input_tokens: 0, output_tokens: 0 };
  let stopReason: string | null = null;
  const blocks = new Map<number, PendingAnthropicBlock>();

  for await (const { event, data } of readSSE(response)) {
    const payload = asRecord(parseJson(data));
    if (!payload) continue;

    const errorInfo = asRecord(payload.error);
    if (event === 'error' || payload.type === 'error') {
      throw new AIError(asString(errorInfo?.message) ?? 'Anthropic stream error', {
        providerId: provider.id,
        body: data,
      });
    }

    if (event === 'message_start') {
      const message = asRecord(payload.message);
      const startUsage = asRecord(message?.usage);
      usage.input_tokens = asNumber(startUsage?.input_tokens) ?? 0;
      continue;
    }

    const index = asNumber(payload.index) ?? 0;

    if (event === 'content_block_start') {
      const block = asRecord(payload.content_block) ?? {};
      blocks.set(index, {
        type: asString(block.type) ?? '',
        id: asString(block.id) ?? '',
        name: asString(block.name) ?? '',
        arguments: '',
      });

      const blockType = asString(block.type);
      const input = asRecord(block.input);
      if (blockType === 'tool_use' && input && Object.keys(input).length > 0) {
        const started = blocks.get(index);
        if (started) started.arguments = JSON.stringify(input);
      }
      continue;
    }

    if (event === 'content_block_delta') {
      const delta = asRecord(payload.delta) ?? {};
      const deltaType = asString(delta.type);

      if (deltaType === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        text += delta.text;
        context.onEvent?.({ type: 'text', text: delta.text });
      } else if (deltaType === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        reasoning += delta.thinking;
        context.onEvent?.({ type: 'reasoning', text: delta.thinking });
      } else if (deltaType === 'signature_delta' && typeof delta.signature === 'string') {
        reasoningSignature += delta.signature;
      } else if (deltaType === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const block = blocks.get(index);
        if (block) block.arguments += delta.partial_json;
      }
      continue;
    }

    if (event === 'message_delta') {
      const delta = asRecord(payload.delta);
      stopReason = asString(delta?.stop_reason) ?? stopReason;

      const deltaUsage = asRecord(payload.usage);
      const outputTokens = asNumber(deltaUsage?.output_tokens);
      if (outputTokens !== undefined) usage.output_tokens = outputTokens;
    }
  }

  const toolCalls: ToolCallDraft[] = [...blocks.values()]
    .filter(block => block.type === 'tool_use' && block.name)
    .map(block => ({
      id: block.id,
      name: block.name,
      rawArguments: block.arguments,
      arguments: parseArguments(block.arguments),
    }));

  return { text, reasoning, reasoningSignature, toolCalls, usage, stopReason };
}

/**
 * Stream one assistant turn and return the final message. `onEvent` receives
 * `{ type: 'text' | 'reasoning', text }` deltas for live rendering.
 */
export async function streamChat(
  provider: Provider | null | undefined,
  options: StreamChatOptions = {},
): Promise<StreamResult> {
  if (!provider?.model) {
    throw new AIError('No model selected', { providerId: provider?.id ?? null });
  }

  const context: StreamContext = {
    system: options.system,
    history: options.history,
    tools: options.tools,
    signal: options.signal,
    onEvent: options.onEvent,
    fetchImpl: options.fetchImpl ?? fetch,
  };

  if (provider.format === PROVIDER_FORMATS.ANTHROPIC) {
    return streamAnthropic(provider, context);
  }

  return streamOpenAI(provider, context);
}
