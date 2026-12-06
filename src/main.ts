import React from 'react';
import { render } from 'ink';
import App from './App.js';
import { parseArgs } from './cli.js';

const ALT_SCREEN_ENTER = '\u001B[?1049h';
const ALT_SCREEN_HOME = '\u001B[2J\u001B[H';

const args = parseArgs();
if (args.error) {
  process.stderr.write(`ragtag: ${args.error}\n`);
  process.exit(1);
}

// Some terminals keep the previous cursor row when switching to the alternate
// screen. Always clear and home it so the TUI starts at a fixed position.
const originalWrite = process.stdout.write;
const writeRaw = originalWrite as (...args: unknown[]) => boolean;
process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
  const payload =
    typeof chunk === 'string' && chunk.includes(ALT_SCREEN_ENTER)
      ? chunk.replaceAll(ALT_SCREEN_ENTER, `${ALT_SCREEN_ENTER}${ALT_SCREEN_HOME}`)
      : chunk;

  return writeRaw.call(process.stdout, payload, ...rest);
}) as typeof process.stdout.write;

/** Narrow Ink's untyped `waitUntilExit` result to the summary App exits with. */
function exitMessage(result: unknown): string | null {
  if (typeof result !== 'object' || result === null) {
    return null;
  }

  const { message } = result as { message?: unknown };
  return typeof message === 'string' ? message : null;
}

try {
  const { waitUntilExit } = render(
    React.createElement(App, { resumeSessionId: args.resume }),
    {
      // Full-screen TUI: keep previous shell output out of the app and restore it on exit.
      alternateScreen: true,
      // Exit through App so the session summary survives the alternate screen.
      exitOnCtrlC: false,
    },
  );

  const result = await waitUntilExit();
  const message = exitMessage(result);

  // Printed after Ink restores the primary screen, so it stays visible.
  if (message) {
    originalWrite.call(process.stdout, `\n${message}\n`);
  }
} finally {
  process.stdout.write = originalWrite;
}
