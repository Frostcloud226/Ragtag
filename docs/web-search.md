# Web Search：厂商调研与 Ragtag 实现

> 调研时间：2026-12。各厂商 API 仍在快速变化，具体字段请以文末官方文档为准。

## 1. 为什么现在要做

Ragtag 是一个终端原生的 Coding Agent，但它之前只能依赖模型参数里的旧知识。遇到
“这个库最新版怎么用”“这个报错在新版本修了吗”“某厂商 API 的字段是什么”这类问题时，
Agent 无法自己查资料，也就无法真正参与自身维护（自举）。

这次改动解决两件事：

1. 给 Agent 一个统一的 `web_search` 工具；
2. 在**仅聊天模式**和**所有 Agent 权限等级**下都能使用它。

搜索后端和模型供应商是解耦的：模型仍然可以是任意 OpenAI / Anthropic 兼容端点，
搜索可以走 Tavily、Brave、DeepSeek、Kimi 等独立 API。

## 2. 主流厂商的联网搜索模式

把公开文档里的做法归类，大体是三种模式。

### 2.1 服务端内置搜索工具

模型请求里声明一个“平台内置工具”，搜索、读页和引用都由厂商服务端完成，客户端只负责
展示结果块。典型代表：

| 厂商 | 接入方式 | 关键特征 |
| --- | --- | --- |
| OpenAI | Responses API：`tools: [{ type: "web_search" }]`；旧版 `web_search_preview` | 服务端执行搜索，回答里带 `url_citation` 注解；Chat Completions 另有 `web_search_options`，只对搜索模型生效 |
| Anthropic | Messages API：`tools: [{ type: "web_search_20250305", name: "web_search" }]` | 服务端工具，支持 `max_uses`、`allowed_domains` / `blocked_domains`、`user_location`；返回 `server_tool_use` + `web_search_tool_result`，正文带 citations |
| Google Gemini | `tools: [{ google_search: {} }]` | 由 Google Search 做 grounding，返回 `groundingMetadata`（查询词、grounding chunks、support 等） |
| DeepSeek | `deepseek_web_search`、`deepseek_read_url` | 服务端工具，非思考模式自动搜索、思考模式多步深度搜索；返回 `server_tool_use` / `web_search_tool_result` / `web_fetch_tool_result` 块 |
| 豆包 / 火山方舟 | Agent 工具集中的 `web_search`、`web_fetch` | 托管工具，按调用计费，可在工具集里单独关闭 |
| xAI Grok | Live Search，请求里传 `search_parameters` | 支持 `mode: auto/on/off`、`sources`（web、news、x 等）、结果数、日期范围；搜索结果由服务端注入 |
| Perplexity | Sonar 系列模型 | 模型本身带搜索，响应里给 `search_results` / citations，支持域名和时间过滤 |

共同点：

- 客户端**不执行**搜索，只解析结果块；
- 结果通常带引用，适合直接展示；
- 绑定厂商、模型、协议和计费方式；
- 有些实现要求把服务端结果块原样传回下一轮（例如 DeepSeek 的 `signature`）。

### 2.2 请求级开关 / 厂商内置函数

不一定是独立工具，而是在请求体里打开一个开关，或者注册一个厂商特有的“内置函数”。

| 厂商 | 接入方式 | 关键特征 |
| --- | --- | --- |
| Qwen / DashScope | Chat Completions：`enable_search: true`，`search_options` 配 `turbo` / `max` / `agent` | 可强制搜索、配置搜索量级、时效、站点范围；Responses / Anthropic 兼容入口则用 `web_search` 工具 |
| Kimi / Moonshot | `tools: [{ type: "builtin_function", function: { name: "$web_search" } }]` | 模型只生成搜索参数，服务端执行搜索；客户端要把 tool result 原样回传，直到模型给出最终回答 |
| 智谱 GLM | `tools: [{ type: "web_search", web_search: { ... } }]` | 对话内搜索，可配搜索引擎、结果数、域名、时效、摘要长度；另有独立 Web Search API |
| OpenAI（搜索模型） | Chat Completions：`web_search_options` | 只对 `gpt-4o-search-preview` 等搜索模型有效，用 `search_context_size` 控制上下文量 |

共同点：

- 接入成本低，但和具体端点/模型强绑定；
- 错误处理、引用格式、计费口径各家不同；
- 对“支持任意 OpenAI / Anthropic 兼容端点”的客户端不友好。

