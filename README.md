<div align="center">
  <img src="assets/logo.svg" alt="Ragtag" width="330">

一个草台班子式的开源 AI Coding Agent

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg?style=flat-square)](LICENSE)
[![powered by DeepSeek](https://img.shields.io/badge/powered_by-DeepSeek-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://www.deepseek.com)

</div>

> [!CAUTION]
> **请把本仓库当作学习与快速实验的玩具，不要用于高度机密或专业场景。**
>
> - 这是一个由 AI 编写、AI 维护的实验项目，维护者几乎都是没什么经验的学生。
> - **正式版 ≠ 安全**：正式版只做了稳定性检查（能跑、权限模型未退化、测试全绿），**没有做过任何安全审计**——没有渗透测试、威胁建模或代码审计报告。
> - 它可以读写文件、执行终端命令。请自行承担后果：先在无关紧要的目录和机器上试，别让它碰生产环境、真实密钥、客户数据或你的毕业设计。
> - 本项目按「现状」提供，不附带任何担保。**若因使用它造成任何损失、数据丢失、密钥泄露或业务中断，我们无能为力，也负不了责任。**

## 快速开始

Ragtag 是一个 **由 AI 从零编写、并由 AI 持续维护** 的实验性项目。起初只是自己随便做着玩，后来越做越大，干脆开源，大家一起搭这个草台班子。

它支持 OpenAI / Anthropic 两种 API 格式、多供应商与模型、思考深度、联网搜索、文件与终端工具、多会话恢复，全部装在一个终端全屏 TUI 里。

> [!TIP]
> Node.js 需 >= 22，否则可能出现意料之外的 BUG 或无法运行。

```bash
# 正式版（相对稳定）
git clone -b master https://github.com/Frostcloud226/Ragtag
cd Ragtag && npm install && npm start

# 开发版
git clone -b dev https://github.com/Frostcloud226/Ragtag
cd Ragtag && npm install && npm start
```

装好之后：

- 首次在某个目录启动会询问 Agent / 仅聊天模式，Agent 模式再选目录权限；选择按目录记住，之后可用 `/mode` 重选。
- 在 `/config` 里填供应商的 API Key、选择模型；`/model` 可刷新模型列表或输入自定义模型 ID。
- 需要联网搜索时，在 `/config` 的「联网搜索」里选后端并填 Key。
- 输入 `/` 触发命令联想，`/help` 查看全部命令。
- `ctrl+c` / `ctrl+d` 连按两次退出；退出时会打印会话 id，下次用 `npm start -- --resume <id>` 恢复。
- 开发用 `npm run dev`，测试用 `npm test`，类型检查用 `npm run typecheck`。
- 源码是 TypeScript，由 `tsx` 直接加载，没有构建产物；沙箱 launcher 需要先 `npm run build:sandbox`。

## 终端与安全边界

「工作区内」权限现在也能使用终端：`npm test`、`git status`、`npm run build` 这类命令不必
再开完全权限。代价是它**不经过 shell**——管道、重定向、通配符、`$VAR` 会被拒绝，路径被限制
在当前项目内，密钥类环境变量会被剔除，提权、系统、容器、远程下载类命令直接禁用；删除项目根
或 `.git` 也会被拦下。

如果模型确实需要越界或执行高危命令，终端会弹出**一次性审批框**：显示命令原文、目录、模型
给出的执行理由和触发规则，按 `y` 只放行这一次，按 `n` / `esc` 拒绝。没有「永久允许」，被
批准的这一次会跳过检查层与 OS 沙箱，因此理由和命令需要自己核对。

在这之上还有一层真正的 OS 沙箱：workspace 命令由 Rust 写的 `ragtag-sandbox` 启动，先用
Linux Landlock 把整个进程树关进项目目录，再 `exec` 目标程序。它读不到 `~/.ssh`、写不了
工作区外的任何文件、看不到父进程的环境变量，默认连 TCP 都不通。

```bash
npm run build:sandbox   # 构建沙箱 launcher（需要 Rust 工具链，零第三方依赖）
```

沙箱只在 Linux 生效；没构建 launcher 或用 macOS/Windows 时会退回检查层，工具结果会明确
标注 `Sandbox: not enforced`。网络、`$HOME` 下工具链等场景见
[docs/command-security.md](docs/command-security.md)，那里也写清楚了威胁模型和已知残留风险。

## 数据放在哪里

Ragtag 刻意把「项目配置」和「对话记录」分开存放，避免对话内容混进项目目录、被其他 AI 工具当成项目上下文读取：

| 路径 | 内容 | 是否进 Git |
| --- | --- | --- |
| `~/.ragtag/config.json` | 全局配置：供应商、API Key、模型、语言、各项目的模式与权限 | 否 |
| `~/.ragtag/projects/<项目名>-<路径哈希>/sessions/` | 该项目的全部对话记录 | 否 |
| `~/.ragtag/projects/<项目名>-<路径哈希>/state.json` | 该项目的当前会话等本机状态 | 否 |
| `<项目>/.ragtag/config.json` | 仅项目级通用配置，目前是模型覆盖 | 可以提交（不含密钥和对话） |

- 用户目录可用 `RAGTAG_HOME` 覆盖，例如 `RAGTAG_HOME=/data/ragtag`。
- 项目目录名由项目根目录的绝对路径哈希得出，同名项目不会串会话。
- 旧版本把对话写在 `<项目>/.ragtag/sessions/` 和 `history.jsonl`。升级后首次在项目里启动会自动迁移到 `~/.ragtag/projects/...`，并清理项目内的旧会话文件；原来的 `history.jsonl` 会归档到用户目录的 `legacy/` 下。

## 版本与安装

Ragtag 只有一条代码线 `dev`，对外发两个通道。**正式版不是另一份代码**，而是通过了发布检查（稳定性检查，非安全审计）、在开发版里放熟了的某个提交。

| 通道 | 引用 | 说明 |
| --- | --- | --- |
| 正式版 | `master` 分支、`v0.1.0` 这样的 tag | 相对稳定，适合尝鲜和轻量使用；仍不适用于生产或敏感场景 |
| 开发版 | `dev` 分支、每周五自动构建 | 走在前头，可能坏，抢先体验用 |

启动时横幅显示的版本号取自 `git describe`（去掉开头的 `v`）。例如正式版显示 `0.1.0`；开发版可能是 `0.1.0-12-g1a2b3c4`（正式版之后又有 12 个提交），也可能是每周构建的 `0.2.0-next.20261205`（tag 名，后面可能再带 `-N-g<sha>`）。报问题时把这行贴出来，就能定位到你实际跑的代码。

### 关于 npm 仓库

预计会上传。但由于仓库和 Agent 类型的特殊性，在下一个正式版（`master` 的 `v0.1.0` 不算）之前，本仓库都不会上传 npm。

## 参与贡献

项目采用了一种很离谱、也很草台班子的贡献策略：

- **想法不限**：再离谱、再天马行空的脑洞都欢迎
- **但必须测试通过**：PR 的 CI 必须绿（`npm test`），红的一律不合并
- **拒绝无效代码**：不能跑的死代码、半成品桩子、注释掉的脚手架，直接关掉
- 只要不是**恶意代码**（后门、窃取密钥、破坏用户数据等），也不是**与项目无关的代码/广告/垃圾内容**，且测试通过，PR 原则上直接通过
- 不要求人类风格的完美设计或历史包袱兼容
- 允许实验性，甚至激进的代码
- 安全边界优先于代码风格：权限、密钥、破坏性操作仍然必须受控

默认分支是 `dev`，所有 PR（包括一行修复）都提到 `dev`。更完整的贡献约定和发布流程见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [RELEASING.md](RELEASING.md)。