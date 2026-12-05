<div align="center">
  <img src="assets/logo.svg" alt="Ragtag" width="330">

一个草台班子式的开源 AI Coding Agent

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg?style=flat-square)](LICENSE)
[![powered by DeepSeek](https://img.shields.io/badge/powered_by-DeepSeek-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://www.deepseek.com)

</div>

> [!CAUTION]
> **请把本仓库当作学习与快速实验的玩具，不要用在高度机密或专业场景。**
>
> - 这是一个 AI 编写、AI 维护的实验项目，维护者几乎都是没什么经验的学生。
> - **正式版也不等于安全**：正式版只做了稳定性检查（能跑、权限模型未退化、测试全绿），**没有做过任何安全性审计**。没有渗透测试，没有威胁建模，没有代码审计报告。
> - 它可以读写文件、执行终端命令。请自己承担后果：先在无关紧要的目录、无关紧要的机器上试，别让它碰到生产环境、真实密钥、客户数据或你的毕业设计。
> - 本项目按「现状」提供，不附带任何担保。**如果你因使用它造成任何损失、数据丢失、密钥泄露或业务中断，我们无能为力，也负不了责任。**

## 快速开始

Ragtag 是一个 **由 AI 从零编写、并由 AI 持续维护** 的实验性项目。说实话，这项目原本只是自己随便做着玩，后来越做越大，干脆开源，大家一起搭这个草台班子。

它支持 OpenAI / Anthropic 两种 API 格式、多供应商与模型、思考深度、联网搜索、文件与终端工具、多会话恢复，全部装在终端里的一个全屏 TUI 中。

> [!TIP]
> Node.js 需要 >= 22，否则可能造成预料之外的 BUG 或无法运行。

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
- 开发用 `npm run dev`，测试用 `npm test`。

## 版本与安装

Ragtag 只有一条代码线 `dev`，但对外发两个通道。**正式版不是另一份代码**，而是通过了发布检查（稳定性检查，不是安全审计）、在开发版里放熟了的某个提交。

| 通道 | 引用 | 说明 |
| --- | --- | --- |
| 正式版 | `master` 分支、`v0.1.0` 这样的 tag | 相对稳定，适合尝鲜和轻量使用；仍不适用于生产或敏感场景 |
| 开发版 | `dev` 分支、每周五自动构建 | 走在前头，可能坏，抢先体验用 |

启动时横幅显示的版本号取自 `git describe`（去掉开头的 `v`）：例如正式版显示 `0.1.0`；开发版可能是 `0.1.0-12-g1a2b3c4`（正式版之后又有 12 个提交），也可能是每周构建的 `0.2.0-next.20261205`（tag 名，后面可能再带 `-N-g<sha>`）。报问题时把这行贴出来，就能定位到你实际跑的代码。

## 参与贡献

项目采用了一种很离谱，也很草台班子的贡献策略：

- **想法不限**：再离谱、再天马行空的脑洞都来者不拒
- **但必须测试通过**：PR 上 CI 必须绿（`npm test`），红着的一律不合并
- 拒绝无效代码：不能跑的死代码、半成品桩子、注释掉的脚手架，直接关掉
- 只要不是**恶意代码**（后门、窃取密钥、破坏用户数据等），也不是**与项目无关的代码/广告/垃圾内容**，且测试通过，PR 原则上直接通过
- 不要求人类风格的完美设计或历史包袱兼容
- 允许实验性，甚至激进的代码
- 安全边界优先于代码风格：权限、密钥、破坏性操作仍然必须受控

默认分支是 `dev`，所有 PR（包括一行修复）都提到 `dev`。更完整的贡献约定和发布流程见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [RELEASING.md](RELEASING.md)。
