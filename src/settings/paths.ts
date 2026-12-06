import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { Env } from '../types.js';


/** Resolve symlinked project directories so config follows the real location. */
export function canonicalDirectory(directory: string = process.cwd()): string {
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
export function ragtagHome(env: Env = process.env): string {
  if (env.RAGTAG_HOME) return resolve(env.RAGTAG_HOME);
  if (env.OPENCHAT_HOME) return resolve(env.OPENCHAT_HOME);

  const next = join(homedir(), '.ragtag');
  const legacy = join(homedir(), '.openchat');
  return !existsSync(next) && existsSync(legacy) ? legacy : next;
}

/** @deprecated Use ragtagHome(). */
export const openChatHome = ragtagHome;

export function globalConfigPath(env: Env = process.env): string {
  return join(ragtagHome(env), 'config.json');
}

/**
 * Per-user store for one project's conversations. Conversation data must never
 * live inside the repository: agents that read the working tree would treat
 * unrelated chat logs as project context.
 */
export function projectsRoot(env: Env = process.env): string {
  return join(ragtagHome(env), 'projects');
}

/**
 * Stable, human-readable directory name for a project: `<name>-<path hash>`.
 * The hash keeps same-named projects in different locations apart, and the
 * canonical path keeps symlinked checkouts on one store.
 */
export function projectKey(directory: string = process.cwd()): string {
  const canonical = canonicalDirectory(directory);
  const slug =
    basename(canonical)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 40) || 'project';
  const digest = createHash('sha256').update(canonical).digest('hex').slice(0, 10);

  return `${slug}-${digest}`;
}

/** User-owned store for a project: metadata, state and sessions. */
export function projectStoreDirectory(directory: string = process.cwd(), env: Env = process.env): string {
  return join(projectsRoot(env), projectKey(directory));
}

/** `project.json`, recording which absolute path owns this store. */
export function projectMetadataPath(directory: string = process.cwd(), env: Env = process.env): string {
  return join(projectStoreDirectory(directory, env), 'project.json');
}

/** `state.json`, holding per-user state such as the active session id. */
export function projectStatePath(directory: string = process.cwd(), env: Env = process.env): string {
  return join(projectStoreDirectory(directory, env), 'state.json');
}

/** Directory holding one JSONL file per conversation, outside the project. */
export function sessionsDirectory(directory: string = process.cwd(), env: Env = process.env): string {
  return join(projectStoreDirectory(directory, env), 'sessions');
}

export function sessionPath(
  directory: string = process.cwd(),
  id = '',
  env: Env = process.env,
): string {
  return join(sessionsDirectory(directory, env), `${id}.jsonl`);
}

/** Archive for pre-session history files moved out of the project directory. */
export function legacyArchiveDirectory(
  directory: string = process.cwd(),
  env: Env = process.env,
): string {
  return join(projectStoreDirectory(directory, env), 'legacy');
}

/**
 * Project-local data directory: `<project>/.ragtag`. It may only hold
 * project-wide config such as a model override. Existing projects that still
 * have `.openchat` keep using it so settings survive.
 */
export function projectDataDirectory(directory: string = process.cwd()): string {
  const base = canonicalDirectory(directory);
  const next = join(base, '.ragtag');
  const legacy = join(base, '.openchat');
  return !existsSync(next) && existsSync(legacy) ? legacy : next;
}

/** @deprecated Use projectDataDirectory(). */
export const projectOpenChatDirectory = projectDataDirectory;

export function projectConfigPath(directory: string = process.cwd()): string {
  return join(projectDataDirectory(directory), 'config.json');
}

/** Legacy single-conversation history file; only read for migration. */
export function projectHistoryPath(directory: string = process.cwd()): string {
  return join(projectDataDirectory(directory), 'history.jsonl');
}

/** Where conversations used to be stored; only read for migration. */
export function projectLegacySessionsDirectory(directory: string = process.cwd()): string {
  return join(projectDataDirectory(directory), 'sessions');
}

export function projectLegacySessionPath(directory: string = process.cwd(), id = ''): string {
  return join(projectLegacySessionsDirectory(directory), `${id}.jsonl`);
}
