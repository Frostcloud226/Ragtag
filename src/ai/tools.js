import { exec } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { PERMISSIONS } from '../settings/globalConfig.js';
import { formatSearchResults, runWebSearch } from './search.js';

const MAX_TEXT = 30000;
const DEFAULT_TIMEOUT_MS = 120000;

export const TOOL_DEFINITIONS = [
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
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'run_command',
    description:
      'Run a shell command in the working directory and return stdout, stderr and the exit code.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to run.' },
        cwd: { type: 'string', description: 'Optional working directory relative to the project.' },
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
const WORKSPACE_TOOLS = [...READ_TOOLS, 'write_file', 'edit_file', ...WEB_TOOLS];
const FULL_TOOLS = [...WORKSPACE_TOOLS, 'run_command'];

export function toolsForPermission(permission) {
  if (permission === PERMISSIONS.FULL) {
    return TOOL_DEFINITIONS.filter(tool => FULL_TOOLS.includes(tool.name));
  }
  if (permission === PERMISSIONS.READ_ONLY) {
    return TOOL_DEFINITIONS.filter(tool => READONLY_TOOLS.includes(tool.name));
  }
  return TOOL_DEFINITIONS.filter(tool => WORKSPACE_TOOLS.includes(tool.name));
}

function allowedToolNames(permission) {
  return toolsForPermission(permission).map(tool => tool.name);
}

function clamp(value, max = MAX_TEXT) {
  const text = String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… truncated (${text.length} chars total)`;
}

function insideRoot(root, path) {
  const target = resolve(root, path || '.');
  const base = resolve(root);

  if (target !== base && !target.startsWith(`${base}${sep}`)) {
    throw new Error(`Path escapes the working directory: ${path}`);
  }

  return target;
}

function resolvePath(root, path, allowOutside) {
  return allowOutside ? resolve(root, path || '.') : insideRoot(root, path);
}

function lineCount(text) {
  if (!text) return 0;
  return text.split('\n').length;
}

const MAX_DIFF_CELLS = 4_000_000;

/** Longest common subsequence length over two line arrays. */
function commonLines(a, b) {
  if (a.length === 0 || b.length === 0) return 0;

  // Very large rewrites: a full DP table would be too slow, so approximate with
  // a line-count intersection. Counting is still far better than guessing.
  if (a.length * b.length > MAX_DIFF_CELLS) {
    const counts = new Map();
    for (const line of a) counts.set(line, (counts.get(line) ?? 0) + 1);

    let shared = 0;
    for (const line of b) {
      const remaining = counts.get(line) ?? 0;
      if (remaining > 0) {
        shared += 1;
        counts.set(line, remaining - 1);
      }
    }

    return shared;
  }

  let previous = new Uint32Array(b.length + 1);
  let current = new Uint32Array(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      current[j] =
        a[i - 1] === b[j - 1]
          ? previous[j - 1] + 1
          : Math.max(previous[j], current[j - 1]);
    }

    [previous, current] = [current, previous];
    current.fill(0);
  }

  return previous[b.length];
}

/**
 * Added/removed line counts between two file versions.
 *
 * Compares real line content, not line positions, so inserting a line in the
 * middle of a file no longer flags every following line as changed.
 */
function diffStats(oldText, newText) {
  const before = oldText ? oldText.split('\n') : [];
  const after = newText ? newText.split('\n') : [];

  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }

  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }

  const removedLines = before.slice(start, endBefore);
  const addedLines = after.slice(start, endAfter);
  const shared = commonLines(removedLines, addedLines);

  return {
    added: addedLines.length - shared,
    removed: removedLines.length - shared,
  };
}

function result(ok, output, context, meta = {}) {
  return { ok, output: clamp(output), context: clamp(context), meta };
}

async function readFileTool(root, args, allowOutside) {
  const target = resolvePath(root, args.path, allowOutside);
  const text = await readFile(target, 'utf8');
  const lines = text.split('\n');
  const offset = Math.max(1, Number(args.offset) || 1);
  const limit = Math.max(1, Number(args.limit) || lines.length);
  const slice = lines.slice(offset - 1, offset - 1 + limit).join('\n');

  return result(
    true,
    slice,
    `File: ${relative(root, target)}\nLines: ${offset}-${offset + lineCount(slice) - 1} of ${lines.length}\n\n${slice}`,
    { path: relative(root, target), lines: lineCount(slice), totalLines: lines.length },
  );
}

async function writeFileTool(root, args, allowOutside) {
  const target = resolvePath(root, args.path, allowOutside);
  let before = '';

  try {
    before = await readFile(target, 'utf8');
  } catch {
    before = '';
  }

  const content = String(args.content ?? '');
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');

  const { added, removed } = diffStats(before, content);
  return result(
    true,
    `+${added} lines -${removed} lines`,
    `Wrote ${relative(root, target)} (+${added} lines, -${removed} lines)`,
    {
      kind: 'write',
      path: relative(root, target),
      added,
      removed,
      lines: lineCount(content),
    },
  );
}

async function editFileTool(root, args, allowOutside) {
  const target = resolvePath(root, args.path, allowOutside);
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

  const { added, removed } = diffStats(before, after);
  return result(
    true,
    `+${added} lines -${removed} lines`,
    `Edited ${relative(root, target)} (+${added} lines, -${removed} lines)`,
    { kind: 'edit', path: relative(root, target), added, removed },
  );
}

async function listFilesTool(root, args, allowOutside) {
  const start = resolvePath(root, args.path ?? '.', allowOutside);
  const depth = Math.max(1, Math.min(6, Number(args.depth) || 2));
  const entries = [];

  async function walk(directory, level) {
    const children = await readdir(directory, { withFileTypes: true });
    children.sort((left, right) => left.name.localeCompare(right.name));

    for (const child of children) {
      if (child.name === 'node_modules' || child.name === '.git') continue;

      const full = resolve(directory, child.name);
      const rel = relative(root, full) || '.';
      entries.push(`${child.isDirectory() ? 'dir ' : 'file'} ${rel}`);

      if (child.isDirectory() && level < depth) {
        await walk(full, level + 1);
      }
    }
  }

  await walk(start, 1);
  return result(true, entries.join('\n'), entries.join('\n'), {
    kind: 'list',
    path: relative(root, start) || '.',
    count: entries.length,
  });
}

function runCommandTool(
  root,
  args,
  { timeoutMs = DEFAULT_TIMEOUT_MS, signal, allowOutside = false } = {},
) {
  const command = String(args.command ?? '').trim();
  if (!command) return Promise.reject(new Error('command must not be empty'));

  const cwd = args.cwd ? resolvePath(root, args.cwd, allowOutside) : root;
  const startedAt = Date.now();

  return new Promise(resolvePromise => {
    const child = exec(
      command,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        signal,
        env: process.env,
      },
      (error, stdout, stderr) => {
        const exitCode =
          typeof error?.code === 'number' ? error.code : error ? 1 : 0;
        const durationMs = Date.now() - startedAt;
        const output = [stdout, stderr].filter(Boolean).join('\n');

        resolvePromise(
          result(
            exitCode === 0,
            output || (exitCode === 0 ? '(no output)' : '(no output)'),
            [
              `Command: ${command}`,
              `Exit code: ${exitCode}`,
              stdout ? `stdout:\n${stdout}` : '',
              stderr ? `stderr:\n${stderr}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            {
              kind: 'command',
              command,
              cwd: relative(root, cwd) || '.',
              exitCode,
              stdout: clamp(stdout),
              stderr: clamp(stderr),
              durationMs,
            },
          ),
        );
      },
    );

    if (signal) {
      signal.addEventListener('abort', () => {
        child.kill('SIGTERM');
      });
    }
  });
}

