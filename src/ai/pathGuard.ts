import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Path policy for the file tools.
 *
 * `commandGuard` decides where a *command* may reach; this module does the same
 * for `read_file` / `write_file` / `edit_file` / `list_files`, which open paths
 * directly and previously had only an all-or-nothing check. Two things it does
 * that a plain `resolve().startsWith()` cannot:
 *
 * 1. It resolves symlinks before deciding, so a link inside the workspace that
 *    points at `~/.ssh` is judged by where it actually goes.
 * 2. It classifies *why* the path is refused, so the tool layer can turn the
 *    refusal into an approval request (outside the workspace, key material,
 *    overwriting an existing file) instead of a dead end.
 */

/** Why a path needs the user's approval, mirroring `ApprovalKind`. */
export type PathEscalationKind = 'workspace' | 'high-risk' | 'destructive';

export interface PathDecision {
  /** Absolute path, with symlinks resolved where the target exists. */
  target: string;
  /** True when `target` lies outside the workspace root. */
  outside: boolean;
  /** True when the target leads to credentials rather than project data. */
  secret: boolean;
  /** True when the target already exists (a write would overwrite it). */
  exists: boolean;
}

/** A refusal that the tool layer may escalate into an approval request. */
export class PathOutsideError extends Error {
  readonly decision: PathDecision;
  readonly kind: PathEscalationKind;
  readonly detail: string;
  readonly hint: string;

  constructor(decision: PathDecision, kind: PathEscalationKind, detail: string, hint = '') {
    super(detail);
    this.name = 'PathOutsideError';
    this.decision = decision;
    this.kind = kind;
    this.detail = detail;
    this.hint = hint;
  }
}

/**
 * Credential material. These files are worth a prompt even when they sit
 * inside the workspace, because the cost of leaking one is not comparable to
 * the cost of one extra keystroke.
 */
const SECRET_BASENAMES = new Set([
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ecdsa_sk', 'id_ed25519_sk',
  '.netrc', '.pgpass', '.git-credentials', '.htpasswd',
]);

const SECRET_DIRECTORIES = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker']);

/**
 * Resolve `value` against `root` the way the filesystem will: symlinks are
 * followed for the part of the path that exists, and the non-existent tail is
 * kept as written. `write_file` creates missing parents, so the lexically
 * resolved tail is the best answer available before the write happens.
 */
function realpathLoose(target: string): string {
  let current = target;
  const tail: string[] = [];

  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length ? join(real, ...tail.slice().reverse()) : real;
    } catch {
      const parent = dirname(current);
      if (parent === current) return target;
      tail.push(basename(current));
      current = parent;
    }
  }
}

function isSecretPath(target: string): boolean {
  if (SECRET_BASENAMES.has(basename(target))) return true;
  return target.split(sep).some(segment => SECRET_DIRECTORIES.has(segment));
}

/**
 * Decide what a path argument means, without refusing anything yet.
 *
 * Containment is checked against the real location of both the root and the
 * target, so a symlinked workspace (macOS `/tmp` → `/private/tmp`) behaves the
 * same as a plain directory.
 */
export function decidePath(root: string, value: string): PathDecision {
  const base = realpathLoose(resolve(root));
  const target = realpathLoose(resolve(root, value || '.'));
  const outside =
    base === sep ? false : target !== base && !target.startsWith(`${base}${sep}`);

  let exists = false;
  try {
    realpathSync(target);
    exists = true;
  } catch {
    exists = false;
  }

  return { target, outside, secret: isSecretPath(target), exists };
}

/**
 * Resolve a path for a file tool, throwing `PathOutsideError` when the caller
 * must ask the user first. `mode` decides which escalation label applies.
 */
export function guardPath(
  root: string,
  value: string,
  mode: 'read' | 'write',
): PathDecision {
  const decision = decidePath(root, value);
  const { target, outside, secret, exists } = decision;

  if (secret) {
    throw new PathOutsideError(
      decision,
      'high-risk',
      `refusing to touch credential material: ${target}`,
      'Credential files are not project data. Point at the key you actually need, or copy it into the workspace deliberately.',
    );
  }

  if (!outside) return decision;

  if (mode === 'write' && exists) {
    throw new PathOutsideError(
      decision,
      'destructive',
      `overwrites an existing file outside the workspace: ${target}`,
      'Use a path inside the working directory, or approve this overwrite for one write.',
    );
  }

  throw new PathOutsideError(
    decision,
    'workspace',
    `path escapes the workspace: ${target}`,
    'Use a path inside the working directory.',
  );
}

/**
 * How a resolved path should be shown to the user and the model: relative when
 * it is inside the workspace, absolute when it is not (a `../..` chain tells
 * the reader nothing about where the write really lands).
 */
export function displayPath(root: string, target: string): string {
  const rel = relative(resolve(root), target);
  if (!rel) return '.';
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return target;
  return rel;
}
