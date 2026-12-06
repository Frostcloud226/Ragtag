import {
  DEFAULT_SEARCH_RESULTS,
  MAX_SEARCH_RESULTS,
  webSearchProviderMeta,
} from '../settings/globalConfig.js';
import { asRecord, firstString } from '../types.js';
import type { Env } from '../types.js';
import type { SearchProviderId } from '../settings/types.js';

type Freshness = 'day' | 'week' | 'month' | 'year';

const FRESHNESS_DAYS: Record<Freshness, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

const BRAVE_FRESHNESS: Record<Freshness, string> = {
  day: 'pd',
  week: 'pw',
  month: 'pm',
  year: 'py',
};

const SERPER_FRESHNESS: Record<Freshness, string> = {
  day: 'qdr:d',
  week: 'qdr:w',
  month: 'qdr:m',
  year: 'qdr:y',
};

const BOCHA_FRESHNESS: Record<Freshness, string> = {
  day: 'oneDay',
  week: 'oneWeek',
  month: 'oneMonth',
  year: 'oneYear',
};

const ZHIPU_FRESHNESS: Record<Freshness, string> = {
  day: 'oneDay',
  week: 'oneWeek',
  month: 'oneMonth',
  year: 'oneYear',
};

function isFreshness(value: unknown): value is Freshness {
  return value === 'day' || value === 'week' || value === 'month' || value === 'year';
}

/** Search configuration as read by the web_search tool (runtime-tolerant). */
export type SearchSettings = {
  provider?: string;
  maxResults?: number;
  apiKeys?: Readonly<Record<string, string | undefined>>;
  baseUrls?: Readonly<Record<string, string | undefined>>;
};

/** One normalized result from a search backend. */
export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
  source: string | null;
}

/** One completed web search, as returned by `runWebSearch`. */
export interface WebSearchResult {
  provider: SearchProviderId;
  providerName: string;
  query: string;
  results: SearchResultItem[];
  durationMs: number;
}

export interface SearchErrorOptions {
  status?: number | null;
  body?: string;
  providerId?: string | null;
}

export class SearchError extends Error {
  readonly status: number | null;
  readonly body: string;
  readonly providerId: string | null;

  constructor(
    message: string,
    { status = null, body = '', providerId = null }: SearchErrorOptions = {},
  ) {
    super(message);
    this.name = 'SearchError';
    this.status = status;
    this.body = body;
    this.providerId = providerId;
  }
}

function joinUrl(base: unknown, path: string): string {
  return `${String(base ?? '').replace(/\/+$/, '')}${path}`;
}

function jsonHeaders(headers: Record<string, string> = {}): Record<string, string> {
  return {
    accept: 'application/json',
    'content-type': 'application/json',
    ...headers,
  };
}

