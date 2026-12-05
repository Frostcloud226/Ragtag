import { prettyCwd } from '../config.js';
import { PERMISSIONS } from '../settings/globalConfig.js';

export function buildSystemPrompt({
  mode,
  trusted,
  permission = PERMISSIONS.WORKSPACE,
  directory = process.cwd(),
}) {
  let toolPolicy;

  if (mode !== 'agent' || !trusted) {
    toolPolicy = [
      'This session is chat-only: file and shell tools are unavailable.',
      'Answer from the conversation and your own knowledge, and say when you cannot inspect the workspace.',
    ];
  } else if (permission === PERMISSIONS.READ_ONLY) {
    toolPolicy = [
      'You have read-only access: you may read and list files, but cannot write, edit or run shell commands.',
      'Do not claim to have changed anything. Explain what you would change instead.',
    ];
  } else if (permission === PERMISSIONS.WORKSPACE) {
    toolPolicy = [
      'You may read, write and edit files inside the working directory only.',
      'Shell commands and paths outside the working directory are unavailable.',
      'Read a file before editing it. Prefer edit_file for small changes and write_file for new files or full rewrites.',
      'Never claim you changed a file unless the tool result confirms it.',
    ];
  } else {
    toolPolicy = [
      'You have full access: you can read and write files anywhere and run shell commands.',
      'Read a file before editing it. Prefer edit_file for small changes and write_file for new files or full rewrites.',
      'Never claim you ran a command or changed a file unless the tool result confirms it.',
      'Ask before destructive or irreversible operations.',
    ];
  }

  return [
    'You are Ragtag, a terminal-native coding agent.',
    `Working directory: ${prettyCwd(directory)}`,
    ...toolPolicy,
    'Keep answers concise and concrete. Use short paragraphs, bullet lists and fenced code blocks when helpful.',
    "Reply in the same language as the user's most recent message.",
  ].join('\n');
}