### 2.3 独立搜索 API

搜索是一个普通 HTTP API，模型无关，客户端自己决定何时调用、怎么把结果喂给模型。

| 服务 | 端点 | 说明 |
| --- | --- | --- |
| Tavily | `POST https://api.tavily.com/search` | 面向 LLM/RAG 的搜索，返回 title、url、content、score、published_date |
| Brave Search | `GET https://api.search.brave.com/res/v1/web/search` | 独立网页索引，`X-Subscription-Token` 鉴权 |
| Exa | `POST https://api.exa.ai/search` | 语义/神经搜索，可在同一次请求里带 `contents.text` / highlights |
| Serper | `POST https://google.serper.dev/search` | Google SERP 结构化结果，`X-API-KEY` 鉴权 |
| Bocha | `POST https://api.bocha.cn/v1/web-search` | 国内搜索 API，返回 `data.webPages.value` |
| Kimi Web Search | `POST https://api.moonshot.cn/v1/tools/search` | Moonshot 独立搜索，另有 `search_pro` 和 `fetch` |
| DeepSeek Search | `POST https://api.deepseek.com/v1/tools/search` | DeepSeek 独立搜索，支持 `site:`、`after:` 等查询运算符，另有 `fetch` |
| 智谱 Web Search | `POST https://open.bigmodel.cn/api/paas/v4/web_search` | 智谱独立搜索，支持 `search_std` / `search_pro` / 搜狗 / 夸克 |
| SearXNG | `GET <instance>/search?format=json` | 自建元搜索，无需 API Key，但实例需允许 JSON 输出 |

共同点：

- 与模型协议解耦，一套工具可以服务所有供应商；
- 结果结构相对统一，容易做引用和去重；
- 需要额外配置搜索服务的 Key 或地址；
- 模型需要多一轮 tool call，但换来可控性和跨供应商能力。

### 2.4 结论

Ragtag 的模型层要兼容大量 OpenAI / Anthropic 兼容端点，如果按厂商注入
`web_search_options`、`enable_search`、`deepseek_web_search` 之类的字段：

- 无法可靠判断某个自定义端点是否支持这些字段；
- 不支持时直接 400，聊天会坏；
- 结果块格式、引用格式、回传要求各不相同；
- 仅聊天模式还要单独实现一套。

因此这一版选择 **2.3 的客户端工具路线**：Ragtag 自己执行搜索，把结果作为普通
function tool result 交给模型。这样：

- 任何模型供应商都能用；
- 仅聊天模式也能用；
- 搜索后端可以独立切换、独立计费；
- 输出格式、去重、截断、权限和测试都在本地可控。

服务端原生搜索（2.1）不是没有价值，而是更适合作为后续的“可选加速层”；当前版本先把
跨供应商、可测试的地基打好。

## 3. Ragtag 的实现

### 3.1 工具

新增 `web_search`：

```json
{
  "query": "Node.js 24 release notes",
  "max_results": 5,
  "freshness": "month"
}
```

- `query`：必填，最多 2000 字符；
- `max_results`：1–10，最终还会被全局 `maxResults` 限制；
- `freshness`：`day` / `week` / `month` / `year`，映射为各后端的时效参数。

返回统一的 `title` / `url` / `snippet` / `publishedAt` / `source`，按 URL 去重，
结果会同时作为工具卡片内容和模型上下文。

### 3.2 可用范围

| 模式 / 权限 | 是否可用 `web_search` |
| --- | --- |
| 仅聊天 | 配置搜索后可用，且是唯一工具 |
| Agent / 只读 | 可用 |
| Agent / 工作区内 | 可用 |
| Agent / 完全权限 | 可用 |

搜索是只读网络操作，不受文件权限限制。未配置搜索时，工具不会暴露给模型，系统提示也会
明确说“没有联网搜索”。

### 3.3 支持的搜索后端

| id | 默认 Base URL | 鉴权 |
| --- | --- | --- |
| `tavily` | `https://api.tavily.com` | `Authorization: Bearer` |
| `brave` | `https://api.search.brave.com` | `X-Subscription-Token` |
| `exa` | `https://api.exa.ai` | `x-api-key` |
| `serper` | `https://google.serper.dev` | `X-API-KEY` |
| `bocha` | `https://api.bocha.cn` | `Authorization: Bearer` |
| `kimi` | `https://api.moonshot.cn/v1` | `Authorization: Bearer` |
| `deepseek` | `https://api.deepseek.com/v1` | `Authorization: Bearer` |
| `zhipu` | `https://open.bigmodel.cn/api` | `Authorization: Bearer` |
| `searxng` | 需自行填写实例地址 | 无 Key |

