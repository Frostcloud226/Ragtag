import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** Resolve symlinked project directories so config follows the real location. */
export function canonicalDirectory(directory = process.cwd()) {
  try {
    return realpathSync(directory);
  } catch {
    return resolve(directory);
  }
}

/**
 * Global config directory: `~/.ragtag`, overridable with RAGTAG_HOME.
 * OPENCHAT_HOME and an existing `~/.openchat` are honored for compatibility
 * with installations created before the rename.
 */
export function ragtagHome(env = process.env) {
  if (env.RAGTAG_HOME) return resolve(env.RAGTAG_HOME);
  if (env.OPENCHAT_HOME) return resolve(env.OPENCHAT_HOME);

  const next = join(homedir(), '.ragtag');
  const legacy = join(homedir(), '.openchat');
  return !existsSync(next) && existsSync(legacy) ? legacy : next;
}

/** @deprecated Use ragtagHome(). */
export const openChatHome = ragtagHome;

export function globalConfigPath(env = process.env) {
  return join(ragtagHome(env), 'config.json');
}

/**
 * Project-local data directory: `<project>/.ragtag`. Existing projects that
 * still have `.openchat` keep using it so history and settings survive.
 */
export function projectDataDirectory(directory = process.cwd()) {
  const base = canonicalDirectory(directory);
  const next = join(base, '.ragtag');
  const legacy = join(base, '.openchat');
  return !existsSync(next) && existsSync(legacy) ? legacy : next;
}

/** @deprecated Use projectDataDirectory(). */
export const projectOpenChatDirectory = projectDataDirectory;

export function projectConfigPath(directory = process.cwd()) {
  return join(projectDataDirectory(directory), 'config.json');
}

/** Legacy single-conversation history file; only read for migration. */
export function projectHistoryPath(directory = process.cwd()) {
  return join(projectDataDirectory(directory), 'history.jsonl');
}

/** Directory holding one JSONL file per conversation. */
export function projectSessionsDirectory(directory = process.cwd()) {
  return join(projectDataDirectory(directory), 'sessions');
}

export function projectSessionPath(directory = process.cwd(), id = '') {
  return join(projectSessionsDirectory(directory), `${id}.jsonl`);
}
