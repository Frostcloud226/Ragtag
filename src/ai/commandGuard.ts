import { isAbsolute, resolve, sep } from 'node:path';
import type { Env } from '../types.js';
import {
  applySandbox,
  commandNeedsNetwork,
  sandboxCapability,
} from './sandbox.js';
import type { SandboxablePlan } from './sandbox.js';
import type { ApprovalKind } from './approval.js';

/**
 * Command policy for the `run_command` tool.
 *
 * Two very different execution modes:
 *
 * - `full` permission keeps the old behaviour: the raw string goes through a
 *   shell (`sh -c`), so pipes, redirects and globs work.
 * - `workspace` permission (and any confined variant) never runs a shell. The
 *   command is tokenised into an argv array and handed to `execFile`, so
 *   `;`, `&&`, `|`, `>`, `$(...)`, backticks and globs are data, not syntax.
 *   Every argument is then checked against the workspace root.
 *
 * This is a confinement layer, not a sandbox: a program that is executed can
 * still do whatever the current OS user can do (read `~/.ssh`, spawn anything
 * itself). It stops accidental and casual boundary crossings, and it strips
 * secrets from the child environment, but it cannot contain hostile code.
 */

const MAX_COMMAND_LENGTH = 4000;
const MAX_WRAPPER_DEPTH = 8;

/** Policy limit the user is allowed to override for a single command. */
export interface CommandEscalation {
  kind: ApprovalKind;
  detail: string;
}

export class CommandRejected extends Error {
  readonly reason: string;
  readonly hint: string;
  /**
   * Present when the rejection is an approval boundary (leaving the workspace,
   * a high-risk program, network or shell syntax) rather than malformed input.
   * The tool layer turns it into an approval request; `planCommand` on its own
   * still throws, so callers that do not ask the user stay safe by default.
   */
  readonly escalation: CommandEscalation | null;

  constructor(
    reason: string,
    hint = '',
    escalation: CommandEscalation | null = null,
  ) {
    super(reason);
    this.name = 'CommandRejected';
    this.reason = reason;
    this.hint = hint;
    this.escalation = escalation;
  }
}

const FULL_ACCESS_HINT =
  'Switch this directory to full access in /mode if you really need it.';

// Characters a shell would treat as syntax. Rejecting them keeps `run_command`
// from being an accidental shell-injection primitive, and gives the model a
// clear error instead of a literal argument it did not expect.
const SHELL_SYNTAX = new Set([';', '&', '|', '<', '>', '`', '$', '(', ')', '{', '}', '\n', '\r']);

/**
 * Characters a backslash is allowed to escape. Everything else keeps its
 * backslash literally, which is what makes `C:\Users\dev` tokenise as one
 * value instead of collapsing into `C:Usersdev`.
 */
function isEscapable(char: string | undefined): boolean {
  if (!char) return false;
  return (
    /\s/.test(char) ||
    char === '\\' ||
    char === "'" ||
    char === '"' ||
    char === '*' ||
    char === '?' ||
    SHELL_SYNTAX.has(char)
  );
}

/**
 * Split a command string into an argv array without invoking a shell.
 *
 * Supports single quotes, double quotes and backslash escapes. Anything the
 * shell would expand (variables, command substitution, globs) is rejected
 * rather than silently passed through as a literal.
 */
