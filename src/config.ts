import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const packageVersion =
  typeof (pkg as { version?: unknown }).version === 'string'
    ? ((pkg as { version: string }).version)
    : '0.0.0';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Weekly builds share `package.json` with the release they were cut from, so the
 * package version alone cannot tell them apart. When running from a checkout we
 * defer to `git describe`: `0.2.0` is a release, `0.2.0-12-g1a2b3c4` is twelve
 * commits past it. Anything that is not a checkout falls back to `package.json`,
 * so downloaded archives and npm installs keep showing the real version.
 */
function detectVersion(): string {
  const override = process.env.RAGTAG_VERSION?.trim();
  if (override) return override;

  const options = {
    cwd: APP_ROOT,
    encoding: 'utf8' as const,
    stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'],
    timeout: 2000,
  };

  try {
    // Guard against `npm link` inside someone else's repo: describing that repo
    // would print a version that has nothing to do with this app.
    const toplevel = execFileSync('git', ['rev-parse', '--show-toplevel'], options).trim();
    if (resolve(toplevel) !== APP_ROOT) return packageVersion;

    const described = execFileSync(
      'git',
      ['describe', '--tags', '--always', '--dirty'],
      options,
    ).trim();

    if (!described) return packageVersion;
    // `--always` falls back to a bare abbreviated SHA when no tag is reachable,
    // and a SHA can start with a digit, so require a dotted version shape.
    if (/^v?\d+\.\d+/.test(described)) return described.replace(/^v/, '');

    return `${packageVersion}+${described}`;
  } catch {
    return packageVersion;
  }
}

export const APP_NAME = 'Ragtag';
export const VERSION = detectVersion();
export const MODEL = 'deepseek-chat';

export const USERNAME: string = (() => {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER || 'there';
  }
})();

/** Collapse the home directory to `~` so any path stays readable. */
export function prettyPath(value: string): string {
  const home = homedir();

  if (value === home) return '~';
  if (value.startsWith(`${home}/`)) return `~${value.slice(home.length)}`;

  return value;
}

/** Collapse the home directory to `~` so the cwd stays readable. */
export function prettyCwd(cwd: string = process.cwd()): string {
  return prettyPath(cwd);
}
