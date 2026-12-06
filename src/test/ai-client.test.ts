import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anthropicRequestBody,
  openAIRequestBody,
  streamChat,
} from '../ai/client.js';
import { fetchProviderModels, mergeModelLists } from '../ai/models.js';
import { AIError, apiUrl, isLocalEndpoint } from '../ai/providers.js';
import type { Provider, StreamEvent } from '../types.js';

const openAIProvider: Provider = {
  id: 'openai',
  name: 'OpenAI',
  format: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test',
  model: 'gpt-test',
  thinking: 'high',
  models: [],
};

const anthropicProvider: Provider = {
  id: 'anthropic',
  name: 'Anthropic',
  format: 'anthropic',
  baseUrl: 'https://api.anthropic.com/v1',
  apiKey: 'sk-ant-test',
  model: 'claude-test',
  thinking: 'medium',
  models: [],
};

function sse(events: { event?: string; data: unknown }[]): Response {
  return new Response(
    events
      .map(({ event, data }) => {
        const head = event ? `event: ${event}\n` : '';
        return `${head}data: ${JSON.stringify(data)}\n\n`;
      })
      .join(''),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

test('OpenAI request body maps thinking depth and tools', () => {
  const body = openAIRequestBody(openAIProvider, {
    system: 'system',
    history: [{ role: 'user', content: 'hi' }],
    tools: [
      {
        name: 'read_file',
        description: 'read',
        parameters: { type: 'object', properties: {} },
      },
    ],
  });

  assert.equal(body.model, 'gpt-test');
  assert.equal(body.reasoning_effort, 'high');
  assert.equal(body.messages[0].role, 'system');
  assert.ok(body.tools);
  assert.equal(body.tools[0].type, 'function');
  assert.equal(body.tools[0].function.name, 'read_file');

  const off = openAIRequestBody(
    { ...openAIProvider, thinking: 'off' },
    { history: [] },
  );
  assert.equal(off.reasoning_effort, undefined);
});

test('Anthropic request body maps thinking to a token budget', () => {
  const body = anthropicRequestBody(anthropicProvider, {
    system: 'system',
    history: [{ role: 'user', content: 'hi' }],
    tools: [
      {
        name: 'read_file',
        description: 'read',
        parameters: { type: 'object', properties: {} },
      },
    ],
  });

  assert.equal(body.system, 'system');
  assert.deepEqual(body.thinking, { type: 'enabled', budget_tokens: 4096 });
  assert.equal(body.max_tokens, 8192);
  assert.ok(body.tools);
  assert.equal(body.tools[0].name, 'read_file');
  assert.deepEqual(body.tools[0].input_schema, { type: 'object', properties: {} });

  const off = anthropicRequestBody(
    { ...anthropicProvider, thinking: 'off' },
    { history: [] },
  );
  assert.equal(off.thinking, undefined);
  assert.equal(off.max_tokens, 4096);
});

test('streamChat parses OpenAI text, reasoning and tool calls', async () => {
  const events = [
    { data: { choices: [{ delta: { reasoning_content: 'think ' } }] } },
    { data: { choices: [{ delta: { content: 'hello ' } }] } },
    {
      data: {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_1',
                  function: { name: 'read_file', arguments: '{"path"' },
                },
              ],
            },
          },
        ],
      },
    },
    {
      data: {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { arguments: ':"a.txt"}' } }],
            },
          },
        ],
      },
    },
    { data: { choices: [{ delta: {}, finish_reason: 'tool_calls' }] } },
  ];

  const seen: StreamEvent[] = [];
  const result = await streamChat(openAIProvider, {
    history: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () => sse(events),
    onEvent: event => seen.push(event),
  });

  assert.equal(result.text, 'hello ');
  assert.equal(result.reasoning, 'think ');
  assert.equal(result.stopReason, 'tool_calls');
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, 'read_file');
  assert.deepEqual(result.toolCalls[0].arguments, { path: 'a.txt' });
  assert.deepEqual(seen.map(event => event.type), ['reasoning', 'text']);
});

