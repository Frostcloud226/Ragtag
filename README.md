<p align="center">
  <img src="assets/logo.svg" alt="Ragtag" width="720">
</p>

# Ragtag

Ragtag 是一个终端原生的 AI Coding Agent，使用 [Ink](https://github.com/vadimdemedes/ink)（React for CLI）和 [@inkjs/ui](https://github.com/vadimdemedes/ink-ui) 构建。支持 OpenAI / Anthropic 两种 API 格式、多供应商、多模型、自定义模型 ID、思考深度，以及三种对话输出格式。

> [!WARNING]
> **请把本仓库当作学习与快速实验的玩具，不要用在高度机密或专业场景。**
>
> - 这是一个 AI 编写、AI 维护的实验项目，维护者几乎都是没什么经验的学生。
> - **正式版也不等于安全**：正式版只做了稳定性检查（能跑、权限模型未退化、测试全绿），**没有做过任何安全性审计**。没有渗透测试，没有威胁建模，没有代码审计报告。
> - 它可以读写文件、执行终端命令。请自己承担后果：先在无关紧要的目录、无关紧要的机器上试，别让它碰到生产环境、真实密钥、客户数据或你的毕业设计。
> - 本项目按「现状」提供，不附带任何担保。**如果你因使用它造成任何损失、数据丢失、密钥泄露或业务中断，我们无能为力，也负不了责任。**

## 项目定位

Ragtag 是一个 **由 AI 从零编写、并由 AI 持续维护** 的实验性项目。它的目标不是做成一个普通的人类维护的开源项目，而是尽可能让 Agent 参与甚至接管自身的开发。

因此采用一条很离谱但明确的贡献策略：

- **想法不限**：再离谱、再天马行空的脑洞都来者不拒
- **但必须测试通过**：PR 上 CI 必须绿（`npm test`），红着的一律不合并
- 拒绝无效代码：不能跑的死代码、半成品桩子、注释掉的脚手架，直接关掉
- 只要不是**恶意代码**（后门、窃取密钥、破坏用户数据等），也不是**与项目无关的代码/广告/垃圾内容**，且测试通过，PR 原则上直接通过
- 不要求人类风格的完美设计或历史包袱兼容
- 允许实验性、激进、甚至“先合了再说”的改动；出问题再让 AI 修
- 安全边界优先于代码风格：权限、密钥、破坏性操作仍然必须受控

欢迎直接把 PR 丢进来。

更完整的贡献约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 功能

- **多供应商 / 多模型**：内置 OpenAI 与 Anthropic 预设，可继续添加自定义供应商
- **两种 API 格式**：OpenAI `chat/completions` 与 Anthropic `messages`，统一流式解析
- **模型列表**：从供应商 `GET /models` 拉取，也支持输入任意自定义模型 ID
- **思考深度**：关闭 / 低 / 中 / 高；OpenAI 格式映射为 `reasoning_effort`，Anthropic 格式映射为 `thinking.budget_tokens`
- **联网搜索**：内置 `web_search` 工具，支持 Tavily / Brave / Exa / Serper / Bocha / Kimi / DeepSeek / 智谱 / SearXNG；与模型供应商解耦，仅聊天模式也可用
- **三种输出格式**：标准、扩展、详细
- **Markdown 渲染**：回答里的标题、列表、引用、表格、链接和行内样式会渲染成终端样式，代码块保留缩进并单独着色；流式输出中途未闭合的代码块也能正确处理
- **Agent 安全等级**：只读 / 工作区内 / 完全权限，工具集随等级收紧
- **Agent 工具**：读取 / 写入 / 编辑文件、列出目录、运行终端命令（仅 Agent 模式；命令仅完全权限可用）、联网搜索（所有模式可用，需配置搜索后端）
- **对话持久化**：每个会话单独写入 `.ragtag/sessions/<id>.jsonl`，支持多会话历史、按 id 恢复、随时切换
- **多会话管理**：`/new` 开新会话，`/sessions` 切换 / 继续 / 删除历史会话，退出时打印当前会话 id，下次可用 `--resume <id>` 重新进入，不再需要手动删历史文件
- **流式输出**：文本与思考链实时渲染，工具调用与结果以卡片形式展示
- **命令补全**：输入 `/` 即出现命令联想，`↑/↓` 选择、`tab` 补全，回车也能直接运行唯一前缀（`/se` → `/sessions`）
- **面板式设置**：`/config`、`/model`、`/sessions`、`/help` 都使用全屏圆角面板

## 版本与安装

Ragtag 只有一条代码线 `dev`，但对外发两个通道。**正式版不是另一份代码**，而是通过了发布检查（稳定性检查，不是安全审计）、在开发版里放熟了的某个提交。

| 通道 | 引用 | 说明 |
| --- | --- | --- |
| 正式版 | `master` 分支、`v0.2.0` 这样的 tag | 相对稳定，适合尝鲜和轻量使用；仍不适用于生产或敏感场景 |
| 开发版 | `dev` 分支、每周五自动构建 | 走在前头，可能坏，抢先体验用 |

```bash
# 正式版（相对稳定）
git clone -b master https://github.com/Frostcloud226/Ragtag
cd Ragtag && npm install && npm start

# 开发版
git clone https://github.com/Frostcloud226/Ragtag
cd Ragtag && npm install && npm start
```

启动时横幅显示的版本号取自 `git describe`（去掉开头的 `v`）：例如正式版显示 `0.2.0`；开发版可能是 `0.2.0-12-g1a2b3c4`（正式版之后又有 12 个提交），也可能是每周构建的 `0.3.0-next.20261205`（tag 名，后面可能再带 `-N-g<sha>`）。报问题时把这行贴出来，就能定位到你实际跑的代码。

## 运行

```bash
npm install
npm start
```

要求 Node.js >= 22。

- `ctrl+c` / `ctrl+d` 退出，需同一个按键连按两次确认；`esc` 只在配置、帮助、模型、会话等面板和对话框中用来关闭/返回
- 对话生成中第一次按 `ctrl+c` 会取消生成，再按一次 `ctrl+c` 退出
- 每次启动都会进入一个**新会话**；退出时会打印当前会话的名字和 id
- `npm start -- --resume <id>`（安装后为 `ragtag --resume <id>`）重新进入指定会话；也可以在新会话里用 `/sessions` 选择
- 输入框里敲 `/` 触发命令联想，`↑/↓` 选择、`tab` 补全（详见「命令补全」）
- 启动时进入备用屏幕，退出后恢复原终端内容
- 终端宽度不足 62 列时切换为紧凑版 Logo
- 运行测试：`npm test`

## 首次运行与模式

首次在某个目录启动时，会询问进入哪种模式：

- **Agent 模式**：确认信任目录后，再选择权限等级：
  - **只读**：读取 / 列出文件，不能写入、编辑或运行命令
  - **工作区内**：在当前目录内读写 / 编辑文件，不能运行终端命令或访问目录外路径
  - **完全权限**：可读写任意路径并运行终端命令
- **仅聊天**：只与模型对话，不开放文件、终端工具。
- 在信任询问中选择「否」会回落到仅聊天模式。

选择会按目录持久化，之后在同一目录启动不再询问。想重新选择时执行 `/mode`，权限也可以随时在 `/config` 中切换。

## 配置 AI

打开 `/config` 设置面板，`↑/↓` 选择、`←/→` 切换、`enter` 编辑：

- **供应商**：在已配置供应商之间切换；可修改供应商显示名称
- **模型**：打开模型选择面板 `/model`
- **思考深度**：关闭 / 低 / 中 / 高（默认关闭，只对支持推理的模型开启）
- **接口格式**：OpenAI 格式 / Anthropic 格式
- **Base URL**：例如 `https://api.openai.com/v1`、`https://api.anthropic.com/v1`
- **API Key**：保存在本机全局配置中；留空编辑会保持当前 Key，也可在设置中清除
- **添加供应商**：新建一个 OpenAI 格式的自定义供应商
- **联网搜索**：选择搜索后端、填写 Key / Base URL、调整结果数
- **输出格式**：标准 / 扩展 / 详细
- 语言和当前目录模式也在这里修改

`/model` 面板会：

- 读取供应商的模型列表（`GET /models`）
- `r` 刷新列表
- `enter` 使用选中的模型
- `c` 输入自定义模型 ID，添加后立即使用

API Key 以 0600 权限保存在 `~/.ragtag/config.json`。如果使用本地 OpenAI 兼容服务（`localhost` / `127.0.0.1`），可以不填 Key。

## 内置供应商预设

默认配置已包含以下供应商，API Key 留空；在 `/config` 中填入 Key 后即可使用。

| 供应商 | 格式 | Base URL | 说明 |
| --- | --- | --- | --- |
| OpenAI | OpenAI | `https://api.openai.com/v1` | |
| Anthropic | Anthropic | `https://api.anthropic.com/v1` | |
| DeepSeek | OpenAI | `https://api.deepseek.com` | 请求路径为 `/chat/completions`；`/v1` 也可用 |
| Kimi (Moonshot) | OpenAI | `https://api.moonshot.cn/v1` | |
| Kimi (Anthropic) | Anthropic | `https://api.moonshot.cn/anthropic` | 同一模型的 Anthropic 兼容入口 |
| Doubao (方舟) | OpenAI | `https://ark.cn-beijing.volces.com/api/v3` | 模型名填方舟 Endpoint ID 或模型 ID |
| Qwen (北京) | OpenAI | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 阿里云百炼 |
| Qwen (新加坡) | OpenAI | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | |
| Tencent Hunyuan | OpenAI | `https://api.hunyuan.cloud.tencent.com/v1` | 一般对话模型；生图接口地址不同，勿混用 |
| Xiaomi MiMo | OpenAI | `https://api.xiaomimimo.com/v1` | 按量付费 / 实时推理 |
| Xiaomi MiMo (Token Plan) | OpenAI | `https://token-plan-cn.xiaomimimo.com/v1` | 使用套餐生成的 Key |

Doubao、Xiaomi 等端点相关的模型名差异较大，可先用 `/model` 刷新列表，或直接输入自定义模型 ID。Anthropic 兼容地址会自动补上 `/v1/messages` 路径。

## 联网搜索

`web_search` 工具让 Agent 能查最新信息，并返回标题、URL、摘要和发布时间。搜索后端与模型供应商**互相独立**：模型可以是任意 OpenAI / Anthropic 兼容端点，搜索可以走专门的服务。

在 `/config` 的「联网搜索」里选择供应商并填入 Key 即可：

| 搜索后端 | 默认地址 | 鉴权 / 说明 |
| --- | --- | --- |
| Tavily | `https://api.tavily.com` | Bearer Key，面向 LLM 的搜索结果 |
| Brave Search | `https://api.search.brave.com` | `X-Subscription-Token` |
| Exa | `https://api.exa.ai` | `x-api-key`，语义搜索 |
| Serper | `https://google.serper.dev` | `X-API-KEY`，Google SERP |
| Bocha | `https://api.bocha.cn` | Bearer Key，国内搜索 |
| Kimi (Moonshot) | `https://api.moonshot.cn/v1` | 使用 Moonshot Key |
| DeepSeek | `https://api.deepseek.com/v1` | 使用 DeepSeek Key |
| Zhipu (GLM) | `https://open.bigmodel.cn/api` | 使用智谱 Key |
| SearXNG | 需填写实例地址 | 无需 Key，实例需允许 JSON 输出 |

也可以不把 Key 写进配置，改用环境变量：

```bash
export TAVILY_API_KEY=tvly-...
# 或者 BRAVE_SEARCH_API_KEY / EXA_API_KEY / SERPER_API_KEY / BOCHA_API_KEY
# MOONSHOT_API_KEY / DEEPSEEK_API_KEY / ZHIPU_API_KEY
# SearXNG 用 SEARXNG_URL；通用变量为 RAGTAG_SEARCH_API_KEY
```

仍然需要在 `/config` 里选择搜索供应商；环境变量只提供凭据或地址。搜索结果数（1–10）和 Base URL 也可以在这里改。

可用范围：

- 仅聊天模式：配置后 `web_search` 是唯一工具；
- Agent 只读 / 工作区内 / 完全权限：搜索始终可用，不受文件权限影响；
- 未配置搜索时工具不会暴露，系统提示也会明确说明没有联网能力。

详细调研（OpenAI / Anthropic / Gemini / DeepSeek / Kimi / Qwen / 智谱 / 豆包 / xAI / Perplexity 的服务端搜索模式，以及为什么 Ragtag 选择客户端搜索工具）见 [docs/web-search.md](docs/web-search.md)。

## 输出格式

### 标准

只显示关键信息：思考耗时、工具名称 / 参数摘要、结果摘要和最终回答；隐藏思考内容与命令输出。

```
-- 思考中 ... (1.5s)

>_ 终端 (python scrape_hn.py)
⎿  异常退出 (Exit Code: 1)

>_ 写入文件 (scrape_hn.py)
⎿  +24 行 -0 行
```

### 扩展

在标准基础上展开一部分内容：思考链前几行、工具参数、输出前几行。

### 详细

展开全部可展示内容：完整思考链（如果模型返回）、工具参数、完整 stdout / stderr、文件写入内容、耗时和 token 用量。终端高度不足时用 `PgUp/PgDn` 滚动。

## 命令

- `/help` —— 打开帮助面板
- `/config` —— 打开设置面板
- `/model` —— 打开模型选择面板
- `/mode` —— 重新选择 Agent / 仅聊天模式
- `/lang` / `/lang zh` / `/lang en` —— 切换界面语言并写入全局配置
- `/chat` —— 打开当前会话的对话记录
- `/new` —— 开始一个新会话，旧会话保留在历史中
- `/sessions` —— 打开会话列表：`enter` 继续、`d` 删除（按两次确认）、`n` 新建
- `/clear` —— 清空当前会话的消息（会话本身保留）

普通输入会发送给当前模型；Agent 模式下模型可以调用工具并持续多轮执行，工具轮数不设上限，直到模型不再调用工具或按 `ctrl+c` 取消。

### 命令补全

输入框里敲 `/` 就会弹出命令列表，行为接近 shell / Claude Code：

- 继续输入即过滤：前缀优先，其次包含匹配，最后是字符顺序匹配（`/sessns` 也能命中 `/sessions`）
- `↑` / `↓` 在候选项中移动，`tab` 把选中项补全进输入框
- `/lang ` 这类带参数的命令会继续提示可选值（`en` / `zh`），`tab` 补全为 `/lang en`
- 直接按 enter 也能工作：唯一前缀会被自动展开，`/se` 等同 `/sessions`，`/lang e` 等同 `/lang en`；无法确定或不认识时按原样处理并提示未知命令

匹配规则在 `src/commands.js`，纯函数、可单独测试；渲染见 `src/components/PromptInput.js`。

## 配置文件

### 全局：`~/.ragtag/config.json`

保存语言、供应商、模型、输出格式、目录权限和目录信任状态。可用 `RAGTAG_HOME` 覆盖全局目录。

> 兼容旧安装：如果新的 `~/.ragtag` 不存在，仍会继续使用已有的 `~/.openchat`；项目内的 `.ragtag` / `.openchat` 同理。`OPENCHAT_HOME`、`OPENCHAT_LANG` 也仍然作为旧环境变量别名生效。

```json
{
  "version": 2,
  "language": "zh-CN",
  "trustedProjects": ["/home/me/work/app"],
  "chatOnlyProjects": ["/home/me/notes"],
  "projectPermissions": {
    "/home/me/work/app": "workspace"
  },
  "outputFormat": "standard",
  "activeProviderId": "openai",
  "providers": [
    {
      "id": "openai",
      "name": "OpenAI",
      "format": "openai",
      "baseUrl": "https://api.openai.com/v1",
      "apiKey": "sk-...",
      "model": "gpt-4.1",
      "thinking": "medium",
      "models": [
        { "id": "gpt-4.1", "name": "gpt-4.1", "source": "remote" }
      ]
    }
  ],
  "webSearch": {
    "provider": "tavily",
    "maxResults": 5,
    "apiKeys": {
      "tavily": "tvly-...",
      "brave": "",
      "exa": "",
      "serper": "",
      "bocha": "",
      "kimi": "",
      "deepseek": "",
      "zhipu": ""
    },
    "baseUrls": {
      "searxng": "http://localhost:8080"
    }
  }
}
```

- `format`：`openai` 或 `anthropic`
- `thinking`：`off` / `low` / `medium` / `high`
- `outputFormat`：`standard` / `expanded` / `detailed`
- `projectPermissions`：目录权限，值为 `readonly` / `workspace` / `full`；未记录的 Agent 目录默认 `workspace`
- `models[].source`：`remote`（从供应商获取）或 `custom`（手动输入）
- `webSearch.provider`：`off` 或搜索后端 id（`tavily` / `brave` / `exa` / `serper` / `bocha` / `kimi` / `deepseek` / `zhipu` / `searxng`）
- `webSearch.maxResults`：每次搜索返回给模型的结果数，1–10
- `webSearch.apiKeys`：按后端分别保存 Key；`baseUrls` 可覆盖默认接口地址
- 路径使用真实绝对路径；同一目录只会出现在 trusted / chat-only 其中一个列表

### 项目：`<project>/.ragtag/`

```
<project>/.ragtag/
├── config.json            # 项目元数据：模型覆盖、当前会话
├── sessions/              # 每个会话一个 JSONL 文件
│   ├── 20260101-101500-a1b2c3.jsonl
│   └── 20260102-093000-d4e5f6.jsonl
├── history.jsonl          # 旧版单会话记录，仅用于自动迁移
└── .gitignore             # 默认忽略会话与历史文件
```

`config.json` 里的 `currentSession` 记录当前会话 id。每次正常启动都会开一个新会话，不会自动恢复上一次的对话；退出时会打印会话名字和 id，需要继续旧会话时用 `ragtag --resume <id>`，或在新会话里打开 `/sessions`。旧版本的 `history.jsonl` 会在首次启动时自动迁移成一个会话，原文件重命名为 `history.jsonl.legacy`。

## 工具与权限

工具按权限等级暴露给模型，即使模型尝试越权调用也会在本地拒绝：

| 权限 | 可用工具 | 访问范围 |
| --- | --- | --- |
| 只读 `readonly` | `read_file`、`list_files`、`web_search` | 工作区内 + 公网搜索 |
| 工作区内 `workspace` | 读取 / 写入 / 编辑 / 列出文件、`web_search` | 仅工作区内路径；无 shell |
| 完全权限 `full` | 全部工具 + `run_command` | 任意路径与 shell |

- `read_file`：读取文件
- `write_file`：创建或覆盖文件
- `edit_file`：替换文件中的唯一文本片段
- `list_files`：列出目录内容
- `run_command`：运行 shell 命令并返回 stdout / stderr / 退出码
- `web_search`：通过配置的搜索后端查询公网，返回标题 / URL / 摘要 / 发布时间；仅聊天模式也可用

`readonly` 和 `workspace` 会拒绝工作目录外的文件路径；`run_command` 只在 `full` 下可用。仍请只信任你了解内容的目录。

## 持久化

- 用户消息在发送时立即写入当前会话文件 `.ragtag/sessions/<id>.jsonl`
- 每轮助手回复（包含思考、工具调用和结果）完成后写入
- 启动时进入新会话，不会自动恢复上一次的对话
- 退出时打印当前会话的名字和 id；下次可用 `ragtag --resume <id>` 重新进入
- `/new` 新建会话，`/sessions` 切换或删除历史会话，`/clear` 清空当前会话消息
- 会话文件按目录隔离，同一个目录可以有任意多个会话

## 目录结构

```
assets/logo.svg                # 由 Header 的 WORDMARK 生成的矢量 Logo
index.js                       # CLI 入口，渲染 <App />
src/App.js                     # 首页 / 对话 / 面板状态、Agent 循环、持久化、命令分发
src/config.js                  # 应用名、版本、cwd 美化
src/theme.js                   # 配色与 Logo 渐变色
src/commands.js                # / 命令注册表、联想匹配与回车前展开
src/components/Header.js       # 渐变大字 Logo + 品牌行
src/components/PromptInput.js  # 圆角输入框 + 命令联想列表
src/components/Footer.js       # 底部命令提示
src/components/Transcript.js   # 对话视口（预换行 + 滚动）
src/panels/Panel.js            # 通用圆角面板框架
src/panels/StaticPanel.js      # 只读面板（/help）
src/panels/SettingsPanel.js    # 设置面板（/config）
src/panels/ModelPanel.js       # 模型选择面板（/model）
src/panels/SessionPanel.js     # 会话列表面板（/sessions）
src/panels/content.js          # 帮助内容与面板行扁平化
src/panels/settings.js         # 设置项构建
src/ai/client.js               # OpenAI / Anthropic 流式客户端
src/ai/sse.js                  # SSE 解析
src/ai/messages.js             # 对话 / 工具调用消息转换
src/ai/models.js               # 供应商模型列表获取
src/ai/providers.js            # 请求头、URL、思考预算、错误
src/ai/search.js               # 联网搜索：多后端请求、结果归一化、配置解析
src/ai/tools.js                # 文件 / 终端 / 搜索工具实现
src/ai/systemPrompt.js         # Agent system prompt
src/output/format.js           # 三种输出格式的纯函数渲染
src/output/markdown.js         # 助手回答的 Markdown 渲染（marked + marked-terminal，输出 transcript 行模型）
src/onboarding/Onboarding.js   # 模式选择 / 目录信任引导
src/settings/paths.js          # 全局 / 项目配置路径
src/settings/globalConfig.js   # 全局配置、供应商、模型、输出格式、目录权限
src/settings/projectConfig.js  # 项目目录、多会话读写/切换/删除、模型覆盖 API
src/i18n/index.js              # 语言检测与翻译
src/locales/en.js              # 英文文案
src/locales/zh-CN.js           # 简体中文文案
docs/web-search.md             # 厂商联网搜索模式调研与实现说明
src/test/*.test.js             # 单元测试
```

## 新增语言

1. 复制 `src/locales/en.js`，按相同 key 翻译成新文件
2. 在 `src/i18n/index.js` 的 `LOCALES` 中注册，并在 `normalizeLocale` 中补充映射
3. `alternateLocale` 目前只做中英互切
4. 运行 `npm test`，测试会校验各语言文件的 key 是否对齐

## 自定义

- 名称 / 版本：`src/config.js`
- 配色：`src/theme.js`
- 文案：`src/locales/*.js`
- 供应商默认值 / 配置结构：`src/settings/globalConfig.js`
- Agent 工具：`src/ai/tools.js`
- 输出格式：`src/output/format.js`

## 后续

- 网页正文抓取（`web_fetch`），形成搜索 → 读取 → 引用的完整闭环
- 厂商原生服务端搜索模式（OpenAI Responses / Anthropic server tool / Gemini grounding）
- 更细粒度的工具确认（写入 / 命令执行前询问）
- 会话重命名、搜索与跨目录浏览
- 多模态输入、附件和图片
