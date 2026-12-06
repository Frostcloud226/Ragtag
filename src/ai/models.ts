import { PROVIDER_FORMATS } from '../settings/globalConfig.js';
import { asRecord, firstString } from '../types.js';
import type { ModelEntry, Provider } from '../types.js';
import { AIError, apiUrl, providerHeaders, readErrorResponse } from './providers.js';

interface NormalizedEntry {
  id: string;
  name: string;
}

function normalizeEntry(entry: unknown): NormalizedEntry | null {
  if (typeof entry === 'string') return { id: entry, name: entry };

  const record = asRecord(entry);
  if (!record) return null;

  const id = firstString(record.id, record.name);
  if (!id) return null;

  return {
    id,
    name: typeof record.display_name === 'string' ? record.display_name : id,
  };
}

export interface FetchModelsOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/** Fetch the provider's model catalog (OpenAI `/models`, Anthropic `/models`). */
export async function fetchProviderModels(
  provider: Provider,
  { fetchImpl = fetch, signal }: FetchModelsOptions = {},
): Promise<ModelEntry[]> {
  const isAnthropic = provider.format === PROVIDER_FORMATS.ANTHROPIC;
  const url = isAnthropic
    ? `${apiUrl(provider, '/models')}?limit=1000`
    : apiUrl(provider, '/models');

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: providerHeaders(provider),
      signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new AIError(`Could not reach ${provider.name}: ${message}`, {
      providerId: provider.id,
    });
  }

  if (!response.ok) {
    await readErrorResponse(response, provider);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AIError(`Invalid JSON from ${provider.name}`, {
      providerId: provider.id,
    });
  }

  const record = asRecord(payload);
  const raw = Array.isArray(payload) ? payload : (record?.data ?? record?.models ?? []);
  const entries: unknown[] = Array.isArray(raw) ? raw : [];

  const seen = new Set<string>();
  const models: ModelEntry[] = [];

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
export function mergeModelLists(remote: ModelEntry[], existing: ModelEntry[] = []): ModelEntry[] {
  const seen = new Set<string>();
  const merged: ModelEntry[] = [];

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
