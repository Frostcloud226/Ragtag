import { PROVIDER_FORMATS } from '../settings/globalConfig.js';

export const ANTHROPIC_VERSION = '2023-06-01';

export const THINKING_BUDGETS = {
  low: 1024,
  medium: 4096,
  high: 8192,
};

export class AIError extends Error {
  constructor(message, { status = null, body = '', providerId = null } = {}) {
    super(message);
    this.name = 'AIError';
    this.status = status;
    this.body = body;
    this.providerId = providerId;
  }
}

export function normalizeBaseUrl(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

export function apiUrl(provider, path) {
  const base = normalizeBaseUrl(provider.baseUrl);

  // Anthropic SDK-style base URLs usually omit /v1 (e.g. Kimi's
  // https://api.moonshot.cn/anthropic), while our stored base may already
  // include it. Normalize both forms to /v1/<path>.
  if (provider.format === PROVIDER_FORMATS.ANTHROPIC) {
    return `${base.endsWith('/v1') ? base : `${base}/v1`}${path}`;
  }

  return `${base}${path}`;
}

export function providerHeaders(provider) {
  const headers = { 'content-type': 'application/json' };

  if (provider.format === PROVIDER_FORMATS.ANTHROPIC) {
    headers['anthropic-version'] = ANTHROPIC_VERSION;
    if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
    return headers;
  }

  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  return headers;
}

export function thinkingBudget(level) {
  return THINKING_BUDGETS[level] ?? 0;
}

export function isReasoningEnabled(provider) {
  return provider.thinking !== 'off' && thinkingBudget(provider.thinking) > 0;
}

function parseBody(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export async function readErrorResponse(response, provider) {
  let body = '';
  try {
    body = await response.text();
  } catch {
    // ignore body read failures
  }

  const parsed = parseBody(body);
  const detail =
    parsed?.error?.message ??
    parsed?.error?.type ??
    parsed?.message ??
    body.slice(0, 500);

  throw new AIError(
    `HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
    {
      status: response.status,
      body,
      providerId: provider?.id ?? null,
    },
  );
}

export function isLocalEndpoint(baseUrl) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(\/|$)/i.test(
    normalizeBaseUrl(baseUrl),
  );
}
