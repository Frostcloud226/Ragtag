import { PROVIDER_FORMATS } from '../settings/globalConfig.js';
import { buildAnthropicMessages, buildOpenAIMessages } from './messages.js';
import {
  AIError,
  apiUrl,
  isReasoningEnabled,
  providerHeaders,
  readErrorResponse,
  thinkingBudget,
} from './providers.js';
import { readSSE } from './sse.js';

export const DEFAULT_MAX_TOKENS = 4096;

function toOpenAITool(tool) {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

function toAnthropicTool(tool) {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  };
}

function parseArguments(raw) {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

async function request(provider, path, body, signal, fetchImpl) {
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

export function openAIRequestBody(provider, { system, history, tools = [] }) {
  const body = {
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

export function anthropicRequestBody(provider, { system, history, tools = [] }) {
  const body = {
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

async function streamOpenAI(
  provider,
  { system, history, tools, signal, onEvent, fetchImpl },
) {
  const response = await request(
    provider,
    '/chat/completions',
    openAIRequestBody(provider, { system, history, tools }),
    signal,
    fetchImpl,
  );

  let text = '';
  let reasoning = '';
  let usage = null;
  let stopReason = null;
  const calls = new Map();

  for await (const { data } of readSSE(response)) {
    if (data === '[DONE]') break;

    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      continue;
    }

    if (payload.usage) usage = payload.usage;
    const choice = payload.choices?.[0];
    if (!choice) continue;

    if (choice.finish_reason) stopReason = choice.finish_reason;
    const delta = choice.delta ?? {};

    const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoningDelta === 'string' && reasoningDelta) {
      reasoning += reasoningDelta;
      onEvent?.({ type: 'reasoning', text: reasoningDelta });
    }

    if (typeof delta.content === 'string' && delta.content) {
      text += delta.content;
      onEvent?.({ type: 'text', text: delta.content });
    }

    for (const part of delta.tool_calls ?? []) {
      const index = part.index ?? 0;
      let call = calls.get(index);

      if (!call) {
        call = { id: part.id ?? `call_${index}`, name: '', arguments: '' };
        calls.set(index, call);
      }

      if (part.id) call.id = part.id;
      if (part.function?.name) call.name += part.function.name;
      if (part.function?.arguments) call.arguments += part.function.arguments;
    }
  }

  const toolCalls = [...calls.entries()]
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

async function streamAnthropic(
  provider,
  { system, history, tools, signal, onEvent, fetchImpl },
) {
  const response = await request(
    provider,
    '/messages',
    anthropicRequestBody(provider, { system, history, tools }),
    signal,
    fetchImpl,
  );

  let text = '';
  let reasoning = '';
  let reasoningSignature = '';
  let usage = { input_tokens: 0, output_tokens: 0 };
  let stopReason = null;
  const blocks = new Map();

  for await (const { event, data } of readSSE(response)) {
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      continue;
    }

    if (event === 'error' || payload.type === 'error') {
      throw new AIError(payload.error?.message ?? 'Anthropic stream error', {
        providerId: provider.id,
        body: data,
      });
    }

    if (event === 'message_start') {
      usage.input_tokens = payload.message?.usage?.input_tokens ?? 0;
      continue;
    }

    if (event === 'content_block_start') {
      const block = payload.content_block ?? {};
      blocks.set(payload.index, {
        type: block.type,
        id: block.id,
        name: block.name,
        arguments: '',
      });

      if (block.type === 'tool_use') {
        blocks.get(payload.index).arguments =
          block.input && Object.keys(block.input).length > 0
            ? JSON.stringify(block.input)
            : '';
      }
      continue;
    }

    if (event === 'content_block_delta') {
      const delta = payload.delta ?? {};

      if (delta.type === 'text_delta' && delta.text) {
        text += delta.text;
        onEvent?.({ type: 'text', text: delta.text });
      } else if (delta.type === 'thinking_delta' && delta.thinking) {
        reasoning += delta.thinking;
        onEvent?.({ type: 'reasoning', text: delta.thinking });
      } else if (delta.type === 'signature_delta' && delta.signature) {
        reasoningSignature += delta.signature;
      } else if (delta.type === 'input_json_delta' && delta.partial_json) {
        const block = blocks.get(payload.index);
        if (block) block.arguments += delta.partial_json;
      }
      continue;
    }

    if (event === 'message_delta') {
      stopReason = payload.delta?.stop_reason ?? stopReason;
      if (payload.usage?.output_tokens !== undefined) {
        usage.output_tokens = payload.usage.output_tokens;
      }
    }
  }

  const toolCalls = [...blocks.values()]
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
  provider,
  { system = '', history = [], tools = [], signal, onEvent, fetchImpl = fetch } = {},
) {
  if (!provider?.model) {
    throw new AIError('No model selected', { providerId: provider?.id });
  }

  if (provider.format === PROVIDER_FORMATS.ANTHROPIC) {
    return streamAnthropic(provider, {
      system,
      history,
      tools,
      signal,
      onEvent,
      fetchImpl,
    });
  }

  return streamOpenAI(provider, {
    system,
    history,
    tools,
    signal,
    onEvent,
    fetchImpl,
  });
}