所有后端都支持在 `/config` 里覆盖 Base URL，便于走代理、网关或自建服务。

### 3.4 环境变量

除了写进 `~/.ragtag/config.json`，也可以用环境变量提供 Key / 地址：

| 后端 | 环境变量 |
| --- | --- |
| 通用 | `RAGTAG_SEARCH_API_KEY` |
| Tavily | `TAVILY_API_KEY` |
| Brave | `BRAVE_SEARCH_API_KEY` |
| Exa | `EXA_API_KEY` |
| Serper | `SERPER_API_KEY` |
| Bocha | `BOCHA_API_KEY` |
| Kimi | `MOONSHOT_API_KEY` |
| DeepSeek | `DEEPSEEK_API_KEY` |
| 智谱 | `ZHIPU_API_KEY` |
| SearXNG | `SEARXNG_URL` |

注意：仍然需要在 `/config` 里选择一个搜索供应商；环境变量只负责提供凭据/地址。

### 3.5 配置示例

```json
{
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

## 4. 使用

1. 打开 `/config`；
2. 在「联网搜索」里把供应商从「关闭」切到目标后端；
3. 填入对应 API Key（SearXNG 填实例地址）；
4. 可选：调整 Base URL 和每次返回的结果数；
5. 回到对话，直接问需要最新信息的问题。

Agent 会自行决定是否调用 `web_search`。例如：

```text
❯ 查一下 Node.js 24 的发布说明，总结对我们项目有影响的变更
>_ 联网搜索 (Node.js 24 release notes)
⎿  5 条结果
```

## 5. 已知限制与后续

当前版本：

- 只返回搜索结果摘要，不自动抓取整页正文；需要正文时可以继续加 `web_fetch` 工具；
- 不支持图片搜索、新闻垂直频道、站点白名单等后端高级参数；
- 不做搜索结果缓存和本地限流；
- 没有接入服务端原生搜索（OpenAI Responses、Anthropic server tool、Gemini grounding 等）。

后续可以做的方向：

- 增加 `web_fetch` / URL 读取，形成“搜索 → 读取 → 引用”闭环；
- 为 `web_search` 增加 `domains`、`language` 等可选参数；
- 增加原生搜索模式，作为可选的 `search.mode = native`；
- 对搜索结果做本地缓存和预算控制。

## 6. 参考资料

- OpenAI Web search：<https://developers.openai.com/api/docs/guides/tools-web-search>
- OpenAI Chat Completions web search options（LiteLLM 汇总）：<https://docs.litellm.ai/docs/completion/web_search>
- Anthropic Web search tool：<https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool>
- Google Gemini Google Search grounding：<https://ai.google.dev/gemini-api/docs/google-search>
- DeepSeek Web Tools：<https://api-docs.deepseek.com/guides/web_tools/>
- DeepSeek Search & Fetch：<https://api-docs.deepseek.com/guides/search/>
- Kimi Web Search Basic：<https://platform.kimi.ai/docs/api/tools-search.md>
- Kimi `$web_search` 内置工具：<https://platform.kimi.ai/docs/guide/use-web-search>
- Qwen / DashScope 联网搜索：<https://help.aliyun.com/zh/model-studio/web-search>
- 智谱联网搜索：<https://docs.bigmodel.cn/cn/guide/tools/web-search>
- 火山方舟 Tools：<https://docs.volcengine.com/docs/ark/tools>
- xAI Live Search：<https://docs.x.ai/>
- Perplexity Sonar：<https://docs.perplexity.ai/>
- Tavily Search API：<https://docs.tavily.com/documentation/api-reference/endpoint/search>
- Brave Web Search API：<https://api-dashboard.search.brave.com/documentation/services/web-search>
- Exa Search API：<https://exa.ai/docs/reference/search>
- Bocha Web Search：<https://docs.bocha.cn/api-reference/web-search>
- SearXNG Search API：<https://docs.searxng.org/dev/search_api.html>
