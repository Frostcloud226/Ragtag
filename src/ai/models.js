import { PROVIDER_FORMATS } from '../settings/globalConfig.js';
import {
  AIError,
  apiUrl,
  providerHeaders,
  readErrorResponse,
} from './providers.js';

function normalizeEntry(entry) {
  if (typeof entry === 'string') return { id: entry, name: entry };
  if (!entry || typeof entry !== 'object') return null;

  const id = typeof entry.id === 'string' ? entry.id : entry.name;
  if (!id) return null;

  return {
    id,
    name: typeof entry.display_name === 'string' ? entry.display_name : id,
  };
}

/** Fetch the provider's model catalog (OpenAI `/models`, Anthropic `/models`). */
export async function fetchProviderModels(
  provider,
  { fetchImpl = fetch, signal } = {},
) {
  const isAnthropic = provider.format === PROVIDER_FORMATS.ANTHROPIC;
  const url = isAnthropic
    ? `${apiUrl(provider, '/models')}?limit=1000`
    : apiUrl(provider, '/models');

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: providerHeaders(provider),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new AIError(`Could not reach ${provider.name}: ${error.message}`, {
      providerId: provider.id,
    });
  }

  if (!response.ok) {
    await readErrorResponse(response, provider);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new AIError(`Invalid JSON from ${provider.name}`, {
      providerId: provider.id,
    });
  }

  const raw = Array.isArray(payload)
    ? payload
    : (payload?.data ?? payload?.models ?? []);
  const entries = Array.isArray(raw) ? raw : [];

  const seen = new Set();
  const models = [];

  for (const entry of entries) {
    const normalized = normalizeEntry(entry);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    models.push({ ...normalized, source: 'remote' });
  }

  models.sort((left, right) => left.id.localeCompare(right.id));
  return models;
}

/** Keep manually added models when a remote catalog is refreshed. */
export function mergeModelLists(remote, existing = []) {
  const seen = new Set();
  const merged = [];

  for (const model of remote) {
    if (!model?.id || seen.has(model.id)) continue;
    seen.add(model.id);
    merged.push({ id: model.id, name: model.name || model.id, source: 'remote' });
  }

  for (const model of existing) {
    if (!model?.id || seen.has(model.id) || model.source !== 'custom') continue;
    seen.add(model.id);
    merged.push({ id: model.id, name: model.name || model.id, source: 'custom' });
  }

  return merged.sort((left, right) => left.id.localeCompare(right.id));
}