test('streamChat parses Anthropic thinking, text and tool use', async () => {
  const events = [
    {
      event: 'message_start',
      data: { message: { usage: { input_tokens: 12 } } },
    },
    {
      event: 'content_block_start',
      data: { index: 0, content_block: { type: 'thinking' } },
    },
    {
      event: 'content_block_delta',
      data: { index: 0, delta: { type: 'thinking_delta', thinking: 'plan' } },
    },
    {
      event: 'content_block_delta',
      data: { index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } },
    },
    { event: 'content_block_stop', data: { index: 0 } },
    {
      event: 'content_block_start',
      data: { index: 1, content_block: { type: 'text' } },
    },
    {
      event: 'content_block_delta',
      data: { index: 1, delta: { type: 'text_delta', text: 'hi' } },
    },
    { event: 'content_block_stop', data: { index: 1 } },
    {
      event: 'content_block_start',
      data: {
        index: 2,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file' },
      },
    },
    {
      event: 'content_block_delta',
      data: {
        index: 2,
        delta: { type: 'input_json_delta', partial_json: '{"path":"a.txt"}' },
      },
    },
    { event: 'content_block_stop', data: { index: 2 } },
    {
      event: 'message_delta',
      data: { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
    },
  ];

  const result = await streamChat(anthropicProvider, {
    history: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () => sse(events),
    onEvent: () => {},
  });

  assert.equal(result.text, 'hi');
  assert.equal(result.reasoning, 'plan');
  assert.equal(result.reasoningSignature, 'sig-1');
  assert.deepEqual(result.toolCalls, [
    {
      id: 'toolu_1',
      name: 'read_file',
      rawArguments: '{"path":"a.txt"}',
      arguments: { path: 'a.txt' },
    },
  ]);
  assert.ok(result.usage);
  assert.equal(result.usage.input_tokens, 12);
  assert.equal(result.usage.output_tokens, 20);
  assert.equal(result.stopReason, 'tool_use');
});

test('fetchProviderModels supports OpenAI and Anthropic catalogs', async () => {
  const openai = await fetchProviderModels(openAIProvider, {
    fetchImpl: async (url: string | URL | Request, options?: RequestInit) => {
      assert.equal(url, 'https://api.openai.com/v1/models');
      assert.ok(options);
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer sk-test');
      return new Response(JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }), {
        status: 200,
      });
    },
  });
  assert.deepEqual(
    openai.map(model => model.id),
    ['a', 'b'],
  );

  const anthropic = await fetchProviderModels(anthropicProvider, {
    fetchImpl: async (url: string | URL | Request, options?: RequestInit) => {
      assert.equal(url, 'https://api.anthropic.com/v1/models?limit=1000');
      assert.ok(options);
      const headers = new Headers(options.headers);
      assert.equal(headers.get('x-api-key'), 'sk-ant-test');
      assert.equal(headers.get('anthropic-version'), '2023-06-01');
      return new Response(
        JSON.stringify({
          data: [{ id: 'claude-test', display_name: 'Claude Test' }],
        }),
        { status: 200 },
      );
    },
  });
  assert.deepEqual(anthropic, [
    { id: 'claude-test', name: 'Claude Test', source: 'remote' },
  ]);
});

test('fetchProviderModels reports HTTP errors with provider details', async () => {
  await assert.rejects(
    () =>
      fetchProviderModels(openAIProvider, {
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: 'bad key' } }), {
            status: 401,
          }),
      }),
    error => {
      assert.ok(error instanceof AIError);
      assert.equal(error.status, 401);
      assert.match(error.message, /bad key/);
      return true;
    },
  );
});

test('isLocalEndpoint accepts localhost variants with paths', () => {
  assert.equal(isLocalEndpoint('http://localhost:11434/v1'), true);
  assert.equal(isLocalEndpoint('http://127.0.0.1:8080'), true);
  assert.equal(isLocalEndpoint('https://api.openai.com/v1'), false);
});


test('mergeModelLists keeps custom models on refresh', () => {
  const merged = mergeModelLists(
    [{ id: 'remote-b', name: 'Remote B', source: 'remote' }],
    [
      { id: 'custom-a', name: 'Custom A', source: 'custom' },
      { id: 'remote-b', name: 'Old Remote B', source: 'custom' },
    ],
  );

  assert.deepEqual(merged, [
    { id: 'custom-a', name: 'Custom A', source: 'custom' },
    { id: 'remote-b', name: 'Remote B', source: 'remote' },
  ]);
});


test('API URLs normalize Anthropic /v1 and OpenAI base paths', () => {
  assert.equal(
    apiUrl(
      { format: 'anthropic', baseUrl: 'https://api.moonshot.cn/anthropic' },
      '/messages',
    ),
    'https://api.moonshot.cn/anthropic/v1/messages',
  );
  assert.equal(
    apiUrl(
      { format: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
      '/messages',
    ),
    'https://api.anthropic.com/v1/messages',
  );
  assert.equal(
    apiUrl({ format: 'openai', baseUrl: 'https://api.deepseek.com' }, '/chat/completions'),
    'https://api.deepseek.com/chat/completions',
  );
});