function getTool(name) {
  return TOOL_DEFINITIONS.find(tool => tool.name === name) ?? null;
}

export function toolsForSession({
  mode,
  trusted,
  permission = PERMISSIONS.WORKSPACE,
  searchEnabled = false,
}) {
  if (mode === 'agent' && trusted) {
    const tools = toolsForPermission(permission);
    return searchEnabled ? tools : tools.filter(tool => tool.name !== 'web_search');
  }

  if (searchEnabled) {
    return TOOL_DEFINITIONS.filter(tool => tool.name === 'web_search');
  }

  return [];
}

async function webSearchTool(args, options) {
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
    return result(false, error.message, `Web search failed: ${error.message}`, {
      kind: 'search',
      error: true,
      provider: options.search?.provider ?? null,
    });
  }
}

/** Execute one tool call. Errors are returned instead of thrown for the agent. */
export async function executeTool(name, args, options = {}) {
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
    switch (name) {
      case 'read_file':
        return await readFileTool(root, args ?? {}, allowOutside);
      case 'write_file':
        return await writeFileTool(root, args ?? {}, allowOutside);
      case 'edit_file':
        return await editFileTool(root, args ?? {}, allowOutside);
      case 'list_files':
        return await listFilesTool(root, args ?? {}, allowOutside);
      case 'run_command':
        return await runCommandTool(root, args ?? {}, { ...options, allowOutside });
      case 'web_search':
        return await webSearchTool(args ?? {}, options);
      default:
        return result(false, `Unsupported tool: ${name}`, `Unsupported tool: ${name}`);
    }
  } catch (error) {
    return result(false, error.message, `Error: ${error.message}`, { kind: 'error' });
  }
}