function bearer(apiKey: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}` };
}

function clean(value: unknown, max = 600): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function normalizeResult(raw: unknown): SearchResultItem | null {
  const record = asRecord(raw);
  const rawUrl = record?.url;
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!/^https?:\/\//i.test(url)) return null;

  return {
    title: clean(record?.title, 200) || url,
    url,
    snippet: clean(record?.snippet),
    publishedAt: clean(record?.publishedAt, 40) || null,
    source: clean(record?.source, 80) || null,
  };
}

function collect(rawResults: ReadonlyArray<unknown>): SearchResultItem[] {
  const seen = new Set<string>();
  const results: SearchResultItem[] = [];

  for (const raw of rawResults) {
    const result = normalizeResult(raw);
    if (!result || seen.has(result.url)) continue;

    seen.add(result.url);
    results.push(result);
  }

  return results;
}

/**
 * Read an array payload field into plain records. A missing field is an empty
 * list; anything else that is not an array is rejected the same way the old
 * `.map` call rejected it, so malformed API responses still surface as errors.
 */
function records(value: unknown): Record<string, unknown>[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new TypeError('search results must be an array');
  }

  const entries: Record<string, unknown>[] = [];
  for (const entry of value) {
    const record = asRecord(entry);
    if (record) entries.push(record);
  }

  return entries;
}

function freshnessDays(freshness: Freshness | null): number {
  return freshness ? FRESHNESS_DAYS[freshness] : 0;
}

function sinceDate(freshness: Freshness | null): string {
  const days = freshnessDays(freshness);
  if (!days) return '';

  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function withAfterOperator(query: string, freshness: Freshness | null): string {
  const date = sinceDate(freshness);
  return date ? `${query} after:${date}` : query;
}

function hostOf(url: unknown): string | null {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function searchHttpError(status: number, body: string, providerId: string): SearchError {
  let detail = '';

  try {
    const parsed: unknown = JSON.parse(body);
    const record = asRecord(parsed);
    const error = asRecord(record?.error);
    detail = firstString(error?.message, error?.msg, record?.message, record?.msg);
  } catch {
    detail = body.slice(0, 300);
  }

  return new SearchError(
    `HTTP ${status}${detail ? `: ${detail}` : ''}`,
    { status, body, providerId },
  );
}

interface SearchBuildOptions {
  query: string;
  count: number;
  freshness: Freshness | null;
  apiKey: string;
  baseUrl: string;
}

interface SearchRequest {
  url: string;
  init: RequestInit;
}

interface SearchBackend {
  build(options: SearchBuildOptions): SearchRequest;
  parse(payload: unknown): SearchResultItem[];
}

const BACKENDS: Record<SearchProviderId, SearchBackend> = {
  tavily: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      const body: Record<string, unknown> = {
        query,
        max_results: count,
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
      };

      const days = freshnessDays(freshness);
      if (days) {
        // Tavily only applies `days` to the news topic.
        body.topic = 'news';
        body.days = days;
      }

      return {
        url: joinUrl(baseUrl, '/search'),
        init: {
          method: 'POST',
          headers: jsonHeaders(bearer(apiKey)),
          body: JSON.stringify(body),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.results).map(result => ({
          title: result.title,
          url: result.url,
          snippet: result.content,
          publishedAt: result.published_date,
        })),
      );
    },
  },

  brave: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      const params = new URLSearchParams({
        q: query,
        count: String(count),
        extra_snippets: 'true',
      });

      const freshnessCode = freshness ? BRAVE_FRESHNESS[freshness] : undefined;
      if (freshnessCode) params.set('freshness', freshnessCode);

      return {
        url: `${joinUrl(baseUrl, '/res/v1/web/search')}?${params.toString()}`,
        init: {
          method: 'GET',
          headers: {
            accept: 'application/json',
            'x-subscription-token': apiKey,
          },
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      const web = asRecord(root?.web);
      return collect(
        records(web?.results).map(result => ({
          title: result.title,
          url: result.url,
          snippet: [
            result.description,
            ...(Array.isArray(result.extra_snippets) ? result.extra_snippets : []),
          ]
            .filter(Boolean)
            .join(' '),
          publishedAt: result.page_age ?? result.age,
          source: asRecord(result.profile)?.long_name ?? hostOf(result.url),
        })),
      );
    },
  },

  exa: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      const body: Record<string, unknown> = {
        query,
        type: 'auto',
        numResults: count,
        contents: { text: { maxCharacters: 1000 } },
      };

      const startPublishedDate = sinceDate(freshness);
      if (startPublishedDate) body.startPublishedDate = startPublishedDate;

      return {
        url: joinUrl(baseUrl, '/search'),
        init: {
          method: 'POST',
          headers: jsonHeaders({ 'x-api-key': apiKey }),
          body: JSON.stringify(body),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.results).map(result => ({
          title: result.title,
          url: result.url,
          snippet: result.summary ?? result.text,
          publishedAt: result.publishedDate,
          source: result.author ?? hostOf(result.url),
        })),
      );
    },
  },

  serper: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      const body: Record<string, unknown> = { q: query, num: count };
      const tbs = freshness ? SERPER_FRESHNESS[freshness] : undefined;
      if (tbs) body.tbs = tbs;

      return {
        url: joinUrl(baseUrl, '/search'),
        init: {
          method: 'POST',
          headers: jsonHeaders({ 'x-api-key': apiKey }),
          body: JSON.stringify(body),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.organic).map(result => ({
          title: result.title,
          url: result.link,
          snippet: result.snippet,
          publishedAt: result.date,
          source: hostOf(result.link),
        })),
      );
    },
  },

  bocha: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      return {
        url: joinUrl(baseUrl, '/v1/web-search'),
        init: {
          method: 'POST',
          headers: jsonHeaders(bearer(apiKey)),
          body: JSON.stringify({
            query,
            count,
            freshness: (freshness ? BOCHA_FRESHNESS[freshness] : undefined) ?? 'noLimit',
            summary: true,
          }),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      if (root?.code !== undefined && Number(root.code) !== 200) {
        const message = root.msg ?? 'Bocha search failed';
        throw new SearchError(String(message), {
          body: JSON.stringify(payload) ?? '',
          providerId: 'bocha',
        });
      }

      const data = asRecord(root?.data);
      const webPages = asRecord(data?.webPages);
      return collect(
        records(webPages?.value).map(result => ({
          title: result.name,
          url: result.url,
          snippet: result.summary ?? result.snippet,
          publishedAt: result.datePublished ?? result.dateLastCrawled,
          source: result.siteName,
        })),
      );
    },
  },

  kimi: {
    build({ query, count, apiKey, baseUrl }) {
      return {
        url: joinUrl(baseUrl, '/tools/search'),
        init: {
          method: 'POST',
          headers: jsonHeaders(bearer(apiKey)),
          body: JSON.stringify({
            text_query: query,
            limit: count,
            timeout_seconds: 20,
          }),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.search_results).map(result => ({
          title: result.title,
          url: result.url,
          snippet: result.snippet,
          publishedAt: result.date,
          source: result.site_name,
        })),
      );
    },
  },

  deepseek: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      return {
        url: joinUrl(baseUrl, '/tools/search'),
        init: {
          method: 'POST',
          headers: jsonHeaders(bearer(apiKey)),
          body: JSON.stringify({
            query: withAfterOperator(query, freshness),
            count,
            need_content: false,
          }),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.results).map(result => ({
          title: result.title,
          url: result.url,
          snippet: result.summary ?? result.snippet,
          publishedAt: result.date,
          source: result.site_name,
        })),
      );
    },
  },

  zhipu: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      return {
        url: joinUrl(baseUrl, '/paas/v4/web_search'),
        init: {
          method: 'POST',
          headers: jsonHeaders(bearer(apiKey)),
          body: JSON.stringify({
            search_query: query,
            search_engine: 'search_pro',
            search_intent: false,
            count,
            search_recency_filter: (freshness ? ZHIPU_FRESHNESS[freshness] : undefined) ?? 'noLimit',
            content_size: 'medium',
          }),
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.search_result).map(result => ({
          title: result.title,
          url: result.link,
          snippet: result.content,
          publishedAt: result.publish_date,
          source: result.media,
        })),
      );
    },
  },

  searxng: {
    build({ query, count, freshness, baseUrl }) {
      const params = new URLSearchParams({
        q: query,
        format: 'json',
        categories: 'general',
        safesearch: '1',
      });

      if (freshness) {
        // SearXNG accepts day / month / year, so a week maps to a month to
        // avoid dropping the constraint entirely.
        params.set('time_range', freshness === 'week' ? 'month' : freshness);
      }

      return {
        url: `${joinUrl(baseUrl, '/search')}?${params.toString()}`,
        init: {
          method: 'GET',
          headers: { accept: 'application/json' },
        },
      };
    },
    parse(payload) {
      const root = asRecord(payload);
      return collect(
        records(root?.results).map(result => ({
          title: result.title,
          url: result.url,
          snippet: result.content,
          publishedAt: result.publishedDate,
          source: result.engine,
        })),
      );
    },
  },
};

/** API key stored for a search backend, with environment fallback. */
export function searchApiKey(
  search: SearchSettings | null | undefined,
  providerId: string = search?.provider ?? '',
  { env = process.env }: { env?: Env } = {},
): string {
  const configured = search?.apiKeys?.[providerId];
  if (configured) return configured;

  const meta = webSearchProviderMeta(providerId);
  return (meta?.envKey ? env[meta.envKey] : '') || env.RAGTAG_SEARCH_API_KEY || '';
}

/** Base URL override, then environment URL, then the backend default. */
export function searchBaseUrl(
  search: SearchSettings | null | undefined,
  providerId: string = search?.provider ?? '',
  { env = process.env }: { env?: Env } = {},
): string {
  const meta = webSearchProviderMeta(providerId);
  if (!meta) return '';

  return (
    search?.baseUrls?.[providerId] ||
    (meta.baseUrlEnv ? env[meta.baseUrlEnv] : '') ||
    meta.defaultBaseUrl ||
    ''
  );
}

export function isWebSearchReady(
  search: SearchSettings | null | undefined,
  { env = process.env }: { env?: Env } = {},
): boolean {
  const meta = webSearchProviderMeta(search?.provider ?? '');
  if (!meta) return false;

  if (meta.keyless) return Boolean(searchBaseUrl(search, meta.id, { env }));
  return Boolean(searchApiKey(search, meta.id, { env }));
}

export function buildSearchRequest(
  providerId: string,
  options: SearchBuildOptions,
): SearchRequest | null {
  const meta = webSearchProviderMeta(providerId);
  if (!meta) return null;
  return BACKENDS[meta.id].build(options);
}

function parseResults(providerId: SearchProviderId, payload: unknown): SearchResultItem[] {
  return BACKENDS[providerId].parse(payload);
}

function errorMessage(error: unknown): string {
  const record = asRecord(error);
  const message = record?.message;
  return message === undefined || message === null ? String(error) : String(message);
}

export interface RunWebSearchOptions {
  fetchImpl?: typeof fetch;
  env?: Env;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Run one web search through the configured backend. Throws `SearchError` on
 * configuration, transport, HTTP or payload failures; the tool layer converts
 * that into a model-visible error result.
 */
export async function runWebSearch(
  search: SearchSettings | null | undefined,
  args: Record<string, unknown> = {},
  { fetchImpl = fetch, env = process.env, signal, timeoutMs = 20000 }: RunWebSearchOptions = {},
): Promise<WebSearchResult> {
  const meta = webSearchProviderMeta(search?.provider ?? '');
  if (!meta) {
    throw new SearchError(
      'Web search is not configured. Choose a search provider in /config.',
      { providerId: search?.provider ?? null },
    );
  }

  const query = String(args.query ?? '').trim();
  if (!query) throw new SearchError('Search query is required.', { providerId: meta.id });
  if (query.length > 2000) {
    throw new SearchError('Search query is too long (max 2000 characters).', {
      providerId: meta.id,
    });
  }

  const apiKey = searchApiKey(search, meta.id, { env });
  const baseUrl = searchBaseUrl(search, meta.id, { env });

  if (meta.keyless && !baseUrl) {
    throw new SearchError(
      `${meta.name} requires a Base URL. Set one in /config.`,
      { providerId: meta.id },
    );
  }

  if (!meta.keyless && !apiKey) {
    throw new SearchError(
      `No API key configured for ${meta.name}. Set one in /config or ${meta.envKey}.`,
      { providerId: meta.id },
    );
  }

  const requested = Number(args.max_results);
  const configured = Number(search?.maxResults) || DEFAULT_SEARCH_RESULTS;
  const count = Number.isInteger(requested)
    ? Math.min(MAX_SEARCH_RESULTS, configured, Math.max(1, requested))
    : Math.min(MAX_SEARCH_RESULTS, Math.max(1, configured));

  const freshness = isFreshness(args.freshness) ? args.freshness : null;

  const request = BACKENDS[meta.id].build({
    query,
    count,
    freshness,
    apiKey,
    baseUrl,
  });

  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const startedAt = Date.now();

  let response: Response;
  try {
    response = await fetchImpl(request.url, { ...request.init, signal: combined });
  } catch (error) {
    if (signal?.aborted) throw error;

    const timedOut =
      asRecord(error)?.name === 'AbortError' || asRecord(error)?.name === 'TimeoutError';
    throw new SearchError(
      timedOut
        ? `Search timed out after ${Math.round(timeoutMs / 1000)}s.`
        : `Search request failed: ${errorMessage(error)}`,
      { providerId: meta.id },
    );
  }

  let bodyText = '';
  try {
    bodyText = await response.text();
  } catch {
    bodyText = '';
  }

  if (!response.ok) {
    throw searchHttpError(response.status, bodyText, meta.id);
  }

  let payload: unknown;
  try {
    payload = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    throw new SearchError('Search API returned invalid JSON.', {
      status: response.status,
      body: bodyText.slice(0, 500),
      providerId: meta.id,
    });
  }

  let results: SearchResultItem[];
  try {
    results = parseResults(meta.id, payload).slice(0, count);
  } catch (error) {
    if (error instanceof SearchError) throw error;
    throw new SearchError(`Could not parse ${meta.name} results: ${errorMessage(error)}`, {
      body: bodyText.slice(0, 500),
      providerId: meta.id,
    });
  }

  return {
    provider: meta.id,
    providerName: meta.name,
    query,
    results,
    durationMs: Date.now() - startedAt,
  };
}

/** Model- and terminal-facing text for a completed search. */
export function formatSearchResults(result: WebSearchResult | null | undefined): string {
  const results = result?.results ?? [];
  const noun = results.length === 1 ? 'result' : 'results';
  const lines = [
    `Web search: "${result?.query ?? ''}" (${result?.providerName ?? 'search'}, ${results.length} ${noun})`,
    '',
  ];

  if (results.length === 0) {
    lines.push('No results.');
    return lines.join('\n');
  }

  results.forEach((entry, index) => {
    lines.push(`${index + 1}. ${entry.title}`);
    lines.push(`   ${entry.url}`);

    const meta = [entry.publishedAt, entry.source].filter(Boolean).join(' · ');
    if (meta) lines.push(`   ${meta}`);
    if (entry.snippet) lines.push(`   ${entry.snippet}`);
    lines.push('');
  });

  lines.push('Cite the source URLs above when you use this information.');
  return lines.join('\n');
}
