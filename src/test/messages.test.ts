import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAnthropicMessages,
  buildOpenAIMessages,
  toolResultContext,
} from '../ai/messages.js';
import type { ConversationEntry, ToolCallRecord } from '../types.js';

const tool: ToolCallRecord = {
  id: 'call_1',
  name: 'read_file',
  arguments: { path: 'a.txt' },
  rawArguments: '{"path":"a.txt"}',
  status: 'done',
  result: {
    ok: true,
    output: 'hello',
    context: 'File: a.txt\n\nhello',
    meta: { path: 'a.txt', lines: 1 },
  },
};

const history: ConversationEntry[] = [
  { role: 'user', content: 'read a.txt' },
  {
    role: 'assistant',
    content: '',
    reasoning: 'I should read the file.',
    reasoningSignature: 'sig-1',
    toolCalls: [tool],
  },
  { role: 'assistant', content: 'The file says hello.' },
];

test('OpenAI messages convert tool calls and tool results', () => {
  const messages = buildOpenAIMessages(history, 'system');

  assert.equal(messages[0].role, 'system');
  assert.deepEqual(messages[1], { role: 'user', content: 'read a.txt' });
  assert.equal(messages[2].role, 'assistant');
  const toolCalls = messages[2].tool_calls;
  assert.ok(toolCalls);
  assert.equal(toolCalls[0].id, 'call_1');
  assert.equal(toolCalls[0].function.name, 'read_file');
  assert.equal(toolCalls[0].function.arguments, '{"path":"a.txt"}');
  assert.deepEqual(messages[3], {
    role: 'tool',
    tool_call_id: 'call_1',
    content: 'File: a.txt\n\nhello',
  });
  assert.deepEqual(messages[4], {
    role: 'assistant',
    content: 'The file says hello.',
  });
});

test('Anthropic messages keep thinking, tool use and tool results', () => {
  const messages = buildAnthropicMessages(history);

  assert.equal(messages[0].role, 'user');
  assert.equal(messages[1].role, 'assistant');
  assert.deepEqual(messages[1].content[0], {
    type: 'thinking',
    thinking: 'I should read the file.',
    signature: 'sig-1',
  });
  assert.deepEqual(messages[1].content[1], {
    type: 'tool_use',
    id: 'call_1',
    name: 'read_file',
    input: { path: 'a.txt' },
  });
  assert.deepEqual(messages[2], {
    role: 'user',
    content: [
      {
        type: 'tool_result',
        tool_use_id: 'call_1',
        content: 'File: a.txt\n\nhello',
        is_error: false,
      },
    ],
  });
  assert.deepEqual(messages[3], {
    role: 'assistant',
    content: [{ type: 'text', text: 'The file says hello.' }],
  });
});

test('tool result context prefers the model-facing context', () => {
  assert.equal(toolResultContext(tool), 'File: a.txt\n\nhello');
  assert.equal(
    toolResultContext({ ...tool, result: { ...tool.result, context: undefined } }),
    'hello',
  );
});
