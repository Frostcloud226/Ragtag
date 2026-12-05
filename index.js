#!/usr/bin/env node
import React from 'react';
import { render } from 'ink';
import App from './src/App.js';
import { parseArgs } from './src/cli.js';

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
process.stdout.write = (chunk, ...rest) => {
  if (typeof chunk === 'string' && chunk.includes(ALT_SCREEN_ENTER)) {
    return originalWrite.call(
      process.stdout,
      chunk.replaceAll(ALT_SCREEN_ENTER, `${ALT_SCREEN_ENTER}${ALT_SCREEN_HOME}`),
      ...rest,
    );
  }

  return originalWrite.call(process.stdout, chunk, ...rest);
};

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

  // Printed after Ink restores the primary screen, so it stays visible.
  if (result?.message) {
    originalWrite.call(process.stdout, `\n${result.message}\n`);
  }
} finally {
  process.stdout.write = originalWrite;
}