export function tokenizeCommand(command: unknown): string[] {
  if (typeof command !== 'string' || !command.trim()) {
    throw new CommandRejected('command must not be empty');
  }

  if (command.length > MAX_COMMAND_LENGTH) {
    throw new CommandRejected(`command is longer than ${MAX_COMMAND_LENGTH} characters`);
  }

  if (command.includes('\0')) {
    throw new CommandRejected('command contains a NUL byte');
  }

  const argv: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: string | null = null;

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];

    if (quote) {
      if (char === quote) {
        quote = null;
        continue;
      }

      if (quote === '"' && (char === '$' || char === '`')) {
        const reason = `shell expansion (${char}) is not supported in workspace mode`;
        throw new CommandRejected(
          reason,
          'Pass the value literally, or ask the user to approve this command.',
          { kind: 'shell', detail: reason },
        );
      }

      if (quote === '"' && char === '\\' && index + 1 < command.length) {
        const next = command[index + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next;
          index += 1;
          continue;
        }
      }

      current += char;
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      hasToken = true;
      continue;
    }

    if (char === '\\') {
      if (index + 1 >= command.length) {
        throw new CommandRejected('command ends with a dangling backslash');
      }

      const next = command[index + 1];

      // Only treat the backslash as an escape when it protects a character a
      // shell would otherwise interpret. Anything else stays literal so that
      // Windows-style paths (`C:\dir\file`) survive tokenising and remain
      // recognisable to the path check below.
      if (isEscapable(next)) {
        current += next;
        index += 1;
      } else {
        current += '\\';
      }

      hasToken = true;
      continue;
    }

    if (/\s/.test(char)) {
      if (hasToken) {
        argv.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    if (SHELL_SYNTAX.has(char)) {
      const reason = `shell syntax "${char}" is not supported in workspace mode`;
      throw new CommandRejected(
        reason,
        'Run one command with explicit arguments, or ask the user to approve this command for pipes and redirects.',
        { kind: 'shell', detail: reason },
      );
    }

    if (char === '*' || char === '?') {
      const reason = `shell globbing "${char}" is not supported in workspace mode`;
      throw new CommandRejected(
        reason,
        'Quote the pattern so the program expands it, e.g. find . -name "*.js".',
        { kind: 'shell', detail: reason },
      );
    }

    current += char;
    hasToken = true;
  }

  if (quote) {
    throw new CommandRejected('unterminated quote in command');
  }

  if (hasToken) argv.push(current);
  if (argv.length === 0) {
    throw new CommandRejected('command must not be empty');
  }

  return argv;
}

function commandName(token: unknown): string {
  const base = String(token ?? '')
    .split(/[\\/]/)
    .filter(Boolean)
    .pop();
  return (base ?? '').replace(/\.(exe|cmd|bat|com)$/i, '').toLowerCase();
}

// Commands that reach outside a project by design: privilege escalation,
// system and disk control, process killing, container runtimes that can mount
// the host, remote shells and network clients that can exfiltrate files.
const DENIED_COMMANDS = new Set([
  // privilege
  'sudo', 'sudoedit', 'su', 'doas', 'pkexec', 'runuser', 'chroot', 'unshare',
  'nsenter', 'setpriv', 'chsh', 'passwd', 'useradd', 'userdel', 'usermod',
  'groupadd', 'groupdel', 'visudo',
  // system
  'shutdown', 'reboot', 'halt', 'poweroff', 'init', 'systemctl', 'service',
  'launchctl', 'loginctl', 'journalctl', 'dmesg', 'mount', 'umount', 'swapon',
  'swapoff', 'sysctl', 'modprobe', 'insmod', 'rmmod', 'iptables', 'ip6tables',
  'nft', 'ufw', 'firewall-cmd', 'hostname', 'hostnamectl', 'timedatectl',
  'crontab', 'at',
  // disks
  'mkfs', 'fdisk', 'parted', 'gdisk', 'sfdisk', 'losetup', 'cryptsetup', 'dd',
  'wipefs', 'blkdiscard',
  // processes
  'kill', 'killall', 'pkill', 'xkill',
  // containers and clusters (can mount or reach outside the workspace)
  'docker', 'podman', 'nerdctl', 'ctr', 'kubectl', 'helm', 'minikube',
  // remote access and download clients (exfiltration)
  'ssh', 'scp', 'sftp', 'rsync', 'telnet', 'nc', 'ncat', 'netcat', 'socat',
  'ftp', 'curl', 'wget', 'aria2c',
  // shells and command launchers that would undo the argv-only rule
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'csh', 'tcsh', 'fish', 'busybox',
  'eval', 'exec', 'source', 'xargs', 'watch',
  // directory changes bypass the fixed cwd used for path checks
  'cd',
]);

// Interpreters can execute arbitrary code from a flag, which defeats the
// path checks entirely. Plain script execution is still allowed.
const EVAL_FLAGS = new Map<string, Set<string>>([
  ['node', new Set(['-e', '--eval', '-p', '--print', '-pe', '--eval-print'])],
  ['nodejs', new Set(['-e', '--eval', '-p', '--print'])],
  ['python', new Set(['-c'])],
  ['python2', new Set(['-c'])],
  ['python3', new Set(['-c'])],
  ['perl', new Set(['-e', '-E'])],
  ['ruby', new Set(['-e'])],
  ['php', new Set(['-r'])],
  ['lua', new Set(['-e'])],
  ['deno', new Set(['eval'])],
  ['bun', new Set(['-e', '--eval'])],
]);

