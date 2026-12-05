import { readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const APP_NAME = 'Ragtag';
export const VERSION = pkg.version;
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
