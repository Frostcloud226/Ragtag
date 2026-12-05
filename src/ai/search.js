import {
  DEFAULT_SEARCH_RESULTS,
  MAX_SEARCH_RESULTS,
  webSearchProviderMeta,
} from '../settings/globalConfig.js';

const FRESHNESS_DAYS = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

const BRAVE_FRESHNESS = {
  day: 'pd',
  week: 'pw',
  month: 'pm',
  year: 'py',
};

const SERPER_FRESHNESS = {
  day: 'qdr:d',
  week: 'qdr:w',
  month: 'qdr:m',
  year: 'qdr:y',
};

const BOCHA_FRESHNESS = {
  day: 'oneDay',
  week: 'oneWeek',
  month: 'oneMonth',
  year: 'oneYear',
};

const ZHIPU_FRESHNESS = {
  day: 'oneDay',
  week: 'oneWeek',
  month: 'oneMonth',
  year: 'oneYear',
};

export class SearchError extends Error {
  constructor(message, { status = null, body = '', providerId = null } = {}) {
    super(message);
    this.name = 'SearchError';
    this.status = status;
    this.body = body;
    this.providerId = providerId;
  }
}

function joinUrl(base, path) {
  return `${String(base ?? '').replace(/\/+$/, '')}${path}`;
}

function jsonHeaders(headers = {}) {
  return {
    accept: 'application/json',
    'content-type': 'application/json',
    ...headers,
  };
}

function bearer(apiKey) {
  return { authorization: `Bearer ${apiKey}` };
}

function clean(value, max = 600) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function normalizeResult(raw) {
  const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
  if (!/^https?:\/\//i.test(url)) return null;

  return {
    title: clean(raw.title, 200) || url,
    url,
    snippet: clean(raw.snippet),
    publishedAt: clean(raw.publishedAt, 40) || null,
    source: clean(raw.source, 80) || null,
  };
}

function collect(rawResults) {
  const seen = new Set();
  const results = [];

  for (const raw of rawResults ?? []) {
    const result = normalizeResult(raw);
    if (!result || seen.has(result.url)) continue;

    seen.add(result.url);
    results.push(result);
  }

  return results;
}

function freshnessDays(freshness) {
  return FRESHNESS_DAYS[freshness] ?? 0;
}

function sinceDate(freshness) {
  const days = freshnessDays(freshness);
  if (!days) return '';

  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function withAfterOperator(query, freshness) {
  const date = sinceDate(freshness);
  return date ? `${query} after:${date}` : query;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function searchHttpError(status, body, providerId) {
  let detail = '';

  try {
    const parsed = JSON.parse(body);
    detail =
      parsed?.error?.message ??
      parsed?.error?.msg ??
      parsed?.message ??
      parsed?.msg ??
      '';
  } catch {
    detail = body.slice(0, 300);
  }

  return new SearchError(
    `HTTP ${status}${detail ? `: ${detail}` : ''}`,
    { status, body, providerId },
  );
}

const BACKENDS = {
  tavily: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      const body = {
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
      return collect(
        (payload?.results ?? []).map(result => ({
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

      const freshnessCode = BRAVE_FRESHNESS[freshness];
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
      return collect(
        (payload?.web?.results ?? []).map(result => ({
          title: result.title,
          url: result.url,
          snippet: [result.description, ...(result.extra_snippets ?? [])]
            .filter(Boolean)
            .join(' '),
          publishedAt: result.page_age ?? result.age,
          source: result.profile?.long_name ?? hostOf(result.url),
        })),
      );
    },
  },

  exa: {
    build({ query, count, freshness, apiKey, baseUrl }) {
      const body = {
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
      return collect(
        (payload?.results ?? []).map(result => ({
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
      const body = { q: query, num: count };
      const tbs = SERPER_FRESHNESS[freshness];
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
      return collect(
        (payload?.organic ?? []).map(result => ({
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
            freshness: BOCHA_FRESHNESS[freshness] ?? 'noLimit',
            summary: true,
          }),
        },
      };
    },
    parse(payload) {
      if (payload?.code !== undefined && Number(payload.code) !== 200) {
        throw new SearchError(payload.msg ?? 'Bocha search failed', {
          body: JSON.stringify(payload),
          providerId: 'bocha',
        });
      }

      return collect(
        (payload?.data?.webPages?.value ?? []).map(result => ({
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
      return collect(
        (payload?.search_results ?? []).map(result => ({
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
      return collect(
        (payload?.results ?? []).map(result => ({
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
            search_recency_filter: ZHIPU_FRESHNESS[freshness] ?? 'noLimit',
            content_size: 'medium',
          }),
        },
      };
    },
    parse(payload) {
      return collect(
        (payload?.search_result ?? []).map(result => ({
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
      return collect(
        (payload?.results ?? []).map(result => ({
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
export function searchApiKey(search, providerId = search?.provider, { env = process.env } = {}) {
  const configured = search?.apiKeys?.[providerId];
  if (configured) return configured;

  const meta = webSearchProviderMeta(providerId);
  return (meta?.envKey ? env[meta.envKey] : '') || env.RAGTAG_SEARCH_API_KEY || '';
}

/** Base URL override, then environment URL, then the backend default. */
export function searchBaseUrl(search, providerId = search?.provider, { env = process.env } = {}) {
  const meta = webSearchProviderMeta(providerId);
  if (!meta) return '';

  return (
    search?.baseUrls?.[providerId] ||
    (meta.baseUrlEnv ? env[meta.baseUrlEnv] : '') ||
    meta.defaultBaseUrl ||
    ''
  );
}

export function isWebSearchReady(search, { env = process.env } = {}) {
  const meta = webSearchProviderMeta(search?.provider);
  if (!meta) return false;

  if (meta.keyless) return Boolean(searchBaseUrl(search, meta.id, { env }));
  return Boolean(searchApiKey(search, meta.id, { env }));
}

export function buildSearchRequest(providerId, options) {
  return BACKENDS[providerId]?.build(options) ?? null;
}

function parseResults(providerId, payload) {
  return BACKENDS[providerId].parse(payload);
}

/**
 * Run one web search through the configured backend. Throws `SearchError` on
 * configuration, transport, HTTP or payload failures; the tool layer converts
 * that into a model-visible error result.
 */
export async function runWebSearch(
  search,
  args = {},
  { fetchImpl = fetch, env = process.env, signal, timeoutMs = 20000 } = {},
) {
  const meta = webSearchProviderMeta(search?.provider);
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

  const freshness = ['day', 'week', 'month', 'year'].includes(args.freshness)
    ? args.freshness
    : null;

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

  let response;
  try {
    response = await fetchImpl(request.url, { ...request.init, signal: combined });
  } catch (error) {
    if (signal?.aborted) throw error;

    const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError';
    throw new SearchError(
      timedOut
        ? `Search timed out after ${Math.round(timeoutMs / 1000)}s.`
        : `Search request failed: ${error?.message ?? error}`,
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

  let payload;
  try {
    payload = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    throw new SearchError('Search API returned invalid JSON.', {
      status: response.status,
      body: bodyText.slice(0, 500),
      providerId: meta.id,
    });
  }

  let results;
  try {
    results = parseResults(meta.id, payload).slice(0, count);
  } catch (error) {
    if (error instanceof SearchError) throw error;
    throw new SearchError(`Could not parse ${meta.name} results: ${error.message}`, {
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
export function formatSearchResults(result) {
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