// Package managers and git can write outside the workspace with these flags.
const GLOBAL_FLAGS = new Map<string, Set<string>>([
  ['git', new Set(['--global', '--system'])],
  ['npm', new Set(['-g', '--global'])],
  ['pnpm', new Set(['-g', '--global'])],
  ['yarn', new Set(['-g', '--global'])],
  ['bun', new Set(['-g', '--global'])],
]);

// These tools can start other programs whose arguments are not plain argv.
const EXEC_FLAGS = new Set(['-exec', '-execdir', '-ok', '-okdir']);

const WRAPPERS = new Set(['nohup', 'timeout', 'nice', 'ionice', 'stdbuf']);

function hasEvalFlag(argv: string[], flags: Set<string>): boolean {
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--' || !token.startsWith('-')) return false;

    for (const flag of flags) {
      if (token === flag || token.startsWith(`${flag}=`)) return true;
    }
  }

  return false;
}

/**
 * Peel wrapper binaries (`timeout 30 nice -n 5 cmd …`) so the deny list and
 * eval-flag checks apply to the command that actually runs.
 */
function unwrapCommand(argv: string[]): string[] | null {
  const name = commandName(argv[0]);
  if (!WRAPPERS.has(name)) return null;

  let index = 1;

  while (index < argv.length) {
    const token = argv[index];

    if (name === 'timeout') {
      if (token === '-s' || token === '--signal' || token === '-k' || token === '--kill-after') {
        index += 2;
        continue;
      }
      if (token.startsWith('-')) {
        index += 1;
        continue;
      }
      // The next token is the duration, then the command follows.
      return argv.slice(index + 1);
    }

    if (name === 'nice') {
      if (token === '-n' || token === '--adjustment') {
        index += 2;
        continue;
      }
      if (/^-\d+$/.test(token) || token.startsWith('--adjustment=')) {
        index += 1;
        continue;
      }
      return argv.slice(index);
    }

    if (name === 'ionice') {
      if (token === '-c' || token === '-n' || token === '-p' || token === '-P') {
        index += 2;
        continue;
      }
      if (token.startsWith('-')) {
        index += 1;
        continue;
      }
      return argv.slice(index);
    }

    if (name === 'stdbuf') {
      if (token === '-i' || token === '-o' || token === '-e') {
        index += 2;
        continue;
      }
      if (token.startsWith('-')) {
        index += 1;
        continue;
      }
      return argv.slice(index);
    }

    // nohup <command> / nohup -- <command>
    if (token === '--' || !token.startsWith('-')) {
      return argv.slice(token === '--' ? index + 1 : index);
    }
    index += 1;
  }

  return [];
}

/**
 * `env [-i] [-u NAME] [KEY=VALUE…] command …` needs unwrapping too, otherwise
 * `env sudo rm -rf /` would only be checked as `env`.
 */
function unwrapEnv(argv: string[]): string[] {
  if (commandName(argv[0]) !== 'env') return argv;

  let index = 1;

  while (index < argv.length) {
    const token = argv[index];

    if (token === '--') return argv.slice(index + 1);
    if (token === '-i' || token === '-0' || token === '-v') {
      index += 1;
      continue;
    }
    if (token === '-u' || token === '--unset') {
      index += 2;
      continue;
    }
    if (token.startsWith('--unset=')) {
      index += 1;
      continue;
    }
    if (token.startsWith('-')) {
      throw new CommandRejected(
        `env flag "${token}" is not supported in workspace mode`,
        FULL_ACCESS_HINT,
      );
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index += 1;
      continue;
    }

    return argv.slice(index);
  }

  return [];
}

function looksLikePath(value: string): boolean {
  if (!value) return false;
  if (value === '..' || value.startsWith('~')) return true;
  if (isAbsolute(value)) return true;
  // Drive-letter paths are "absolute" on Windows but not to path.isAbsolute
  // when the agent runs on POSIX.
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return value.split(/[\\/]/).includes('..');
}

function escapes(root: string, cwd: string, value: string): boolean {
  const target = resolve(cwd, value);
  if (root === sep) return false;
  return target !== root && !target.startsWith(`${root}${sep}`);
}

const DANGEROUS_GIT_CONFIG_KEY = /^(alias\.|credential\.|filter\.|protocol\.|diff\.external$)/i;

const DANGEROUS_GIT_CORE_KEY =
  /^core\.(pager|editor|hooksPath|sshCommand|fsmonitor|askpass|gitProxy)$/i;

