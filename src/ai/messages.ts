import type {
  AnthropicBlock,
  AnthropicMessage,
  ConversationEntry,
  OpenAIMessage,
  ToolCallRecord,
} from '../types.js';

const MAX_TOOL_CONTEXT = 30000;

function clampContext(value: unknown): string {
  const text = String(value ?? '');
  if (text.length <= MAX_TOOL_CONTEXT) return text;
  return `${text.slice(0, MAX_TOOL_CONTEXT)}\n… output truncated (${text.length} chars)`;
}

export function toolResultContext(tool: ToolCallRecord): string {
  if (tool.status === 'error' && !tool.result) {
    return clampContext(tool.error ?? 'tool failed');
  }

  const result = tool.result;
  if (!result) return 'tool did not produce a result';

  return clampContext(result.context ?? result.output ?? '');
}

function completedTools(entry: ConversationEntry): ToolCallRecord[] {
  return (entry.toolCalls ?? []).filter(
    tool => tool.status === 'done' || tool.status === 'error',
  );
}

export function buildOpenAIMessages(
  history: ConversationEntry[],
  system?: string,
): OpenAIMessage[] {
  const messages: OpenAIMessage[] = system
    ? [{ role: 'system', content: system }]
    : [];

  for (const entry of history) {
    if (entry.role === 'user') {
      messages.push({ role: 'user', content: entry.content ?? '' });
      continue;
    }

    if (entry.role !== 'assistant') continue;

    const tools = completedTools(entry);
    if (!entry.content && tools.length === 0) continue;

    const message: OpenAIMessage = {
      role: 'assistant',
      content: entry.content || null,
    };

    if (tools.length > 0) {
      message.tool_calls = tools.map(tool => ({
        id: tool.id,
        type: 'function',
        function: {
          name: tool.name,
          arguments: tool.rawArguments || JSON.stringify(tool.arguments ?? {}),
        },
      }));
    }

    messages.push(message);

    for (const tool of tools) {
      messages.push({
        role: 'tool',
        tool_call_id: tool.id,
        content: toolResultContext(tool),
      });
    }
  }

  return messages;
}

export function buildAnthropicMessages(history: ConversationEntry[]): AnthropicMessage[] {
  const messages: AnthropicMessage[] = [];

  for (const entry of history) {
    if (entry.role === 'user') {
      const text = entry.content ?? '';
      if (text) {
        messages.push({ role: 'user', content: [{ type: 'text', text }] });
      }
      continue;
    }

    if (entry.role !== 'assistant') continue;

    const tools = completedTools(entry);
    const blocks: AnthropicBlock[] = [];

    if (entry.reasoning && entry.reasoningSignature) {
      blocks.push({
        type: 'thinking',
        thinking: entry.reasoning,
        signature: entry.reasoningSignature,
      });
    }

    if (entry.content) {
      blocks.push({ type: 'text', text: entry.content });
    }

    for (const tool of tools) {
      blocks.push({
        type: 'tool_use',
        id: tool.id,
        name: tool.name,
        input: tool.arguments ?? {},
      });
    }

    if (blocks.length > 0) {
      messages.push({ role: 'assistant', content: blocks });
    }

    if (tools.length > 0) {
      messages.push({
        role: 'user',
        content: tools.map(tool => ({
          type: 'tool_result',
          tool_use_id: tool.id,
          content: toolResultContext(tool),
          is_error: tool.status === 'error',
        })),
      });
    }
  }

  return messages;
}
