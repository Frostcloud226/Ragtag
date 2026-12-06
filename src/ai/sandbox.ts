import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Env } from '../types.js';

/**
 * Bridge to the `ragtag-sandbox` Rust launcher (crates/ragtag-sandbox).
 *
 * `commandGuard` decides what a command may do; this module decides *how* it
 * is contained. On Linux the launcher applies a Landlock ruleset and execs the
 * program, so the whole process tree — not just the argv we parsed — is kept
 * inside the workspace. Everywhere else the launcher reports "cannot enforce"
 * and we fall back to the JavaScript checks, with a warning attached to the
 * tool result.
 */

/** The launcher exits with this when it cannot enforce the policy. */
export const SANDBOX_UNAVAILABLE_EXIT = 125;

export type SandboxMode = 'off' | 'auto' | 'required';


/** The subset of a command plan this module needs to rewrite. */
export interface SandboxablePlan {
  file: string;
  args: string[];
  cwd: string;
  env: Env;
}

export interface SandboxCapability {
  mode: SandboxMode;
  network: boolean;
  binary: string | null;
  available: boolean;
  detail: string;
}

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const MODES = new Set<SandboxMode>(['off', 'auto', 'required']);

/** `off` disables the launcher, `required` refuses to run without it. */
export function sandboxMode(env: Env = process.env): SandboxMode {
  const raw = String(env.RAGTAG_SANDBOX ?? 'auto').toLowerCase();
  return MODES.has(raw as SandboxMode) ? (raw as SandboxMode) : 'auto';
}

/** Network is denied unless the user opts in for the whole session. */
export function sandboxNetworkEnabled(env: Env = process.env): boolean {
  return /^(1|true|yes|on)$/i.test(String(env.RAGTAG_SANDBOX_NETWORK ?? ''));
}

/**
 * Locate the launcher. `RAGTAG_SANDBOX_BIN` wins (tests, packagers), then the
 * local cargo output. Published builds will also look in the platform package.
 */
export function resolveSandboxBinary(env: Env = process.env): string | null {
  if (process.platform !== 'linux') return null;

  const override = env.RAGTAG_SANDBOX_BIN;
  if (override) return existsSync(override) ? override : null;

  const candidates = [
    join(REPO_ROOT, 'target', 'release', 'ragtag-sandbox'),
    join(REPO_ROOT, 'target', 'debug', 'ragtag-sandbox'),
  ];

  return candidates.find(candidate => existsSync(candidate)) ?? null;
}

interface CheckResult {
  ok: boolean;
  detail: string;
}

const checked = new Map<string, CheckResult>();

/**
 * Whether the launcher exists *and* this kernel can enforce Landlock.
 * `check` is a one-off subprocess, so the answer is cached per binary.
 */
export function sandboxCapability(env: Env = process.env): SandboxCapability {
  const mode = sandboxMode(env);
  const network = sandboxNetworkEnabled(env);
  const binary = mode === 'off' ? null : resolveSandboxBinary(env);

  if (!binary) {
    return {
      mode,
      network,
      binary: null,
      available: false,
      detail:
        process.platform === 'linux'
          ? 'ragtag-sandbox binary not found (run `npm run build:sandbox`)'
          : `the OS sandbox is Linux-only, this is ${process.platform}`,
    };
  }

  if (!checked.has(binary)) {
    const result = spawnSync(binary, ['check'], { encoding: 'utf8', timeout: 5000 });
    checked.set(binary, {
      ok: result.status === 0,
      detail:
        result.status === 0
          ? result.stdout.trim() || 'landlock available'
          : (result.stderr || result.error?.message || 'landlock check failed').trim(),
    });
  }

  const { ok, detail } = checked.get(binary) as CheckResult;
  return { mode, network, binary, available: ok, detail };
}

let temporaryRoot: string | null = null;

/**
 * One private temp directory per Ragtag process. Commands get it as TMPDIR and
 * the launcher allows writes there, so `/tmp` as a whole stays denied.
 */