/**
 * Reject git configuration that can spawn programs. `git -c alias.pwn='!cmd'`
 * turns git itself into a shell launcher, which no argv deny-list can catch.
 */
function assertGitInvocationAllowed(argv: string[]): void {
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === '--exec-path' || token.startsWith('--exec-path=')) {
      const reason = 'git --exec-path would run binaries outside the workspace';
      throw new CommandRejected(reason, FULL_ACCESS_HINT, {
        kind: 'high-risk',
        detail: reason,
      });
    }

    if (token === '--config-env' || token.startsWith('--config-env=')) {
      const reason = 'git --config-env can inject configuration that runs programs';
      throw new CommandRejected(reason, FULL_ACCESS_HINT, {
        kind: 'high-risk',
        detail: reason,
      });
    }

    let spec: string | null = null;
    if (token === '-c') {
      spec = argv[index + 1] ?? '';
      index += 1;
    } else if (token.startsWith('-c') && token.length > 2) {
      spec = token.slice(2);
    }

    if (spec === null) continue;

    const key = spec.split('=')[0].toLowerCase();
    const executableValue = spec.includes('!') || /[\r\n]/.test(spec);

    if (
      executableValue ||
      DANGEROUS_GIT_CONFIG_KEY.test(key) ||
      DANGEROUS_GIT_CORE_KEY.test(key)
    ) {
      const reason = `git config "${key}" is not allowed in workspace mode: it can execute programs`;
      throw new CommandRejected(reason, FULL_ACCESS_HINT, {
        kind: 'high-risk',
        detail: reason,
      });
    }
  }
}

function assertPathTokens(
  root: string,
  cwd: string,
  argv: string[],
  destructive = false,
): void {
  for (const token of argv) {
    const candidates = [token];
    // Handles --out=/etc/passwd and other --flag=value forms.
    const equals = token.indexOf('=');
    if (equals !== -1) candidates.push(token.slice(equals + 1));

    for (const value of candidates) {
      if (!looksLikePath(value)) continue;

      if (value.startsWith('~')) {
        const reason = `"~" points outside the workspace: ${value}`;
        throw new CommandRejected(reason, 'Use a path inside the working directory.', {
          kind: 'workspace',
          detail: reason,
        });
      }

      // A drive-letter path cannot be resolved relative to a POSIX workspace,
      // so treat it as outside instead of silently joining it onto the root.
      if (/^[A-Za-z]:[\\/]/.test(value)) {
        const reason = `path escapes the workspace: ${value}`;
        throw new CommandRejected(reason, FULL_ACCESS_HINT, {
          kind: 'workspace',
          detail: reason,
        });
      }

      if (escapes(root, cwd, value)) {
        // Deleting or overwriting an existing file outside the workspace is
        // harder to undo than reading one, so it gets its own label in the
        // approval dialog.
        const reason = destructive
          ? `refusing to modify a path outside the workspace: ${value}`
          : `path escapes the workspace: ${value}`;
        throw new CommandRejected(reason, FULL_ACCESS_HINT, {
          kind: destructive ? 'destructive' : 'workspace',
          detail: reason,
        });
      }
    }
  }
}

// Deleting the project root or its git history is technically "inside" the
// workspace, but it is destructive enough to deserve its own guard.
const DESTRUCTIVE_COMMANDS = new Set(['rm', 'rmdir', 'mv', 'shred', 'truncate']);

function assertProtectedTargets(root: string, cwd: string, name: string, argv: string[]): void {
  if (!DESTRUCTIVE_COMMANDS.has(name)) return;

  for (const token of argv.slice(1)) {
    if (!token || token.startsWith('-')) continue;

    const target = resolve(cwd, token);
    if (target === root) {
      const reason = 'refusing to modify the working directory itself';
      throw new CommandRejected(
        reason,
        'Target a specific file or subdirectory instead.',
        { kind: 'high-risk', detail: reason },
      );
    }

    const relativeTarget = target.slice(root.length);
    if (relativeTarget.split(sep).includes('.git')) {
      const reason = 'refusing to modify .git from workspace mode';
      throw new CommandRejected(
        reason,
        'Git history is protected; switch to full access to manage it directly.',
        { kind: 'high-risk', detail: reason },
      );
    }
  }
}

