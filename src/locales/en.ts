export default {
  name: 'English',

  tagline: 'A ragtag open-source AI coding agent',
  welcome: ({ username }: { username: string }) => `Welcome back, ${username}.`,
  meta: {
    cwd: 'cwd',
    model: 'model',
    mode: 'mode',
    session: 'session',
  },
  home: {
    noSession: 'New conversation',
    sessionHint: '/sessions to manage',
  },
  mode: {
    agent: 'Agent mode',
    chat: 'Chat only',
    trusted: 'trusted',
    searchOnly: 'search only',
    searchOff: 'search not configured',
  },
  permission: {
    readonly: 'Read only',
    workspace: 'Workspace only',
    full: 'Full access',
  },
  approval: {
    title: 'Approval required',
    kind: {
      workspace: 'crosses the workspace',
      'high-risk': 'high-risk command',
      network: 'network access',
      shell: 'shell syntax',
      destructive: 'destructive write',
    },
    command: 'command',
    cwd: 'directory',
    target: 'target path',
    outside: 'outside the working directory',
    reason: 'reason',
    detail: 'flagged for',
    hints: 'y allow this one command · n / esc deny',
  },
  status: {
    notConnected: 'not connected',
    ready: 'ready',
    missingKey: 'API key not set',
    noModel: 'no model selected',
  },
  placeholder: 'Try "explain this codebase"',

  input: {
    completeHint: 'tab complete · ↑/↓ pick · enter sends as typed',
    completeHintMore: ({ hint, count }: { hint: string; count: number }) => `${hint} · ${count} more`,
  },

  footer: {
    help: 'help',
    config: 'settings',
    model: 'model',
    mode: 'mode',
    language: 'language',
    exit: 'ctrl+c / ctrl+d twice to exit',
  },

  exit: {
    confirm: ({ key }: { key: string }) => `Press ctrl+${key} again to exit.`,
    session: ({ title, id }: { title: string; id: string }) => `Session kept: ${title} (${id}).`,
    resume: ({ id }: { id: string }) => `Next time run: ragtag --resume ${id} — or pick it in /sessions.`,
  },

  panel: {
    scrollHint: '↑/↓ scroll · esc or q close',
    help: {
      title: 'Help',
      subtitle: 'Commands, shortcuts, and how the panels work.',
      sections: {
        commands: 'Commands',
        shortcuts: 'Shortcuts',
      },
      commands: {
        help: {
          usage: '/help',
          description: 'Open this help panel.',
        },
        config: {
          usage: '/config',
          description: 'Open settings, providers and models.',
        },
        mode: {
          usage: '/mode',
          description: 'Switch Agent / chat-only mode for this directory.',
        },
        lang: {
          usage: '/lang [en|zh]',
          description: 'Switch the interface language and save it globally.',
        },
        model: {
          usage: '/model',
          description: 'Choose a model for the active provider.',
        },
        chat: {
          usage: '/chat',
          description: 'Open the current conversation transcript.',
        },
        new: {
          usage: '/new',
          description: 'Start a new conversation; the previous one stays in history.',
        },
        sessions: {
          usage: '/sessions',
          description: 'List this directory\'s sessions to resume, delete, or start one.',
        },
        clear: {
          usage: '/clear',
          description: 'Clear the current conversation messages, keeping the session.',
        },
      },
      shortcuts: {
        escape: {
          keys: 'esc',
          description:
            'Close a panel or cancel a dialog. On the home and chat screens esc does nothing.',
        },
        ctrlC: {
          keys: 'ctrl+c / ctrl+d',
          description: 'Exit Ragtag; press the same key twice to confirm.',
        },
        arrows: {
          keys: '↑ / ↓',
          description: 'Scroll a panel or move through options; picks a completion in the prompt.',
        },
        tab: {
          keys: 'tab',
          description: 'Complete a slash command or command argument in the prompt.',
        },
        enter: {
          keys: 'enter',
          description: 'Confirm the highlighted option.',
        },
      },
    },
    config: {
      title: 'Settings',
      sections: {
        general: 'General',
        model: 'Model service',
        webSearch: 'Web search',
        directory: 'This directory',
        files: 'Config files',
      },
      items: {
        language: {
          label: 'Language',
          description: 'Interface language. The choice is saved to the global config.',
        },
        outputFormat: {
          label: 'Output format',
          description: 'Choose how much detail the conversation shows.',
        },
        providerName: {
          label: 'Provider name',
          description: 'Display name for the active provider.',
          editHint: 'Type a provider name and press enter. esc cancels.',
          editFooter: 'enter save · esc cancel',
        },
        model: {
          label: 'Model',
          description:
            'Choose a model for the active provider. Opens the model list; custom model ids are supported.',
        },
        thinking: {
          label: 'Thinking',
          description:
            'Reasoning depth. OpenAI-format providers receive reasoning_effort; Anthropic-format providers receive a thinking budget.',
        },
        provider: {
          label: 'Provider',
          description:
            'Active model provider. Each provider keeps its own endpoint, key, format and model.',
        },
        providerFormat: {
          label: 'API format',
          description: 'Wire format used by the active provider.',
        },
        baseUrl: {
          label: 'Base URL',
          description: 'OpenAI- or Anthropic-compatible API base URL, including /v1.',
          editHint: 'Type a base URL and press enter. esc cancels.',
          editFooter: 'enter save · esc cancel',
        },
        apiKey: {
          label: 'API key',
          description:
            'Stored locally in ~/.ragtag/config.json with mode 0600. Leave empty to keep the current key.',
          editHint:
            'Paste the API key and press enter. Leave empty to keep the current key. esc cancels.',
          editFooter: 'enter save · esc cancel · empty keeps current key',
          placeholder: 'paste API key',
        },
        clearApiKey: {
          label: 'Clear API key',
          description: 'Remove the stored API key for the active provider.',
        },
        addProvider: {
          label: 'Add provider',
          description: 'Create another OpenAI-format provider, then edit its Base URL and API key.',
        },
        webSearchProvider: {
          label: 'Provider',
          description:
            'Backend used by the web_search tool. Off disables web search; chat-only sessions can still search when a provider is configured.',
        },
        webSearchApiKey: {
          label: '{provider} API key',
          description:
            'Stored locally in ~/.ragtag/config.json with mode 0600. Leave empty to keep the current key.',
          editHint:
            'Paste the search API key and press enter. Leave empty to keep the current key. esc cancels.',
          editFooter: 'enter save · esc cancel · empty keeps current key',
        },
        webSearchBaseUrl: {
          label: 'Search Base URL',
          description:
            'Optional endpoint override for the selected search backend. Leave empty to use the default.',
          descriptionRequired:
            'SearXNG instance URL. The instance must allow the JSON output format.',
          editHint: 'Type the search endpoint and press enter. esc cancels.',
          editFooter: 'enter save · esc cancel · empty resets to default',
        },
        clearWebSearchKey: {
          label: 'Clear {provider} key',
          description: 'Remove the stored API key for this search provider.',
        },
        webSearchMaxResults: {
          label: 'Search results',
          description: 'Maximum number of results returned to the model per search.',
        },
        permission: {
          label: 'Permission',
          description:
            'What Agent mode may do here: read only, read/write plus workspace-confined terminal, or unrestricted filesystem and shell access.',
        },
        mode: {
          label: 'Mode',
          description:
            'Agent or chat-only mode for this directory. Press enter to open the mode and trust dialog.',
        },
      },
      labels: {
        globalFile: 'Global',
        projectFile: 'Project',
      },
      values: {
        standard: 'standard',
        expanded: 'expanded',
        detailed: 'detailed',
        off: 'off',
        low: 'low',
        medium: 'medium',
        high: 'high',
        formatOpenAI: 'OpenAI format',
        formatAnthropic: 'Anthropic format',
        notSet: 'not set',
        apiKeySet: 'set ••••••••',
        results: ({ count }: { count: number }) => `${count} results`,
      },
      status: {
        saved: 'saved',
        saveFailed: 'could not save',
      },
      hints: '↑/↓ select · enter edit · ←/→ change · esc close',
    },
    models: {
      title: 'Select model',
      subtitle: ({ provider }: { provider: string }) => `Provider: ${provider}`,
      loading: 'Fetching models…',
      empty: 'No models returned. Press r to refresh or c to enter a custom model.',
      error: ({ message }: { message: string }) => `Could not fetch models: ${message}`,
      noKey: 'Set an API key for this provider before fetching models.',
      custom: 'Custom model…',
      customHint: 'Type a model id and press enter to add and use it. esc cancels.',
      customPlaceholder: 'e.g. gpt-4.1',
      current: 'current',
      refresh: 'refresh',
      hints: '↑/↓ select · enter use · r refresh · c custom · esc back',
      count: ({ count }: { count: number }) => `${count} models`,
    },
    sessions: {
      title: 'Sessions',
      subtitle: 'Past conversations in this directory. Pick one to resume, or press n for a new one.',
      empty: 'No saved sessions yet. Press n to start one.',
      untitled: 'Untitled session',
      current: 'current',
      turns: ({ count }: { count: number }) => `${count} messages`,
      count: ({ count }: { count: number }) => `${count} sessions`,
      deleteConfirm: 'Press d again to delete',
      hints: '↑/↓ select · enter resume · d delete · n new · esc close',
    },
  },

  output: {
    thinking: 'Thinking',
    tools: {
      writeFile: 'Write file',
      editFile: 'Edit file',
      readFile: 'Read file',
      listFiles: 'List files',
      runCommand: 'Terminal',
      webSearch: 'Web search',
    },
    running: 'running…',
    searchResults: ({ count }: { count: number }) => `${count} results`,
    linesChanged: ({ added, removed }: { added: number; removed: number }) => `+${added} lines -${removed} lines`,
    linesAdded: ({ count }: { count: number }) => `+${count} lines`,
    linesRemoved: ({ count }: { count: number }) => `-${count} lines`,
    diffHidden: ({ count }: { count: number }) => `${count} more lines`,
    linesRead: ({ count }: { count: number }) => `${count} lines`,
    items: ({ count }: { count: number }) => `${count} items`,
    exitCode: ({ code }: { code: number }) => `Exit Code: ${code}`,
    exited: 'Exited',
    approvedOnce: 'Approved once (outside the workspace guards)',
    failed: 'Failed',
    failedWith: ({ message }: { message: string }) => `failed: ${message}`,
    done: 'done',
    duration: 'duration',
    args: {
      path: 'path',
      command: 'command',
      cwd: 'cwd',
      reason: 'reason',
      query: 'query',
      depth: 'depth',
      offset: 'offset',
      limit: 'limit',
      content: 'content',
    },
    tokens: ({ input, output }: { input: number; output: number }) => `tokens: ${input} in / ${output} out`,
  },

  chat: {
    placeholder: 'Message the model…',
    runningPlaceholder: 'Generating… ctrl+c cancels',
    missingKey: 'Set an API key in /config before sending a message.',
    missingModel: 'Choose a model in /config before sending a message.',
    error: ({ message }: { message: string }) => `Request failed: ${message}`,
    cancelled: 'Generation cancelled.',
    footer: 'PgUp/PgDn scroll · /new new · /sessions switch · ctrl+c / ctrl+d ×2 to exit',
    session: ({ provider, model }: { provider: string; model: string }) => `${provider} · ${model}`,
  },

  notices: {
    stub: 'Agent loop is not connected yet — this is just the home screen.',
    languageChanged: ({ language }: { language: string }) => `Language switched to ${language}.`,
    languageSaveFailed:
      'Language switched for this session, but could not be saved to ~/.ragtag/config.json.',
    unknownLocale: ({ value }: { value: string }) => `Unknown language "${value}". Try /lang en or /lang zh.`,
    unknownCommand: ({ command }: { command: string }) => `Unknown command ${command}. Try /help.`,
    cleared: 'Current conversation cleared.',
    noHistory: 'No saved conversation for this directory yet.',
    newSession: 'Started a new conversation; the previous one is in /sessions.',
    sessionOpened: ({ title }: { title: string }) => `Resumed conversation: ${title}.`,
    sessionDeleted: 'Session deleted.',
    sessionDeleteFailed: 'Could not delete the session.',
    sessionOpenFailed: 'Could not open the session.',
    sessionCreateFailed: 'Could not start a new session.',
    sessionResumeMissing: ({ id }: { id: string }) => `Session ${id} was not found, starting a new conversation.`,
  },

  onboarding: {
    mode: {
      title: 'How would you like to work?',
      subtitle: 'Pick a mode for this directory. You can change it later with /mode.',
      agent: {
        label: 'Agent mode',
        description: 'Read files, run commands, and use tools in this directory.',
      },
      chat: {
        label: 'Chat only',
        description: 'Chat like a consumer app. Search only — no file or shell access.',
      },
    },
    trust: {
      title: 'Do you trust this directory?',
      pathLabel: 'directory',
      description:
        'Agent mode can read and edit files and run commands here. Only trust directories whose contents you know.',
      yes: {
        label: 'Yes, I trust this directory',
        description: 'Enable Agent mode for this directory.',
      },
      no: {
        label: 'No, continue in chat-only mode',
        description: 'Chat without file, shell, or other tools. Search only.',
      },
    },
    permission: {
      title: 'Agent permissions',
      subtitle: 'Choose what the agent may do in this directory.',
      readonly: {
        label: 'Read only',
        description: 'Read and list files. No writes, edits or terminal.',
      },
      workspace: {
        label: 'Workspace only',
        description:
          'Read, write and edit files inside this directory, and run terminal commands confined to it. No pipes, redirects, globs or paths outside it.',
      },
      full: {
        label: 'Full access',
        description:
          'Read/write anywhere and run any shell command, unsandboxed. Only use it for projects you completely trust.',
      },
    },
    hints: {
      mode: '↑/↓ select · enter confirm · esc cancel',
      trust: '↑/↓ select · enter confirm · esc back',
      permission: '↑/↓ select · enter confirm · esc back',
    },
    ready: {
      agent: 'Agent mode enabled — this directory is trusted.',
      agentPermission: ({ permission }: { permission: string }) => `Agent mode enabled — ${permission}.`,
      chat: 'Chat-only mode enabled — search only, no other tools.',
    },
    saveFailed: 'Could not save your choice; it only applies to this session.',
    projectFailed: 'Mode saved, but could not create the .ragtag directory here.',
  },
};
