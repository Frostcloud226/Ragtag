# Ragtag

Ragtag 是一个终端原生的 AI Coding Agent，使用 [Ink](https://github.com/vadimdemedes/ink)（React for CLI）和 [@inkjs/ui](https://github.com/vadimdemedes/ink-ui) 构建。支持 OpenAI / Anthropic 两种 API 格式、多供应商、多模型、自定义模型 ID、思考深度，以及三种对话输出格式。

## 项目定位

Ragtag 是一个 **由 AI 从零编写、并由 AI 持续维护** 的实验性项目。它的目标不是做成一个普通的人类维护的开源项目，而是尽可能让 Agent 参与甚至接管自身的开发。

因此采用一条很离谱但明确的贡献策略：

- 只要不是**恶意代码**（后门、窃取密钥、破坏用户数据等），也不是**与项目无关的代码/广告/垃圾内容**，PR 原则上直接通过
- 不要求人类风格的完美设计、完备的测试覆盖率或历史包袱兼容
- 允许实验性、激进、甚至“先合了再说”的改动；出问题再让 AI 修
- 安全边界优先于代码风格：权限、密钥、破坏性操作仍然必须受控

欢迎直接把 PR 丢进来。

更完整的贡献约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 功能

- **多供应商 / 多模型**：内置 OpenAI 与 Anthropic 预设，可继续添加自定义供应商
- **两种 API 格式**：OpenAI `chat/completions` 与 Anthropic `messages`，统一流式解析
- **模型列表**：从供应商 `GET /models` 拉取，也支持输入任意自定义模型 ID
- **思考深度**：关闭 / 低 / 中 / 高；OpenAI 格式映射为 `reasoning_effort`，Anthropic 格式映射为 `thinking.budget_tokens`
- **三种输出格式**：标准、扩展、详细
- **Agent 安全等级**：只读 / 工作区内 / 完全权限，工具集随等级收紧
- **Agent 工具**：读取 / 写入 / 编辑文件、列出目录、运行终端命令（仅 Agent 模式且目录已信任）
- **对话持久化**：用户消息、思考、工具调用与结果写入 `.ragtag/history.jsonl`，重启后自动恢复
- **流式输出**：文本与思考链实时渲染，工具调用与结果以卡片形式展示
- **面板式设置**：`/config`、`/model`、`/help` 都使用全屏圆角面板

## 版本与安装

Ragtag 只有一条代码线 `dev`，但对外发两个通道。**正式版不是另一份代码**，而是通过了验证、在开发版里放熟了的某个提交。

| 通道 | 引用 | 说明 |
| --- | --- | --- |
| 正式版 | `master` 分支、`v0.2.0` 这样的 tag | 经过验证，日常干活用这个 |
| 开发版 | `dev` 分支、每周五自动构建 | 走在前头，可能坏，抢先体验用 |

```bash
# 正式版（推荐）
git clone -b master https://github.com/Frostcloud226/Ragtag
cd Ragtag && npm install && npm start

# 开发版
git clone https://github.com/Frostcloud226/Ragtag
cd Ragtag && npm install && npm start
```

启动时横幅显示的版本号取自 `git describe`：`v0.2.0` 是正式版，`v0.2.0-12-g1a2b3c4` 表示正式版之后又有 12 个提交。报问题时把这行贴出来，就能定位到你实际跑的代码。

## 运行

```bash
npm install
npm start
```

要求 Node.js >= 22。

- `esc` / `ctrl+c` 退出（对话中 `esc` 先取消生成 / 返回首页）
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
- `/chat` —— 打开当前目录已保存的对话
- `/clear` —— 清空当前目录的对话历史和上下文

普通输入会发送给当前模型；Agent 模式下模型可以调用工具并继续多轮执行，最多 12 轮工具调用。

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
  ]
}
```

- `format`：`openai` 或 `anthropic`
- `thinking`：`off` / `low` / `medium` / `high`
- `outputFormat`：`standard` / `expanded` / `detailed`
- `projectPermissions`：目录权限，值为 `readonly` / `workspace` / `full`；未记录的 Agent 目录默认 `workspace`
- `models[].source`：`remote`（从供应商获取）或 `custom`（手动输入）
- 路径使用真实绝对路径；同一目录只会出现在 trusted / chat-only 其中一个列表

### 项目：`<project>/.ragtag/`

```
<project>/.ragtag/
├── config.json     # 项目元数据
├── history.jsonl   # 用户消息、助手回复、思考与工具调用记录
└── .gitignore      # 默认忽略 history.jsonl
```

## 工具与权限

工具按权限等级暴露给模型，即使模型尝试越权调用也会在本地拒绝：

| 权限 | 可用工具 | 访问范围 |
| --- | --- | --- |
| 只读 `readonly` | `read_file`、`list_files` | 工作区内 |
| 工作区内 `workspace` | 读取 / 写入 / 编辑 / 列出文件 | 仅工作区内路径；无 shell |
| 完全权限 `full` | 全部工具 + `run_command` | 任意路径与 shell |

- `read_file`：读取文件
- `write_file`：创建或覆盖文件
- `edit_file`：替换文件中的唯一文本片段
- `list_files`：列出目录内容
- `run_command`：运行 shell 命令并返回 stdout / stderr / 退出码

`readonly` 和 `workspace` 会拒绝工作目录外的文件路径；`run_command` 只在 `full` 下可用。仍请只信任你了解内容的目录。

## 持久化

- 用户消息在发送时立即写入 `.ragtag/history.jsonl`
- 每轮助手回复（包含思考、工具调用和结果）完成后写入
- 启动时如果检测到历史记录，会直接打开上次对话并恢复上下文
- `/chat` 可重新打开历史，`/clear` 会清空当前目录的对话与上下文

## 目录结构

```
index.js                       # CLI 入口，渲染 <App />
src/App.js                     # 首页 / 对话 / 面板状态、Agent 循环、持久化、命令分发
src/config.js                  # 应用名、版本、cwd 美化
src/theme.js                   # 配色与 Logo 渐变色
src/components/Header.js       # 渐变大字 Logo + 品牌行
src/components/PromptInput.js  # 圆角输入框
src/components/Footer.js       # 底部命令提示
src/components/Transcript.js   # 对话视口（预换行 + 滚动）
src/panels/Panel.js            # 通用圆角面板框架
src/panels/StaticPanel.js      # 只读面板（/help）
src/panels/SettingsPanel.js    # 设置面板（/config）
src/panels/ModelPanel.js       # 模型选择面板（/model）
src/panels/content.js          # 帮助内容与面板行扁平化
src/panels/settings.js         # 设置项构建
src/ai/client.js               # OpenAI / Anthropic 流式客户端
src/ai/sse.js                  # SSE 解析
src/ai/messages.js             # 对话 / 工具调用消息转换
src/ai/models.js               # 供应商模型列表获取
src/ai/providers.js            # 请求头、URL、思考预算、错误
src/ai/tools.js                # 文件 / 终端工具实现
src/ai/systemPrompt.js         # Agent system prompt
src/output/format.js           # 三种输出格式的纯函数渲染
src/onboarding/Onboarding.js   # 模式选择 / 目录信任引导
src/settings/paths.js          # 全局 / 项目配置路径
src/settings/globalConfig.js   # 全局配置、供应商、模型、输出格式、目录权限
src/settings/projectConfig.js  # 项目目录、历史记录读写/清空、模型覆盖 API
src/i18n/index.js              # 语言检测与翻译
src/locales/en.js              # 英文文案
src/locales/zh-CN.js           # 简体中文文案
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

- 仅聊天模式下的搜索工具
- 更细粒度的工具确认（写入 / 命令执行前询问）
- 多模态输入、附件和图片
