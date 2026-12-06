import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SEARCH_PROVIDERS,
  emptyWebSearch,
} from '../settings/globalConfig.js';
import {
  SearchError,
  formatSearchResults,
  isWebSearchReady,
  runWebSearch,
  searchApiKey,
  searchBaseUrl,
} from '../ai/search.js';
import type {
  SearchResultItem,
  SearchSettings,
  WebSearchResult,
} from '../ai/search.js';
import type { SearchProviderId, WebSearchConfig } from '../settings/types.js';
import { asRecord } from '../types.js';

function searchConfig(
  provider: SearchProviderId,
  overrides: Partial<WebSearchConfig> = {},
): WebSearchConfig {
  const search = emptyWebSearch();
  search.provider = provider;

  for (const entry of SEARCH_PROVIDERS) {
    search.apiKeys[entry.id] = `${entry.id}-key`;
  }

  search.baseUrls.searxng = 'https://searx.example';

  return { ...search, ...overrides };
}

interface SearchWithOptions {
  args?: Record<string, unknown>;
  config?: SearchSettings;
  check?: (url: string, init: RequestInit) => void;
}

interface CapturedRequest {
  url: string;
  init: RequestInit;
}

function jsonBody(init: RequestInit): Record<string, unknown> {
  assert.ok(typeof init.body === 'string');
  const parsed: unknown = JSON.parse(init.body);
  const record = asRecord(parsed);
  assert.ok(record);
  return record;
}

function header(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name);
}

