import { exec, execFile } from 'node:child_process';
import type { ExecException } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { PERMISSIONS } from '../settings/globalConfig.js';
import { asRecord } from '../types.js';
import type { Env, Permission, ToolDefinition, ToolResult } from '../types.js';
import { CommandRejected, approvedCommandPlan, planCommand } from './commandGuard.js';
import type { CommandPlan } from './commandGuard.js';
import { approvalReason } from './approval.js';
import type { ApprovalHandler, ApprovalRequest } from './approval.js';
import { PathOutsideError, displayPath, guardPath } from './pathGuard.js';
import type { PathDecision } from './pathGuard.js';
import { formatSearchResults, runWebSearch } from './search.js';
import type { SearchSettings } from './search.js';

const MAX_TEXT = 30000;
const DEFAULT_TIMEOUT_MS = 120000;

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'read_file',
    description:
      'Read a UTF-8 text file inside the current working directory. Use offset/limit to read a slice of large files.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to the working directory.' },
        offset: { type: 'integer', description: '1-based first line to read.' },
        limit: { type: 'integer', description: 'Maximum number of lines to read.' },
        reason: {
          type: 'string',
          description:
            'Why the file must be read. Only needed when the path is outside the working directory; the user is asked to approve it.',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'write_file',
    description:
      'Create or overwrite a text file inside the working directory. Parent directories are created automatically.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to the working directory.' },
        content: { type: 'string', description: 'Full file content to write.' },
        reason: {
          type: 'string',
          description:
            'Why the file must be written. Only needed when the path is outside the working directory; the user is asked to approve it.',
        },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'edit_file',
    description:
      'Replace one exact string in a text file. Fails when old_string is missing or appears more than once.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to the working directory.' },
        old_string: { type: 'string', description: 'Exact text to replace.' },
        new_string: { type: 'string', description: 'Replacement text.' },
        reason: {
          type: 'string',
          description:
            'Why the file must be edited. Only needed when the path is outside the working directory; the user is asked to approve it.',
        },
      },
      required: ['path', 'old_string', 'new_string'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_files',
    description:
      'List files and directories inside the working directory. Useful before reading or editing.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory relative to the working directory.' },
        depth: { type: 'integer', description: 'How many levels to list (default 2).' },
        reason: {
          type: 'string',
          description:
            'Why the directory must be listed. Only needed when the path is outside the working directory; the user is asked to approve it.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'run_command',
    description:
      'Run a command in the working directory and return stdout, stderr and the exit code. In workspace mode it runs without a shell: no pipes, redirects, globs, environment expansion or paths outside the working directory. If the command would leave the workspace or is high-risk, the user is asked to approve it; provide a short "reason" when retrying so they can review it.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Command to run, with explicit arguments.' },
        cwd: { type: 'string', description: 'Optional working directory relative to the project.' },
        reason: {
          type: 'string',
          description:
            'Why this command is needed. Shown to the user when it requires approval to leave the workspace or run a high-risk program. Approval is refused when it is missing.',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
  {
    name: 'web_search',
    description:
      'Search the public web for current information. Returns ranked titles, URLs and snippets. Use it for recent events, release notes, API documentation, prices or any fact that may be newer than your training data. Cite the returned URLs in your answer.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query. Include names, versions and dates to improve results.',
        },
        max_results: {
          type: 'integer',
          description: 'How many results to return (1-10). Defaults to the configured value.',
        },
        freshness: {
          type: 'string',
          enum: ['day', 'week', 'month', 'year'],
          description: 'Optional publication-date filter.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
];

const READ_TOOLS = ['read_file', 'list_files'];
const WEB_TOOLS = ['web_search'];
const READONLY_TOOLS = [...READ_TOOLS, ...WEB_TOOLS];
// The terminal is available from workspace level up. The permission level does
// not change *which* tools exist, only how far they may reach: workspace mode
// confines paths, commands and the child environment (see commandGuard.js),
// while full access lifts those restrictions.
const WORKSPACE_TOOLS = [...READ_TOOLS, 'write_file', 'edit_file', 'run_command', ...WEB_TOOLS];
const FULL_TOOLS = [...WORKSPACE_TOOLS];

export function toolsForPermission(permission: Permission): ToolDefinition[] {
  if (permission === PERMISSIONS.FULL) {
    return TOOL_DEFINITIONS.filter(tool => FULL_TOOLS.includes(tool.name));
  }
  if (permission === PERMISSIONS.READ_ONLY) {
    return TOOL_DEFINITIONS.filter(tool => READONLY_TOOLS.includes(tool.name));
  }
  return TOOL_DEFINITIONS.filter(tool => WORKSPACE_TOOLS.includes(tool.name));
}

function allowedToolNames(permission: Permission): string[] {
  return toolsForPermission(permission).map(tool => tool.name);
}

function clamp(value: unknown, max = MAX_TEXT): string {
  const text = String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… truncated (${text.length} chars total)`;
}

/**
 * Path values are part of the model-supplied tool input. Strings are used as
 * given; a missing value means the root, and a truthy non-string keeps failing
 * the way `path.resolve` used to instead of silently reading the root.
 */
function pathArg(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value) return '';
  throw new TypeError('The "path" argument must be of type string');
}

function insideRoot(root: string, path: string): string {
  const target = resolve(root, path || '.');
  const base = resolve(root);

  if (target !== base && !target.startsWith(`${base}${sep}`)) {
    throw new Error(`Path escapes the working directory: ${path}`);
  }

  return target;
}

/**
 * Resolve the `cwd` argument of `run_command`. Unlike a file target this is
 * never an approval surface: a command either runs inside the workspace or it
 * does not run, so the model gets a plain refusal and is expected to ask for
 * full access instead.
 */
function resolveCwd(root: string, path: unknown, allowOutside: boolean): string {
  const value = pathArg(path);
  return allowOutside ? resolve(root, value || '.') : insideRoot(root, value);
}

function lineCount(text: string): number {
  if (!text) return 0;
  return text.split('\n').length;
}

interface DiffRow {
  kind: 'context' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

const MAX_DIFF_CELLS = 4_000_000;

function pushDiffRow(
  rows: DiffRow[],
  kind: DiffRow['kind'],
  text: string,
  oldLine?: number,
  newLine?: number,
): void {
  rows.push({ kind, text, oldLine, newLine });
}

/**
 * Line-oriented diff between two file versions.
 *
 * Each row carries the old and/or new 1-based line numbers so the transcript
 * can render a git-style gutter. Row kinds are `context`, `add` and `remove`.
 * Compares real line content, not line positions, so inserting a line in the
 * middle of a file no longer flags every following line as changed.
 */
function diffRows(oldText: string, newText: string): DiffRow[] {
  const a = oldText === '' ? [] : String(oldText ?? '').split('\n');
  const b = newText === '' ? [] : String(newText ?? '').split('\n');
  const rows: DiffRow[] = [];

  const n = a.length;
  const m = b.length;

  if (n * m > MAX_DIFF_CELLS) {
    // Very large rewrites: skip the full table and show the changed block as a
    // single remove-then-add hunk, keeping the surrounding context intact.
    let start = 0;
    while (start < n && start < m && a[start] === b[start]) start += 1;

    let endA = n;
    let endB = m;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA -= 1;
      endB -= 1;
    }

    for (let i = 0; i < start; i += 1) pushDiffRow(rows, 'context', a[i], i + 1, i + 1);
    for (let i = start; i < endA; i += 1) pushDiffRow(rows, 'remove', a[i], i + 1, undefined);
    for (let j = start; j < endB; j += 1) pushDiffRow(rows, 'add', b[j], undefined, j + 1);
    for (let i = endA; i < n; i += 1) {
      pushDiffRow(rows, 'context', a[i], i + 1, i + 1 + (m - n));
    }

    return rows;
  }

  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        a[i] === b[j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pushDiffRow(rows, 'context', a[i], i + 1, j + 1);
      i += 1;
      j += 1;
      continue;
    }

    if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      pushDiffRow(rows, 'remove', a[i], i + 1, undefined);
      i += 1;
    } else {
      pushDiffRow(rows, 'add', b[j], undefined, j + 1);
      j += 1;
    }
  }

  while (i < n) {
    pushDiffRow(rows, 'remove', a[i], i + 1, undefined);
    i += 1;
  }

  while (j < m) {
    pushDiffRow(rows, 'add', b[j], undefined, j + 1);
    j += 1;
  }

  return rows;
}

/** Added/removed line counts plus the full diff rows between two versions. */
function diffStats(
  oldText: string,
  newText: string,
): { added: number; removed: number; rows: DiffRow[] } {
  const rows = diffRows(oldText, newText);
  let added = 0;
  let removed = 0;

  for (const row of rows) {
    if (row.kind === 'add') added += 1;
    else if (row.kind === 'remove') removed += 1;
  }

  return { added, removed, rows };
}

function result(
  ok: boolean,
  output: unknown,
  context: unknown,
  meta: Record<string, unknown> = {},
): ToolResult {
  return { ok, output: clamp(output), context: clamp(context), meta };
}

async function readFileTool(
  root: string,
  target: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const text = await readFile(target, 'utf8');
  const lines = text.split('\n');
  const offset = Math.max(1, Number(args.offset) || 1);
  const limit = Math.max(1, Number(args.limit) || lines.length);
  const slice = lines.slice(offset - 1, offset - 1 + limit).join('\n');
  const label = displayPath(root, target);

  return result(
    true,
    slice,
    `File: ${label}\nLines: ${offset}-${offset + lineCount(slice) - 1} of ${lines.length}\n\n${slice}`,
    { path: label, lines: lineCount(slice), totalLines: lines.length },
  );
}

async function writeFileTool(
  root: string,
  target: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const label = displayPath(root, target);
  let before = '';

  try {
    before = await readFile(target, 'utf8');
  } catch {
    before = '';
  }

  const content = String(args.content ?? '');
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');

  const { added, removed, rows } = diffStats(before, content);
  return result(
    true,
    `+${added} lines -${removed} lines`,
    `Wrote ${label} (+${added} lines, -${removed} lines)`,
    {
      kind: 'write',
      path: label,
      added,
      removed,
      lines: lineCount(content),
      diff: rows,
    },
  );
}

async function editFileTool(
  root: string,
  target: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const label = displayPath(root, target);
  const before = await readFile(target, 'utf8');
  const oldString = String(args.old_string ?? '');
  const newString = String(args.new_string ?? '');

  if (!oldString) throw new Error('old_string must not be empty');

  const first = before.indexOf(oldString);
  if (first === -1) throw new Error('old_string was not found in the file');
  if (before.indexOf(oldString, first + 1) !== -1) {
    throw new Error('old_string appears more than once; provide a larger unique snippet');
  }

  const after = before.slice(0, first) + newString + before.slice(first + oldString.length);
  await writeFile(target, after, 'utf8');

  const { added, removed, rows } = diffStats(before, after);
  return result(
    true,
    `+${added} lines -${removed} lines`,
    `Edited ${label} (+${added} lines, -${removed} lines)`,
    { kind: 'edit', path: label, added, removed, diff: rows },
  );
}

async function listFilesTool(
  root: string,
  target: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const depth = Math.max(1, Math.min(6, Number(args.depth) || 2));
  const entries: string[] = [];

  async function walk(directory: string, level: number): Promise<void> {
    const children = await readdir(directory, { withFileTypes: true });
    children.sort((left, right) => left.name.localeCompare(right.name));

    for (const child of children) {
      if (child.name === 'node_modules' || child.name === '.git') continue;

      const full = resolve(directory, child.name);
      const rel = displayPath(root, full);
      entries.push(`${child.isDirectory() ? 'dir ' : 'file'} ${rel}`);

      if (child.isDirectory() && level < depth) {
        await walk(full, level + 1);
      }
    }
  }

  await walk(target, 1);
  return result(true, entries.join('\n'), entries.join('\n'), {
    kind: 'list',
    path: displayPath(root, target) || '.',
    count: entries.length,
  });
}

function blockedCommand(
  command: string,
  cwd: string,
  root: string,
  error: CommandRejected,
): ToolResult {
  const message = [error.message, error.hint].filter(Boolean).join(' ');

  return result(false, `Command blocked: ${message}`, `Command blocked: ${message}`, {
    kind: 'command',
    command,
    cwd: relative(root, cwd) || '.',
    stdout: '',
    stderr: `Command blocked: ${message}`,
    blocked: true,
    durationMs: 0,
  });
}

function reasonRequiredResult(
  command: string,
  cwd: string,
  root: string,
  error: CommandRejected,
): ToolResult {
  const detail = error.escalation?.detail ?? error.message;
  const message =
    `Approval required (${detail}), but no reason was provided. ` +
    'Retry the same command with a short "reason" explaining why it is necessary, or use a workspace-safe alternative.';

  return result(false, message, message, {
    kind: 'command',
    command,
    cwd: relative(root, cwd) || '.',
    stdout: '',
    stderr: message,
    blocked: true,
    needsReason: true,
    approvalKind: error.escalation?.kind ?? null,
    durationMs: 0,
  });
}

function approvalDeniedResult(
  command: string,
  cwd: string,
  root: string,
  request: ApprovalRequest,
): ToolResult {
  const message = [
    `The user denied approval for this command (${request.detail}).`,
    'Do not retry it; explain the limitation or continue with an allowed approach.',
    request.hint,
  ]
    .filter(Boolean)
    .join(' ');

  return result(false, message, message, {
    kind: 'command',
    command,
    cwd: relative(root, cwd) || '.',
    stdout: '',
    stderr: message,
    blocked: true,
    approved: false,
    approvalKind: request.kind,
    durationMs: 0,
  });
}

interface RunCommandOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  allowOutside?: boolean;
  approve?: ApprovalHandler;
}

/**
 * File tools that resolve a path argument. They share the approval machinery
 * with `run_command` so a path outside the workspace is a question for the
 * user, not a dead end that the model "solves" by shelling out.
 */
const FILE_TOOLS = new Set(['read_file', 'write_file', 'edit_file', 'list_files']);

/** `edit_file`/`write_file` modify; the others only read. */
const WRITE_FILE_TOOLS = new Set(['write_file', 'edit_file']);

type FileGate = { target: string; approval: ApprovalRequest | null } | { result: ToolResult };

function fileBlockedResult(
  tool: string,
  rawPath: string,
  error: PathOutsideError,
): ToolResult {
  const message =
    `Path escapes the working directory: ${rawPath} ` +
    `(${error.detail}). Ask the user to approve a path outside the working directory with ` +
    `"reason", or use a path inside it.`;

  return result(false, message, message, {
    kind: 'file',
    tool,
    path: rawPath,
    target: error.decision.target,
    outside: error.decision.outside,
    blocked: true,
    approvalKind: error.kind,
    approved: false,
    durationMs: 0,
  });
}

function fileReasonRequiredResult(
  tool: string,
  rawPath: string,
  root: string,
  error: PathOutsideError,
): ToolResult {
  const message =
    `Approval required for ${tool} (${error.detail}), but no reason was provided. ` +
    'Retry the same call with a short "reason" explaining why it is necessary, ' +
    'or use a workspace-safe alternative.';

  return result(false, message, message, {
    kind: 'file',
    tool,
    path: rawPath,
    target: error.decision.target,
    outside: error.decision.outside,
    blocked: true,
    needsReason: true,
    approvalKind: error.kind,
    approved: false,
    durationMs: 0,
  });
}

function fileApprovalDeniedResult(
  tool: string,
  rawPath: string,
  root: string,
  request: ApprovalRequest,
): ToolResult {
  const message = [
    `The user denied approval for ${tool} on ${request.target ?? rawPath} (${request.detail}).`,
    'Do not retry it; explain the limitation or continue with an allowed approach.',
    request.hint,
  ]
    .filter(Boolean)
    .join(' ');

  return result(false, message, message, {
    kind: 'file',
    tool,
    path: rawPath,
    target: request.target ?? null,
    outside: request.outside ?? false,
    blocked: true,
    approved: false,
    approvalKind: request.kind,
    durationMs: 0,
  });
}

/**
 * Resolve the path argument of a file tool, asking the user when it would
 * leave the workspace, touch credentials, or overwrite something outside.
 *
 * Full access skips every check, exactly like `run_command`. Without an
 * approval channel (tests, non-interactive callers) the refusal stands, so
 * nothing crosses the boundary by default.
 */
async function gateFilePath(
  tool: string,
  args: Record<string, unknown>,
  {
    root,
    allowOutside,
    approve,
  }: { root: string; allowOutside: boolean; approve?: ApprovalHandler },
): Promise<FileGate> {
  const rawPath = pathArg(args.path);

  if (allowOutside) {
    return { target: resolve(root, rawPath || '.'), approval: null };
  }

  const mode = WRITE_FILE_TOOLS.has(tool) ? 'write' : 'read';

  let decision: PathDecision;
  try {
    decision = guardPath(root, rawPath, mode);
  } catch (error) {
    if (!(error instanceof PathOutsideError)) throw error;

    if (!approve) return { result: fileBlockedResult(tool, rawPath, error) };

    // Same contract as `run_command`: the user reviews the reason before the
    // dialog opens, so a crossing without one is bounced back to the model.
    const reason = approvalReason(args.reason);
    if (!reason) return { result: fileReasonRequiredResult(tool, rawPath, root, error) };

    const request: ApprovalRequest = {
      kind: error.kind,
      command: `${tool} ${error.decision.target}`,
      cwd: dirname(error.decision.target),
      tool,
      target: error.decision.target,
      outside: error.decision.outside,
      reason,
      detail: error.detail,
      hint: error.hint,
    };

    if ((await approve(request)) !== 'allow') {
      return { result: fileApprovalDeniedResult(tool, rawPath, root, request) };
    }

    return { target: error.decision.target, approval: request };
  }

  return { target: decision.target, approval: null };
}

async function runCommandTool(
  root: string,
  args: Record<string, unknown>,
  {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal,
    allowOutside = false,
    approve,
  }: RunCommandOptions = {},
): Promise<ToolResult> {
  const command = String(args.command ?? '').trim();
  if (!command) throw new Error('command must not be empty');

  const cwd = args.cwd ? resolveCwd(root, args.cwd, allowOutside) : root;

  // Workspace commands are tokenised and checked before anything is spawned;
  // only full access still goes through a shell.
  let plan: CommandPlan;
  let approval: ApprovalRequest | null = null;

  try {
    plan = planCommand(command, { root, cwd, allowOutside });
  } catch (error) {
    if (!(error instanceof CommandRejected)) throw error;

    // Without a UI hook or an override policy, the block stands. This keeps
    // non-interactive callers (tests, scripts) on the safe side by default.
    if (!error.escalation || !approve) {
      return blockedCommand(command, cwd, root, error);
    }

    // The user reviews the command *and* the model's stated reason, so a
    // command that needs escalation must carry one.
    const reason = approvalReason(args.reason);
    if (!reason) {
      return reasonRequiredResult(command, cwd, root, error);
    }

    approval = {
      kind: error.escalation.kind,
      command,
      cwd,
      reason,
      detail: error.escalation.detail,
      hint: error.hint,
    };

    const decision = await approve(approval);
    if (decision !== 'allow') {
      return approvalDeniedResult(command, cwd, root, approval);
    }

    plan = approvedCommandPlan(command, { root, cwd });
  }

  const startedAt = Date.now();
  const confined = plan.shell === false;
  const sandboxed = plan.shell === false ? plan.sandboxed : false;
  const sandboxDetail = plan.shell === false ? plan.sandboxDetail : '';

  return new Promise<ToolResult>(resolvePromise => {
    const callback = (error: ExecException | null, stdout: string, stderr: string): void => {
      const exitCode = typeof error?.code === 'number' ? error.code : error ? 1 : 0;
      const durationMs = Date.now() - startedAt;
      // Spawn failures (ENOENT, ETIMEDOUT) have no stderr; surface the message
      // so "command not found" is visible instead of a bare exit code.
      const stderrText =
        stderr || (error && typeof error.code === 'string' ? error.message : '');
      const output = [stdout, stderrText].filter(Boolean).join('\n');
      // Full access is never sandboxed by design; confined commands say
      // explicitly when the OS layer could not be applied. An approved
      // command is reported as such instead of as a silent failure.
      const sandboxNote =
        confined && !sandboxed
          ? approval
            ? `Approval: allowed once (${approval.kind}); workspace checks and OS sandbox bypassed.`
            : `Sandbox: not enforced (${sandboxDetail ?? 'unknown reason'})`
          : '';

      resolvePromise(
        result(
          exitCode === 0,
          output || (exitCode === 0 ? '(no output)' : '(no output)'),
          [
            `Command: ${command}`,
            `Exit code: ${exitCode}`,
            stdout ? `stdout:\n${stdout}` : '',
            stderrText ? `stderr:\n${stderrText}` : '',
            sandboxNote,
          ]
            .filter(Boolean)
            .join('\n'),
          {
            kind: 'command',
            command,
            cwd: relative(root, cwd) || '.',
            exitCode,
            stdout: clamp(stdout),
            stderr: clamp(stderrText),
            durationMs,
            confined,
            sandboxed,
            approved: Boolean(approval),
            approvalKind: approval?.kind ?? null,
            approvalReason: approval?.reason ?? null,
          },
        ),
      );
    };

    const options = {
      cwd: plan.cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      signal,
      env: plan.env,
    };

    const child = plan.shell
      ? exec(command, options, callback)
      : execFile(plan.file, plan.args, options, callback);

    if (signal) {
      signal.addEventListener('abort', () => {
        child.kill('SIGTERM');
      });
    }
  });
}

function getTool(name: string): ToolDefinition | null {
  return TOOL_DEFINITIONS.find(tool => tool.name === name) ?? null;
}

export interface ToolsForSessionOptions {
  mode: string;
  trusted: boolean;
  permission?: Permission;
  searchEnabled?: boolean;
}

export function toolsForSession({
  mode,
  trusted,
  permission = PERMISSIONS.WORKSPACE,
  searchEnabled = false,
}: ToolsForSessionOptions): ToolDefinition[] {
  if (mode === 'agent' && trusted) {
    const tools = toolsForPermission(permission);
    return searchEnabled ? tools : tools.filter(tool => tool.name !== 'web_search');
  }

  if (searchEnabled) {
    return TOOL_DEFINITIONS.filter(tool => tool.name === 'web_search');
  }

  return [];
}

export interface ExecuteToolOptions {
  cwd?: string;
  permission?: Permission;
  search?: SearchSettings | null;
  fetchImpl?: typeof fetch;
  env?: Env;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Ask the user to approve an action that crosses the workspace boundary. */
  approve?: ApprovalHandler;
}

function errorMessage(error: unknown): string {
  const message = asRecord(error)?.message;
  return typeof message === 'string' ? message : String(message);
}

async function webSearchTool(
  args: Record<string, unknown>,
  options: ExecuteToolOptions,
): Promise<ToolResult> {
  const search = options.search;

  if (!search || search.provider === 'off') {
    return result(
      false,
      'Web search is not configured. Choose a search provider in /config.',
      'Web search is not configured. Choose a search provider in /config.',
      { kind: 'search', configured: false },
    );
  }

  try {
    const searchResult = await runWebSearch(search, args, {
      fetchImpl: options.fetchImpl,
      env: options.env,
      signal: options.signal,
    });
    const text = formatSearchResults(searchResult);

    return result(true, text, text, {
      kind: 'search',
      provider: searchResult.provider,
      query: searchResult.query,
      count: searchResult.results.length,
      durationMs: searchResult.durationMs,
    });
  } catch (error) {
    const message = errorMessage(error);
    return result(false, message, `Web search failed: ${message}`, {
      kind: 'search',
      error: true,
      provider: options.search?.provider ?? null,
    });
  }
}

/** Execute one tool call. Errors are returned instead of thrown for the agent. */
export async function executeTool(
  name: string,
  args: Record<string, unknown> | null | undefined,
  options: ExecuteToolOptions = {},
): Promise<ToolResult> {
  const root = options.cwd ?? process.cwd();
  const permission = options.permission ?? PERMISSIONS.WORKSPACE;
  const tool = getTool(name);

  if (!tool) {
    return result(false, `Unknown tool: ${name}`, `Unknown tool: ${name}`, { kind: 'unknown' });
  }

  if (!allowedToolNames(permission).includes(name)) {
    return result(
      false,
      `Tool ${name} is not allowed at permission level ${permission}`,
      `Error: tool ${name} is not allowed at permission level ${permission}`,
      { kind: 'permission' },
    );
  }

  const allowOutside = permission === PERMISSIONS.FULL;

  try {
    if (FILE_TOOLS.has(name)) {
      const gate = await gateFilePath(name, args ?? {}, {
        root,
        allowOutside,
        approve: options.approve,
      });

      if ('result' in gate) return gate.result;

      const callArgs = args ?? {};
      let outcome: ToolResult;

      switch (name) {
        case 'read_file':
          outcome = await readFileTool(root, gate.target, callArgs);
          break;
        case 'write_file':
          outcome = await writeFileTool(root, gate.target, callArgs);
          break;
        case 'edit_file':
          outcome = await editFileTool(root, gate.target, callArgs);
          break;
        default:
          outcome = await listFilesTool(root, gate.target, callArgs);
      }

      if (!gate.approval) return outcome;

      // Mark the result as approved so the transcript shows the boundary was
      // lifted for this one call, exactly like an approved command.
      return {
        ...outcome,
        meta: {
          ...outcome.meta,
          approved: true,
          approvalKind: gate.approval.kind,
          approvalReason: gate.approval.reason,
        },
      };
    }

    switch (name) {
      case 'run_command':
        return await runCommandTool(root, args ?? {}, { ...options, allowOutside });
      case 'web_search':
        return await webSearchTool(args ?? {}, options);
      default:
        return result(false, `Unsupported tool: ${name}`, `Unsupported tool: ${name}`);
    }
  } catch (error) {
    const message = errorMessage(error);
    return result(false, message, `Error: ${message}`, { kind: 'error' });
  }
}