/** Path tokens that are absolute or contain `..`, checked against the root. */
function assertCommandAllowed(
  root: string,
  cwd: string,
  tokenized: string[],
): { argv: string[]; name: string } {
  let argv = tokenized;

  for (let depth = 0; depth <= MAX_WRAPPER_DEPTH; depth += 1) {
    const inner = unwrapCommand(argv);

    if (!inner) break;

    if (depth === MAX_WRAPPER_DEPTH) {
      // A deep chain of wrappers could hide the real command from the deny
      // list, so refuse instead of checking the outermost one.
      throw new CommandRejected('too many nested command wrappers');
    }

    argv = inner;
    if (argv.length === 0) {
      throw new CommandRejected('command is missing after its wrapper');
    }
  }

  argv = unwrapEnv(argv);
  if (argv.length === 0) {
    throw new CommandRejected('command is missing after env');
  }

  // `env env … sudo …` must not smuggle a denied command past the check.
  for (let depth = 0; commandName(argv[0]) === 'env'; depth += 1) {
    if (depth >= MAX_WRAPPER_DEPTH) {
      throw new CommandRejected('too many nested env wrappers');
    }

    argv = unwrapEnv(argv);
    if (argv.length === 0) {
      throw new CommandRejected('command is missing after env');
    }
  }

  const name = commandName(argv[0]);
  if (!name) {
    throw new CommandRejected('could not determine the command to run');
  }

  // `FOO=bar cmd` is shell syntax; without a shell argv[0] would be executed
  // as a binary named "FOO=bar".
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0])) {
    throw new CommandRejected(
      `"${argv[0]}" looks like an environment assignment, not a command`,
      'Prefix it with env, e.g. env KEY=VALUE command.',
    );
  }

  if (DENIED_COMMANDS.has(name)) {
    const reason = `"${name}" is not allowed in workspace mode`;
    throw new CommandRejected(reason, FULL_ACCESS_HINT, {
      kind: 'high-risk',
      detail: reason,
    });
  }

  const evalFlags = EVAL_FLAGS.get(name);
  if (evalFlags) {
    // `deno eval` is positional; the rest are flags.
    const positional = argv[1] && !argv[1].startsWith('-') && evalFlags.has(argv[1]);
    if (positional || hasEvalFlag(argv, evalFlags)) {
      const reason = `inline code flags are not allowed for "${name}" in workspace mode`;
      throw new CommandRejected(
        reason,
        'Put the code in a file inside the workspace and run the file instead.',
        { kind: 'high-risk', detail: reason },
      );
    }
  }

  const globalFlags = GLOBAL_FLAGS.get(name);
  if (globalFlags) {
    const offending = argv.find(flag => globalFlags.has(flag));
    if (offending) {
      const reason = `"${name} ${offending}" writes outside the workspace`;
      throw new CommandRejected(reason, FULL_ACCESS_HINT, {
        kind: 'high-risk',
        detail: reason,
      });
    }
  }

  // Git configuration is an execution surface: `-c alias.x='!cmd' x` makes git
  // run a shell command, and pager/editor/hooks/credential keys can start
  // programs too. argv-level rules cannot see inside git, so reject those keys.
  if (name === 'git') assertGitInvocationAllowed(argv);

  if (name === 'find' && argv.some(token => EXEC_FLAGS.has(token))) {
    const reason = 'find -exec is not allowed in workspace mode';
    throw new CommandRejected(
      reason,
      'Use find to list paths, and run the follow-up command separately.',
      { kind: 'high-risk', detail: reason },
    );
  }

  assertPathTokens(root, cwd, tokenized, DESTRUCTIVE_COMMANDS.has(name));
  assertPathTokens(root, cwd, argv, DESTRUCTIVE_COMMANDS.has(name));
  assertProtectedTargets(root, cwd, name, argv);

  return { argv, name };
}

// Environment variables that inject code into otherwise innocent programs.
const INJECTION_ENV = new Set([
  'BASH_ENV', 'ENV', 'PROMPT_COMMAND', 'NODE_OPTIONS', 'NODE_PATH',
  'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH',
  'PYTHONSTARTUP', 'PYTHONPATH', 'PERL5OPT', 'PERL5LIB', 'RUBYOPT',
  'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'SSH_ASKPASS',
]);

const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|AUTH|SESSION|COOKIE)/i;

/**
 * Child environment for confined commands: everything except credentials and
 * code-injection variables. This keeps `printenv` from handing the model the
 * API keys that Ragtag itself uses.
 */
export function sanitizedEnv(env: Env = process.env): Env {
  const safe: Env = {};

  for (const [name, value] of Object.entries(env)) {
    if (INJECTION_ENV.has(name) || SECRET_ENV.test(name)) continue;
    safe[name] = value;
  }

  return safe;
}

