export default {
  name: '简体中文',

  tagline: '草台班子式的开源 AI Coding Agent',
  welcome: ({ username }: { username: string }) => `欢迎回来，${username}。`,
  meta: {
    cwd: '目录',
    model: '模型',
    mode: '模式',
    session: '会话',
  },
  home: {
    noSession: '新对话',
    sessionHint: '/sessions 管理会话',
  },
  mode: {
    agent: 'Agent 模式',
    chat: '仅聊天',
    trusted: '已信任',
    searchOnly: '仅可搜索',
    searchOff: '搜索未配置',
  },
  permission: {
    readonly: '只读',
    workspace: '工作区内',
    full: '完全权限',
  },
  approval: {
    title: '需要你的批准',
    kind: {
      workspace: '越出工作区',
      'high-risk': '高危命令',
      network: '需要联网',
      shell: 'shell 语法',
      destructive: '破坏性写入',
    },
    command: '命令',
    cwd: '目录',
    target: '目标路径',
    outside: '工作目录之外',
    reason: '执行理由',
    detail: '触发规则',
    hints: 'y 仅允许这一次 · n / esc 拒绝',
  },
  status: {
    notConnected: '未连接',
    ready: '就绪',
    missingKey: '未设置 API Key',
    noModel: '未选择模型',
  },
  placeholder: '试试「解释一下这个代码库」',  input: {
    completeHint: 'tab 补全 · ↑/↓ 选择 · enter 直接发送',
    completeHintMore: ({ hint, count }: { hint: string; count: number }) => `${hint} · 还有 ${count} 项`,
  },

  footer: {
    help: '帮助',
    config: '设置',
    model: '模型',
    mode: '模式',
    language: '语言',
    exit: 'ctrl+c / ctrl+d 连按两次退出',
  },

  exit: {
    confirm: ({ key }: { key: string }) => `再按一次 ctrl+${key} 退出。`,
    session: ({ title, id }: { title: string; id: string }) => `会话已保存：${title}（${id}）`,
    resume: ({ id }: { id: string }) => `下次运行 ragtag --resume ${id} 即可重新进入，也可以在新会话里用 /sessions 选择。`,
  },

  panel: {
    scrollHint: '↑/↓ 滚动 · esc 或 q 关闭',
    help: {
      title: '帮助',
      subtitle: '命令、快捷键与面板操作说明。',
      sections: {
        commands: '命令',
        shortcuts: '快捷键',
      },
      commands: {
        help: {
          usage: '/help',
          description: '打开此帮助面板。',
        },
        config: {
          usage: '/config',
          description: '打开设置，管理供应商、模型和输出格式。',
        },
        mode: {
          usage: '/mode',
          description: '为当前目录切换 Agent 模式 / 仅聊天模式。',
        },
        lang: {
          usage: '/lang [en|zh]',
          description: '切换界面语言，并写入全局配置。',
        },
        model: {
          usage: '/model',
          description: '为当前供应商选择模型。',
        },
        chat: {
          usage: '/chat',
          description: '打开当前会话的对话记录。',
        },
        new: {
          usage: '/new',
          description: '开始一个新会话，旧会话会保留在历史中。',
        },
        sessions: {
          usage: '/sessions',
          description: '查看此目录的会话列表，继续、删除或新建会话。',
        },
        clear: {
          usage: '/clear',
          description: '清空当前会话的消息，会话本身仍保留。',
        },
      },
      shortcuts: {
        escape: {
          keys: 'esc',
          description: '关闭面板或取消对话框；在首页和对话页 esc 不再生效。',
        },
        ctrlC: {
          keys: 'ctrl+c / ctrl+d',
          description: '退出 Ragtag；同一按键需连按两次确认。',
        },
        arrows: {
          keys: '↑ / ↓',
          description: '滚动面板或选择选项；在输入框中切换命令联想项。',
        },
        tab: {
          keys: 'tab',
          description: '补全输入框中的 / 命令或命令参数。',
        },
        enter: {
          keys: 'enter',
          description: '确认当前选中的选项。',
        },
      },
    },
    config: {
      title: '设置',
      sections: {
        general: '通用',
        model: '模型服务',
        webSearch: '联网搜索',
        directory: '当前目录',
        files: '配置文件',
      },
      items: {
        language: {
          label: '语言',
          description: '界面语言。修改后会保存到全局配置。',
        },
        outputFormat: {
          label: '输出格式',
          description: '选择对话显示的信息量：标准、扩展或详细。',
        },
        providerName: {
          label: '供应商名称',
          description: '当前供应商的显示名称。',
          editHint: '输入供应商名称后按 enter。esc 取消。',
          editFooter: 'enter 保存 · esc 取消',
        },
        model: {
          label: '模型',
          description: '为当前供应商选择模型。打开模型列表，也支持自定义模型 ID。',
        },
        thinking: {
          label: '思考深度',
          description:
            '推理深度。OpenAI 格式会发送 reasoning_effort，Anthropic 格式会发送 thinking 预算。',
        },
        provider: {
          label: '供应商',
          description: '当前供应商。每个供应商分别保存接口地址、Key、格式和模型。',
        },
        providerFormat: {
          label: '接口格式',
          description: '当前供应商使用的 API 协议格式。',
        },
        baseUrl: {
          label: 'Base URL',
          description: 'OpenAI 或 Anthropic 兼容的 API 地址，包含 /v1。',
          editHint: '输入 Base URL 后按 enter。esc 取消。',
          editFooter: 'enter 保存 · esc 取消',
        },
        apiKey: {
          label: 'API Key',
          description:
            '保存在本机 ~/.ragtag/config.json（权限 0600）。留空则保持当前 Key 不变。',
          editHint: '粘贴 API Key 后按 enter。留空保持当前 Key。esc 取消。',
          editFooter: 'enter 保存 · esc 取消 · 留空保持当前 Key',
          placeholder: '粘贴 API Key',
        },
        clearApiKey: {
          label: '清除 API Key',
          description: '删除当前供应商已保存的 API Key。',
        },
        addProvider: {
          label: '添加供应商',
          description: '新建一个 OpenAI 格式的供应商，然后修改它的 Base URL 和 API Key。',
        },
        webSearchProvider: {
          label: '供应商',
          description:
            'web_search 工具使用的搜索后端。关闭即禁用联网搜索；配置后仅聊天模式也可以使用搜索。',
        },
        webSearchApiKey: {
          label: '{provider} API Key',
          description: '保存在本机 ~/.ragtag/config.json（权限 0600）。留空则保持当前 Key 不变。',
          editHint: '粘贴搜索 API Key 后按 enter。留空保持当前 Key。esc 取消。',
          editFooter: 'enter 保存 · esc 取消 · 留空保持当前 Key',
        },
        webSearchBaseUrl: {
          label: '搜索 Base URL',
          description: '可选：覆盖当前搜索后端的接口地址。留空使用默认地址。',
          descriptionRequired: 'SearXNG 实例地址。该实例需要允许 JSON 输出格式。',
          editHint: '输入搜索接口地址后按 enter。esc 取消。',
          editFooter: 'enter 保存 · esc 取消 · 留空恢复默认',
        },
        clearWebSearchKey: {
          label: '清除 {provider} Key',
          description: '删除当前搜索供应商已保存的 API Key。',
        },
        webSearchMaxResults: {
          label: '搜索结果数',
          description: '每次搜索最多返回给模型的结果数量。',
        },
        permission: {
          label: '权限',
          description:
            'Agent 在此目录可以做什么：只读；工作区内读写并运行受限于此目录的终端命令；或不受限的文件系统与 shell 权限。',
        },
        mode: {
          label: '模式',
          description: '当前目录的 Agent / 仅聊天模式。按 enter 打开模式与信任确认。',
        },
      },
      labels: {
        globalFile: '全局',
        projectFile: '项目',
      },
      values: {
        standard: '标准',
        expanded: '扩展',
        detailed: '详细',
        off: '关闭',
        low: '低',
        medium: '中',
        high: '高',
        formatOpenAI: 'OpenAI 格式',
        formatAnthropic: 'Anthropic 格式',
        notSet: '未设置',
        apiKeySet: '已设置 ••••••••',
        results: ({ count }: { count: number }) => `${count} 条结果`,
      },
      status: {
        saved: '已保存',
        saveFailed: '保存失败',
      },
      hints: '↑/↓ 选择 · enter 编辑 · ←/→ 修改 · esc 关闭',
    },
    models: {
      title: '选择模型',
      subtitle: ({ provider }: { provider: string }) => `供应商：${provider}`,
      loading: '正在获取模型列表…',
      empty: '没有获取到模型。按 r 刷新，或按 c 输入自定义模型。',
      error: ({ message }: { message: string }) => `获取模型失败：${message}`,
      noKey: '请先为该供应商设置 API Key。',
      custom: '自定义模型…',
      customHint: '输入模型 ID 后按 enter 添加并使用。esc 取消。',
      customPlaceholder: '例如 gpt-4.1',
      current: '当前',
      refresh: '刷新',
      hints: '↑/↓ 选择 · enter 使用 · r 刷新 · c 自定义 · esc 返回',
      count: ({ count }: { count: number }) => `${count} 个模型`,
    },
    sessions: {
      title: '会话',
      subtitle: '此目录的历史会话。选择一个继续，或按 n 新建。',
      empty: '还没有历史会话。按 n 新建一个。',
      untitled: '未命名会话',
      current: '当前',
      turns: ({ count }: { count: number }) => `${count} 条消息`,
      count: ({ count }: { count: number }) => `${count} 个会话`,
      deleteConfirm: '再按一次 d 确认删除',
      hints: '↑/↓ 选择 · enter 打开 · d 删除 · n 新建 · esc 关闭',
    },
  },

  output: {
    thinking: '思考中',
    tools: {
      writeFile: '写入文件',
      editFile: '编辑文件',
      readFile: '读取文件',
      listFiles: '列出文件',
      runCommand: '终端',
      webSearch: '联网搜索',
    },
    running: '运行中…',
    searchResults: ({ count }: { count: number }) => `${count} 条结果`,
    linesChanged: ({ added, removed }: { added: number; removed: number }) => `+${added} 行 -${removed} 行`,
    linesAdded: ({ count }: { count: number }) => `+${count} 行`,
    linesRemoved: ({ count }: { count: number }) => `-${count} 行`,
    diffHidden: ({ count }: { count: number }) => `其余 ${count} 行`,
    linesRead: ({ count }: { count: number }) => `${count} 行`,
    items: ({ count }: { count: number }) => `${count} 项`,
    exitCode: ({ code }: { code: number }) => `Exit Code: ${code}`,
    exited: '退出',
    approvedOnce: '已批准一次（越出工作区限制）',
    failed: '异常退出',
    failedWith: ({ message }: { message: string }) => `失败：${message}`,
    done: '完成',
    duration: '耗时',
    args: {
      path: '路径',
      command: '命令',
      cwd: '目录',
      reason: '理由',
      query: '查询',
      depth: '深度',
      offset: '起始行',
      limit: '行数',
      content: '内容',
    },
    tokens: ({ input, output }: { input: number; output: number }) => `tokens：${input} 输入 / ${output} 输出`,
  },

  chat: {
    placeholder: '给模型发消息…',
    runningPlaceholder: '生成中… ctrl+c 取消',
    missingKey: '请先在 /config 中设置 API Key。',
    missingModel: '请先在 /config 中选择模型。',
    error: ({ message }: { message: string }) => `请求失败：${message}`,
    cancelled: '已取消生成。',
    footer: 'PgUp/PgDn 滚动 · /new 新会话 · /sessions 切换 · ctrl+c / ctrl+d 连按两次退出',
    session: ({ provider, model }: { provider: string; model: string }) => `${provider} · ${model}`,
  },

  notices: {
    stub: 'Agent 尚未接入 —— 目前只是首页 UI。',
    languageChanged: ({ language }: { language: string }) => `已切换语言：${language}。`,
    languageSaveFailed: '语言已在本会话切换，但无法写入 ~/.ragtag/config.json。',
    unknownLocale: ({ value }: { value: string }) => `不支持的语言「${value}」。可用：/lang en 或 /lang zh。`,
    unknownCommand: ({ command }: { command: string }) => `未知命令 ${command}。试试 /help。`,
    cleared: '当前会话已清空。',
    noHistory: '此目录还没有保存的对话。',
    newSession: '已开始新会话，旧会话保留在 /sessions 中。',
    sessionOpened: ({ title }: { title: string }) => `已打开会话：${title}。`,
    sessionDeleted: '会话已删除。',
    sessionDeleteFailed: '无法删除会话。',
    sessionOpenFailed: '无法打开会话。',
    sessionCreateFailed: '无法创建新会话。',
    sessionResumeMissing: ({ id }: { id: string }) => `没有找到会话 ${id}，已进入新会话。`,
  },

  onboarding: {
    mode: {
      title: '你想以哪种方式开始？',
      subtitle: '为当前目录选择一种模式，之后可以用 /mode 修改。',
      agent: {
        label: 'Agent 模式',
        description: '可读取此目录中的文件、运行命令并使用工具。',
      },
      chat: {
        label: '仅聊天',
        description: '像 C 端 App 一样聊天。仅可使用搜索工具，无法访问文件或终端。',
      },
    },
    trust: {
      title: '是否信任此目录？',
      pathLabel: '目录',
      description:
        'Agent 模式可以在这里读取和修改文件、运行命令。请只信任你了解内容的目录。',
      yes: {
        label: '是，我信任此目录',
        description: '为此目录启用 Agent 模式。',
      },
      no: {
        label: '否，改用仅聊天模式',
        description: '不使用文件、终端等工具，仅可搜索和聊天。',
      },
    },
    permission: {
      title: 'Agent 权限',
      subtitle: '选择 Agent 在此目录可以做什么。',
      readonly: {
        label: '只读',
        description: '可以读取和列出文件；不能写入、编辑或运行终端命令。',
      },
      workspace: {
        label: '工作区内',
        description:
          '可以在当前目录内读取、写入、编辑文件，并运行受限于此目录的终端命令；不能使用管道、重定向、通配符等 shell 语法，也不能访问目录外路径。',
      },
      full: {
        label: '完全权限',
        description: '可以读写任意路径并运行任意终端命令（不经沙箱）。仅用于你完全信任的项目。',
      },
    },
    hints: {
      mode: '↑/↓ 选择 · enter 确认 · esc 取消',
      trust: '↑/↓ 选择 · enter 确认 · esc 返回',
      permission: '↑/↓ 选择 · enter 确认 · esc 返回',
    },
    ready: {
      agent: 'Agent 模式已启用 —— 已信任此目录。',
      agentPermission: ({ permission }: { permission: string }) => `Agent 模式已启用 —— ${permission}。`,
      chat: '仅聊天模式已启用 —— 仅可使用搜索工具。',
    },
    saveFailed: '无法保存选择，本次会话仍会生效。',
    projectFailed: '模式已保存，但无法在此目录创建 .ragtag。',
  },
};
