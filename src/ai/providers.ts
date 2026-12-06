import { PROVIDER_FORMATS } from '../settings/globalConfig.js';
import { asRecord, firstString } from '../types.js';
import type { Provider } from '../types.js';

export const ANTHROPIC_VERSION = '2023-06-01';

export const THINKING_BUDGETS: Record<string, number> = {
  low: 1024,
  medium: 4096,
  high: 8192,
};

export interface AIErrorOptions {
  status?: number | null;
  body?: string;
  providerId?: string | null;
}

export class AIError extends Error {
  readonly status: number | null;
  readonly body: string;
  readonly providerId: string | null;

  constructor(message: string, { status = null, body = '', providerId = null }: AIErrorOptions = {}) {
    super(message);
    this.name = 'AIError';
    this.status = status;
    this.body = body;
    this.providerId = providerId;
  }
}

/** The parts of a `Response` this module reads. */
export interface ErrorResponseLike {
  status: number;
  text(): Promise<string>;
}

export function normalizeBaseUrl(value: unknown): string {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

type UrlProvider = Pick<Provider, 'baseUrl' | 'format'>;
type HeaderProvider = Pick<Provider, 'format' | 'apiKey'>;

export function apiUrl(provider: UrlProvider, path: string): string {
  const base = normalizeBaseUrl(provider.baseUrl);

  // Anthropic SDK-style base URLs usually omit /v1 (e.g. Kimi's
  // https://api.moonshot.cn/anthropic), while our stored base may already
  // include it. Normalize both forms to /v1/<path>.
  if (provider.format === PROVIDER_FORMATS.ANTHROPIC) {
    return `${base.endsWith('/v1') ? base : `${base}/v1`}${path}`;
  }

  return `${base}${path}`;
}

export function providerHeaders(provider: HeaderProvider): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };

  if (provider.format === PROVIDER_FORMATS.ANTHROPIC) {
    headers['anthropic-version'] = ANTHROPIC_VERSION;
    if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
    return headers;
  }

  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  return headers;
}

export function thinkingBudget(level: string | undefined): number {
  return level ? (THINKING_BUDGETS[level] ?? 0) : 0;
}

export function isReasoningEnabled(provider: Pick<Provider, 'thinking'>): boolean {
  return provider.thinking !== 'off' && thinkingBudget(provider.thinking) > 0;
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/**
 * Read a failed HTTP response and throw an `AIError` with the provider's own
 * message. Always throws; declared `never` so callers can rely on it.
 */
export async function readErrorResponse(
  response: ErrorResponseLike,
  provider?: Pick<Provider, 'id'> | null,
): Promise<never> {
  let body = '';
  try {
    body = await response.text();
  } catch {
    // Ignore body read failures: the status code is still useful.
  }

  const parsed = asRecord(parseBody(body));
  const errorInfo = asRecord(parsed?.error);
  const detail = firstString(
    errorInfo?.message,
    errorInfo?.type,
    parsed?.message,
    body.slice(0, 500),
  );

  throw new AIError(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`, {
    status: response.status,
    body,
    providerId: provider?.id ?? null,
  });
}

export function isLocalEndpoint(baseUrl: unknown): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(\/|$)/i.test(
    normalizeBaseUrl(baseUrl),
  );
}