/** Options for `planCommand`. */
export interface PlanCommandOptions {
  root: string;
  cwd?: string;
  allowOutside?: boolean;
  env?: Env;
}

/** A plan that runs the raw string through a shell (full access). */
export interface FullAccessCommandPlan {
  shell: true;
  command: string;
  cwd: string;
  env: Env;
}

/** A plan that spawns one program without a shell (confined modes). */
export interface ConfinedCommandPlan extends SandboxablePlan {
  shell: false;
  program: string;
  programArgs: string[];
  sandboxed: boolean;
  sandboxDetail: string;
}

export type CommandPlan = FullAccessCommandPlan | ConfinedCommandPlan;

/**
 * Decide how a command may run.
 *
 * Returns `{ shell: true, command, env }` for full access, or
 * `{ shell: false, file, args, env }` for a confined command. Throws
 * `CommandRejected` when the confined command would cross the workspace.
 */
export function planCommand(
  command: string,
  { root, cwd = root, allowOutside = false, env = process.env }: PlanCommandOptions,
): CommandPlan {
  const base = resolve(root);
  const workdir = resolve(cwd);

  if (allowOutside) {
    return { shell: true, command, cwd: workdir, env };
  }

  if (workdir !== base && !workdir.startsWith(`${base}${sep}`)) {
    const reason = `working directory escapes the workspace: ${cwd}`;
    throw new CommandRejected(reason, '', { kind: 'workspace', detail: reason });
  }

  const tokenized = tokenizeCommand(command);
  const { argv, name } = assertCommandAllowed(base, workdir, tokenized);

  // The argv checks above are the policy; the sandbox is the enforcement. A
  // compromised program (or one that ignores argv rules internally) can only
  // touch what Landlock allows.
  const capability = sandboxCapability(env);

  if (capability.mode === 'required' && !capability.available) {
    throw new CommandRejected(
      `workspace sandbox is required but unavailable: ${capability.detail}`,
      'Build it with `npm run build:sandbox`, or set RAGTAG_SANDBOX=auto to run with checks only.',
    );
  }

  if (capability.available && !capability.network && commandNeedsNetwork(name, argv)) {
    const reason = `${name} needs network access, which the workspace sandbox blocks`;
    throw new CommandRejected(
      reason,
      'Set RAGTAG_SANDBOX_NETWORK=1 to allow network for sandboxed commands, or approve this command for one run.',
      { kind: 'network', detail: reason },
    );
  }

  const plan: Omit<ConfinedCommandPlan, 'sandboxed' | 'sandboxDetail'> = {
    shell: false,
    // `file`/`args` are what actually gets spawned (the launcher, once
    // sandboxed); `program`/`programArgs` stay the command the model asked
    // for, for tests and for reporting.
    program: argv[0],
    programArgs: argv.slice(1),
    file: argv[0],
    args: argv.slice(1),
    cwd: workdir,
    env: sanitizedEnv(env),
  };

  return applySandbox(plan, { root: base, cwd: workdir, env });
}

export interface ApprovedCommandOptions {
  root: string;
  cwd?: string;
  env?: Env;
}

/**
 * Plan a command the user explicitly approved.
 *
 * The guard runs first and throws; only an approved escalation reaches this
 * function. It keeps the argv-only path when the command tokenises, so an
 * approved `cat /etc/passwd` still spawns one program without a shell. Shell
 * syntax is allowed only because the user saw and approved the exact string,
 * and in that case the raw command goes through `sh -c`.
 *
 * The OS sandbox is deliberately not applied: it would deny the very path,
 * network or program the user just authorised. The caller marks the tool
 * result as approved so the transcript shows the boundary was lifted.
 */
export function approvedCommandPlan(
  command: string,
  { root, cwd = root, env = process.env }: ApprovedCommandOptions,
): CommandPlan {
  const workdir = resolve(cwd);

  try {
    const argv = tokenizeCommand(command);

    return {
      shell: false,
      program: argv[0],
      programArgs: argv.slice(1),
      file: argv[0],
      args: argv.slice(1),
      cwd: workdir,
      env,
      sandboxed: false,
      sandboxDetail: 'approved escalation: guarded checks and OS sandbox bypassed',
    };
  } catch (error) {
    if (error instanceof CommandRejected && error.escalation?.kind === 'shell') {
      return { shell: true, command, cwd: workdir, env };
    }

    throw error;
  }
}