async function searchWith(
  provider: SearchProviderId,
  payload: unknown,
  { args = { query: 'ragtag' }, config, check }: SearchWithOptions = {},
): Promise<{ result: WebSearchResult; captured: CapturedRequest }> {
  const search = config ?? searchConfig(provider);
  let captured: CapturedRequest | null = null;

  const result = await runWebSearch(search, args, {
    env: {},
    fetchImpl: async (url: string | URL | Request, init?: RequestInit) => {
      assert.ok(init);
      const capturedUrl = String(url);
      captured = { url: capturedUrl, init };
      check?.(capturedUrl, init);
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  assert.ok(captured);
  return { result, captured };
}

interface SearchCase {
  provider: SearchProviderId;
  payload: unknown;
  check: (url: string, init: RequestInit) => void;
  expected: SearchResultItem;
}

const CASES: SearchCase[] = [
  {
    provider: 'tavily',
    payload: {
      results: [
        {
          title: 'Tavily result',
          url: 'https://example.com/tavily',
          content: 'tavily snippet',
          published_date: '2026-01-02',
        },
      ],
    },
    check(url, init) {
      assert.equal(url, 'https://api.tavily.com/search');
      assert.equal(init.method, 'POST');
      assert.equal(header(init, 'authorization'), 'Bearer tavily-key');
      const body = jsonBody(init);
      assert.equal(body.query, 'ragtag');
      assert.equal(body.max_results, 5);
    },
    expected: {
      title: 'Tavily result',
      url: 'https://example.com/tavily',
      snippet: 'tavily snippet',
      publishedAt: '2026-01-02',
      source: null,
    },
  },
  {
    provider: 'brave',
    payload: {
      web: {
        results: [
          {
            title: 'Brave result',
            url: 'https://example.com/brave',
            description: 'brave snippet',
            extra_snippets: ['more'],
            page_age: '2026-02-03',
          },
        ],
      },
    },
    check(url, init) {
      assert.ok(url.startsWith('https://api.search.brave.com/res/v1/web/search?'));
      assert.match(url, /q=ragtag/);
      assert.match(url, /count=5/);
      assert.equal(init.method, 'GET');
      assert.equal(header(init, 'x-subscription-token'), 'brave-key');
    },
    expected: {
      title: 'Brave result',
      url: 'https://example.com/brave',
      snippet: 'brave snippet more',
      publishedAt: '2026-02-03',
      source: 'example.com',
    },
  },
  {
    provider: 'exa',
    payload: {
      results: [
        {
          title: 'Exa result',
          url: 'https://example.com/exa',
          summary: 'exa snippet',
          publishedDate: '2026-03-04',
          author: 'Example',
        },
      ],
    },
    check(url, init) {
      assert.equal(url, 'https://api.exa.ai/search');
      assert.equal(header(init, 'x-api-key'), 'exa-key');
      assert.equal(jsonBody(init).numResults, 5);
    },
    expected: {
      title: 'Exa result',
      url: 'https://example.com/exa',
      snippet: 'exa snippet',
      publishedAt: '2026-03-04',
      source: 'Example',
    },
  },
  {
    provider: 'serper',
    payload: {
      organic: [
        {
          title: 'Serper result',
          link: 'https://example.com/serper',
          snippet: 'serper snippet',
          date: '2026-04-05',
        },
      ],
    },
    check(url, init) {
      assert.equal(url, 'https://google.serper.dev/search');
      assert.equal(header(init, 'x-api-key'), 'serper-key');
      assert.equal(jsonBody(init).q, 'ragtag');
    },
    expected: {
      title: 'Serper result',
      url: 'https://example.com/serper',
      snippet: 'serper snippet',
      publishedAt: '2026-04-05',
      source: 'example.com',
    },
  },
  {
    provider: 'bocha',
    payload: {
      code: 200,
      data: {
        webPages: {
          value: [
            {
              name: 'Bocha result',
              url: 'https://example.com/bocha',
              summary: 'bocha snippet',
              siteName: 'Example',
              datePublished: '2026-05-06',
            },
          ],
        },
      },
    },
    check(url, init) {
      assert.equal(url, 'https://api.bocha.cn/v1/web-search');
      assert.equal(header(init, 'authorization'), 'Bearer bocha-key');
      assert.equal(jsonBody(init).count, 5);
    },
    expected: {
      title: 'Bocha result',
      url: 'https://example.com/bocha',
      snippet: 'bocha snippet',
      publishedAt: '2026-05-06',
      source: 'Example',
    },
  },
  {
    provider: 'kimi',
    payload: {
      search_results: [
        {
          title: 'Kimi result',
          url: 'https://example.com/kimi',
          snippet: 'kimi snippet',
          date: '2026-06-07',
          site_name: 'Example',
        },
      ],
    },
    check(url, init) {
      assert.equal(url, 'https://api.moonshot.cn/v1/tools/search');
      assert.equal(header(init, 'authorization'), 'Bearer kimi-key');
      assert.equal(jsonBody(init).text_query, 'ragtag');
    },
    expected: {
      title: 'Kimi result',
      url: 'https://example.com/kimi',
      snippet: 'kimi snippet',
      publishedAt: '2026-06-07',
      source: 'Example',
    },
  },
  {
    provider: 'deepseek',
    payload: {
      results: [
        {
          title: 'DeepSeek result',
          url: 'https://example.com/deepseek',
          summary: 'deepseek snippet',
          date: '2026-07-08',
          site_name: 'Example',
        },
      ],
    },
    check(url, init) {
      assert.equal(url, 'https://api.deepseek.com/v1/tools/search');
      assert.equal(header(init, 'authorization'), 'Bearer deepseek-key');
      assert.equal(jsonBody(init).query, 'ragtag');
    },
    expected: {
      title: 'DeepSeek result',
      url: 'https://example.com/deepseek',
      snippet: 'deepseek snippet',
      publishedAt: '2026-07-08',
      source: 'Example',
    },
  },
  {
    provider: 'zhipu',
    payload: {
      search_result: [
        {
          title: 'Zhipu result',
          link: 'https://example.com/zhipu',
          content: 'zhipu snippet',
          media: 'Example',
          publish_date: '2026-08-09',
        },
      ],
    },
    check(url, init) {
      assert.equal(url, 'https://open.bigmodel.cn/api/paas/v4/web_search');
      assert.equal(header(init, 'authorization'), 'Bearer zhipu-key');
      const body = jsonBody(init);
      assert.equal(body.search_query, 'ragtag');
      assert.equal(body.search_engine, 'search_pro');
    },
    expected: {
      title: 'Zhipu result',
      url: 'https://example.com/zhipu',
      snippet: 'zhipu snippet',
      publishedAt: '2026-08-09',
      source: 'Example',
    },
  },
  {
    provider: 'searxng',
    payload: {
      results: [
        {
          title: 'SearXNG result',
          url: 'https://example.com/searxng',
          content: 'searxng snippet',
          publishedDate: '2026-09-10',
          engine: 'brave',
        },
      ],
    },
    check(url, init) {
      assert.ok(url.startsWith('https://searx.example/search?'));
      assert.match(url, /q=ragtag/);
      assert.match(url, /format=json/);
      assert.equal(init.method, 'GET');
      assert.equal(header(init, 'authorization'), null);
    },
    expected: {
      title: 'SearXNG result',
      url: 'https://example.com/searxng',
      snippet: 'searxng snippet',
      publishedAt: '2026-09-10',
      source: 'brave',
    },
  },
];

for (const entry of CASES) {
  test(`${entry.provider} search builds a request and normalizes results`, async () => {
    const { result } = await searchWith(entry.provider, entry.payload, {
      check: entry.check,
    });

    assert.equal(result.provider, entry.provider);
    assert.equal(result.query, 'ragtag');
    assert.deepEqual(result.results[0], entry.expected);
  });
}

test('freshness filters map to each backend', async () => {
  const tavily = await searchWith('tavily', { results: [] }, {
    args: { query: 'ragtag', freshness: 'week' },
  });
  assert.equal(jsonBody(tavily.captured.init).days, 7);

  const brave = await searchWith('brave', { web: { results: [] } }, {
    args: { query: 'ragtag', freshness: 'month' },
  });
  assert.match(brave.captured.url, /freshness=pm/);

  const searxng = await searchWith('searxng', { results: [] }, {
    args: { query: 'ragtag', freshness: 'week' },
  });
  assert.match(searxng.captured.url, /time_range=month/);

  const deepseek = await searchWith('deepseek', { results: [] }, {
    args: { query: 'ragtag', freshness: 'year' },
  });
  assert.match(String(jsonBody(deepseek.captured.init).query), /after:\d{4}-\d{2}-\d{2}/);
});

test('max_results is clamped by the request and configured limit', async () => {
  const { result } = await searchWith('tavily', { results: [] }, {
    args: { query: 'ragtag', max_results: 200 },
    config: searchConfig('tavily', { maxResults: 7 }),
  });
  assert.equal(result.results.length, 0);

  const { captured } = await searchWith('tavily', { results: [] }, {
    args: { query: 'ragtag', max_results: 2 },
    config: searchConfig('tavily', { maxResults: 7 }),
  });
  assert.equal(jsonBody(captured.init).max_results, 2);
});

test('search configuration resolves keys, base URLs and readiness', () => {
  assert.equal(isWebSearchReady({ provider: 'off' }), false);
  assert.equal(isWebSearchReady(searchConfig('tavily')), true);
  assert.equal(isWebSearchReady(searchConfig('searxng')), true);
  assert.equal(
    isWebSearchReady({ ...emptyWebSearch(), provider: 'tavily' }, { env: {} }),
    false,
  );
  assert.equal(
    isWebSearchReady(
      { ...emptyWebSearch(), provider: 'deepseek' },
      { env: { DEEPSEEK_API_KEY: 'env-key' } },
    ),
    true,
  );
  assert.equal(
    searchApiKey(emptyWebSearch(), 'deepseek', {
      env: { DEEPSEEK_API_KEY: 'env-key' },
    }),
    'env-key',
  );
  assert.equal(
    searchBaseUrl(emptyWebSearch(), 'searxng', {
      env: { SEARXNG_URL: 'https://search.local' },
    }),
    'https://search.local',
  );
});

test('missing configuration and HTTP errors produce SearchError', async () => {
  await assert.rejects(
    () => runWebSearch({ provider: 'off' }, { query: 'x' }, { env: {} }),
    error => error instanceof SearchError && /not configured/.test(error.message),
  );

  await assert.rejects(
    () =>
      runWebSearch(
        { ...emptyWebSearch(), provider: 'tavily' },
        { query: 'x' },
        { env: {} },
      ),
    error => error instanceof Error && /No API key/.test(error.message),
  );

  await assert.rejects(
    () =>
      runWebSearch(
        { ...emptyWebSearch(), provider: 'searxng' },
        { query: 'x' },
        { env: {} },
      ),
    error => error instanceof Error && /requires a Base URL/.test(error.message),
  );

  await assert.rejects(
    () =>
      runWebSearch(searchConfig('tavily'), { query: 'x' }, {
        env: {},
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: 'bad key' } }), {
            status: 401,
          }),
      }),
    error => {
      assert.ok(error instanceof SearchError);
      assert.equal(error.status, 401);
      assert.match(error.message, /bad key/);
      return true;
    },
  );

  await assert.rejects(
    () =>
      runWebSearch(searchConfig('tavily'), { query: 'x' }, {
        env: {},
        fetchImpl: async () => new Response('not json', { status: 200 }),
      }),
    error => error instanceof Error && /invalid JSON/.test(error.message),
  );
});

test('empty results and formatted output are stable', async () => {
  const { result } = await searchWith('tavily', { results: [] });
  assert.equal(result.results.length, 0);
  assert.match(formatSearchResults(result), /No results/);

  const formatted = formatSearchResults({
    provider: 'tavily',
    providerName: 'Tavily',
    durationMs: 1,
    query: 'ragtag',
    results: [
      {
        title: 'Example',
        url: 'https://example.com',
        snippet: 'A snippet',
        publishedAt: '2026-01-01',
        source: 'example.com',
      },
    ],
  });
  assert.match(formatted, /Tavily/);
  assert.match(formatted, /https:\/\/example\.com/);
  assert.match(formatted, /Cite the source URLs/);
});
