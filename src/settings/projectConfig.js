import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { projectConfigPath, projectDataDirectory, projectHistoryPath } from './paths.js';

export const PROJECT_CONFIG_VERSION = 1;

export function emptyProjectConfig() {
  return {
    version: PROJECT_CONFIG_VERSION,
    model: null,
    createdAt: null,
    updatedAt: null,
  };
}

export function loadProjectConfig(directory = process.cwd()) {
  try {
    const parsed = JSON.parse(readFileSync(projectConfigPath(directory), 'utf8'));

    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    return {
      version: PROJECT_CONFIG_VERSION,
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : null,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return null;
  }
}

function writeProjectConfig(directory, config) {
  writeFileSync(projectConfigPath(directory), `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

/**
 * Set or clear the project-level model override. Passing null / an empty
 * string inherits the global default model.
 */
export function setProjectModel(directory = process.cwd(), model) {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  const override = typeof model === 'string' && model.trim() ? model.trim() : null;
  const config = {
    ...ensured.config,
    model: override,
    updatedAt: new Date().toISOString(),
  };

  try {
    writeProjectConfig(directory, config);
    return { ok: true, config };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Create `<project>/.ragtag` with its project config and an empty history
 * file. Existing files are never overwritten.
 */
export function ensureProject(directory = process.cwd()) {
  try {
    const dataDirectory = projectDataDirectory(directory);
    mkdirSync(dataDirectory, { recursive: true });

    let config = loadProjectConfig(directory);
    let created = false;

    if (!config) {
      const now = new Date().toISOString();
      config = {
        version: PROJECT_CONFIG_VERSION,
        model: null,
        createdAt: now,
        updatedAt: now,
      };
      writeProjectConfig(directory, config);
      created = true;
    }

    const ignoreFile = join(dataDirectory, '.gitignore');
    if (!existsSync(ignoreFile)) {
      // Chat history stays local; config.json can be committed if desired.
      writeFileSync(ignoreFile, 'history.jsonl\n', 'utf8');
    }

    const historyFile = projectHistoryPath(directory);
    if (!existsSync(historyFile)) {
      writeFileSync(historyFile, '', { encoding: 'utf8', mode: 0o600 });
    }

    return { ok: true, directory: dataDirectory, config, created };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Clear the project chat history. */
export function clearHistory(directory = process.cwd()) {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    writeFileSync(projectHistoryPath(directory), '', { encoding: 'utf8', mode: 0o600 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Append one JSON line to `<project>/.ragtag/history.jsonl`. */
export function appendHistoryEntry(directory = process.cwd(), entry) {
  const ensured = ensureProject(directory);
  if (!ensured.ok) return ensured;

  try {
    const record = { at: new Date().toISOString(), ...entry };
    appendFileSync(projectHistoryPath(directory), `${JSON.stringify(record)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });

    return { ok: true, entry: record };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Read the most recent history entries. Invalid lines are skipped. */
export function readHistory(directory = process.cwd(), { limit = 100 } = {}) {
  try {
    const entries = readFileSync(projectHistoryPath(directory), 'utf8')
      .split('\n')
      .filter(line => line.trim())
      .flatMap(line => {
        try {
          const entry = JSON.parse(line);
          return entry && typeof entry === 'object' ? [entry] : [];
        } catch {
          return [];
        }
      });

    return {
      ok: true,
      entries: limit > 0 ? entries.slice(-limit) : entries,
    };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { ok: true, entries: [] };
    }

    return { ok: false, error, entries: [] };
  }
}
