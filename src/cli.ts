const RESUME_FLAGS = new Set(['--resume', '-r']);
const RESUME_PREFIX = '--resume=';

export interface ParsedArgs {
  resume: string | null;
  error: string | null;
}

/**
 * Parse the CLI arguments Ragtag understands.
 *
 * `--resume <id>` (or `-r <id>`, `--resume=<id>`) reopens one previous
 * session. Everything else is ignored for now so unknown flags never crash
 * startup.
 */
export function parseArgs(argv: string[] = process.argv.slice(2)): ParsedArgs {
  const result: ParsedArgs = { resume: null, error: null };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (RESUME_FLAGS.has(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith('-')) {
        result.error = `${arg} requires a session id`;
        continue;
      }

      result.resume = value;
      index += 1;
      continue;
    }

    if (arg.startsWith(RESUME_PREFIX)) {
      const value = arg.slice(RESUME_PREFIX.length).trim();
      if (!value) {
        result.error = '--resume requires a session id';
        continue;
      }

      result.resume = value;
    }
  }

  return result;
}
