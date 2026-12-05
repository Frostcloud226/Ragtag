import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Weekly builds share `package.json` with the release they were cut from, so the
 * package version alone cannot tell them apart. When running from a checkout we
 * defer to `git describe`: `0.2.0` is a release, `0.2.0-12-g1a2b3c4` is twelve
 * commits past it. Anything that is not a checkout falls back to `package.json`,
 * so downloaded archives and npm installs keep showing the real version.
 */
function detectVersion() {
  const override = process.env.RAGTAG_VERSION?.trim();
  if (override) return override;

  const options = {
    cwd: APP_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 2000,
  };

  try {
    // Guard against `npm link` inside someone else's repo: describing that repo
    // would print a version that has nothing to do with this app.
    const toplevel = execFileSync('git', ['rev-parse', '--show-toplevel'], options).trim();
    if (resolve(toplevel) !== APP_ROOT) return pkg.version;

    const described = execFileSync(
      'git',
      ['describe', '--tags', '--always', '--dirty'],
      options,
    ).trim();

    if (!described) return pkg.version;
    // `--always` falls back to a bare abbreviated SHA when no tag is reachable,
    // and a SHA can start with a digit, so require a dotted version shape.
    if (/^v?\d+\.\d+/.test(described)) return described.replace(/^v/, '');

    return `${pkg.version}+${described}`;
  } catch {
    return pkg.version;
  }
}

export const APP_NAME = 'Ragtag';
export const VERSION = detectVersion();
export const MODEL = 'deepseek-chat';

export const USERNAME = (() => {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER || 'there';
  }
})();

/** Collapse the home directory to `~` so any path stays readable. */
export function prettyPath(value) {
  const home = homedir();

  if (value === home) return '~';
  if (value.startsWith(`${home}/`)) return `~${value.slice(home.length)}`;

  return value;
}

/** Collapse the home directory to `~` so the cwd stays readable. */
export function prettyCwd(cwd = process.cwd()) {
  return prettyPath(cwd);
}
