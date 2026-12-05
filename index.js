#!/usr/bin/env node
import React from 'react';
import { render } from 'ink';
import App from './src/App.js';

const ALT_SCREEN_ENTER = '\u001B[?1049h';
const ALT_SCREEN_HOME = '\u001B[2J\u001B[H';

// Some terminals keep the previous cursor row when switching to the alternate
// screen. Always clear and home it so the TUI starts at a fixed position.
const originalWrite = process.stdout.write;
process.stdout.write = (chunk, ...args) => {
  if (typeof chunk === 'string' && chunk.includes(ALT_SCREEN_ENTER)) {
    return originalWrite.call(
      process.stdout,
      chunk.replaceAll(ALT_SCREEN_ENTER, `${ALT_SCREEN_ENTER}${ALT_SCREEN_HOME}`),
      ...args,
    );
  }

  return originalWrite.call(process.stdout, chunk, ...args);
};

try {
  const { waitUntilExit } = render(React.createElement(App), {
    // Full-screen TUI: keep previous shell output out of the app and restore it on exit.
    alternateScreen: true,
  });

  await waitUntilExit();
} finally {
  process.stdout.write = originalWrite;
}