export function sandboxTempDirectory(): string {
  if (temporaryRoot) return temporaryRoot;

  temporaryRoot = mkdtempSync(join(tmpdir(), 'ragtag-sandbox-'));
  process.once('exit', () => {
    try {
      rmSync(temporaryRoot as string, { recursive: true, force: true });
    } catch {
      // Nothing useful to do while exiting.
    }
  });

  return temporaryRoot;
}

/**
 * Extra read-only paths the child may need. The Node installation that runs
 * Ragtag is an obvious one (nvm/volta live under $HOME, which is denied);
 * `RAGTAG_SANDBOX_READ` adds toolchains such as ~/.cargo with a path list.
 */
export function sandboxReadPaths(env: Env = process.env): string[] {
  const paths = new Set<string>();

  const executable = process.execPath;
  for (const candidate of [dirname(executable), dirname(dirname(executable))]) {
    if (candidate && candidate !== '/' && existsSync(candidate)) paths.add(candidate);
  }

  const extra = String(env.RAGTAG_SANDBOX_READ ?? '');
  for (const entry of extra.split(delimiter)) {
    if (entry && existsSync(entry)) paths.add(entry);
  }

  return [...paths];
}

/**
 * Commands that will certainly try to reach the network. Blocking them here —
 * instead of letting `connect` fail with EACCES — gives the user an actionable
 * message, because the model cannot lift the sandbox itself.
 */
const NETWORK_COMMANDS = new Map<string, string[]>([
  ['npm', ['install', 'i', 'ci', 'add', 'update', 'upgrade', 'publish', 'view', 'audit', 'outdated']],
  ['pnpm', ['install', 'i', 'add', 'update', 'upgrade', 'publish']],
  ['yarn', ['install', 'add', 'upgrade', 'publish']],
  ['bun', ['install', 'add', 'update', 'upgrade', 'publish']],
  ['npx', []],
  ['pip', ['install', 'download', 'wheel']],
  ['pip3', ['install', 'download', 'wheel']],
  ['go', ['get', 'install', 'mod']],
  ['cargo', ['install', 'publish', 'update']],
  ['gem', ['install', 'update']],
  ['gh', []],
]);

const NETWORK_GIT_SUBCOMMANDS = new Set([
  'clone',
  'fetch',
  'pull',
  'push',
  'ls-remote',
  'submodule',
]);

export function commandNeedsNetwork(name: string, argv: readonly string[] = []): boolean {
  if (name === 'git') {
    return argv.slice(1).some(token => NETWORK_GIT_SUBCOMMANDS.has(token));
  }

  const subcommands = NETWORK_COMMANDS.get(name);
  if (!subcommands) return false;
  if (subcommands.length === 0) return true;

  return argv.slice(1).some(token => subcommands.includes(token));
}

/**
 * Wrap an already-validated plan in the launcher. The returned plan is what
 * `execFile` runs: the launcher, with the original program as its tail.
 */
export function applySandbox<T extends SandboxablePlan>(
  plan: T,
  { root, cwd, env = process.env }: { root: string; cwd: string; env?: Env },
): T & { sandboxed: boolean; sandboxDetail: string } {
  const status = sandboxCapability(env);

  if (!status.available) {
    return { ...plan, sandboxed: false, sandboxDetail: status.detail };
  }

  const temporary = sandboxTempDirectory();
  const args = ['run', '--root', root, '--cwd', cwd, '--tmp', temporary];

  if (status.network) args.push('--network');
  for (const path of sandboxReadPaths(env)) args.push('--read', path);

  args.push('--', plan.file, ...plan.args);

  return {
    ...plan,
    file: status.binary as string,
    args,
    env: { ...plan.env, TMPDIR: temporary, TMP: temporary, TEMP: temporary },
    sandboxed: true,
    sandboxDetail: status.detail,
  };
}
