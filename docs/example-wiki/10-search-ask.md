# 检索与问答

## 设计定位

检索与问答是同一套本地索引上的两种读路径：检索（`apps/web/src/views/SearchView.tsx`）直接展示命中片段，问答（`apps/web/src/views/AskView.tsx`）把命中片段拼成上下文交给模型作答。二者都落在 `apps/server/src/search.ts` 的 `searchRepo()` 上，默认离线可用——不配置 embedding key 时完全是 FTS5 全文检索，不触达任何 LLM；配置后自动升级为「全文 + 语义」混合检索。

## 索引：切块与可选向量

`apps/server/src/pipeline/indexer.ts` 的 `indexRepo()` 先 `clearChunks(repoId)`，再逐文件读取（最多 800 个文件，单文件截断 200 000 字符，二进制读失败即跳过）。`splitChunks()` 以空行分段、按 `CHUNK_SIZE = 1600` 聚合，单段超长时用 `CHUNK_OVERLAP = 200` 的滑动窗口兜底。

每个 chunk 通过 `insertChunk()` 同时写入 `chunk` 与 `chunk_fts`（见 `apps/server/src/db.ts`）。若 `getSetting("embedding")` 能解析出 `{ baseUrl, apiKey, model }`，`maybeEmbedRepo()` 会按 32 条一批调用 OpenAI 兼容的 `/embeddings`，把 `Float32Array` 的字节写入 `chunk_embedding`；单批失败只记录日志并跳过，不阻断索引。

## 检索链路

`searchRepo(repoId, query, limit)` 的两条分支与合并方式：

```mermaid
flowchart TD
  Q[query] --> F["ftsSearch(): FTS5 MATCH + bm25"]
  Q --> E{"getEmbeddingConfig() 是否存在"}
  E -- 否 --> R["直接返回 FTS 结果"]
  E -- 是 --> V["embedQuery()"]
  V -- "空/异常" --> R
  V -- 向量 --> C["遍历 chunk_embedding 计算 cosine"]
  F --> M["rrfMerge(k = 60)"]
  C --> M
  M --> T["按融合分数排序，取前 20"]
```

全文侧：`ftsSearch()` 先把 `["*()]` 等 FTS5 语法字符替换为空格，最多取 8 个词，各自加引号后以 `OR` 连接，避免语法报错与注入；排序用 `bm25(chunk_fts, 4.0, 1.0)`，`search.ts` 再以 `score: -row.rank` 转成「越大越相关」。

语义侧：`embedQuery()` 为查询生成向量（无缓存），随后读取该仓库全部 `chunk_embedding`，逐条 `cosine()` 排序取前 `limit` 条。两侧结果最终由 `rrfMerge()` 用倒数排名融合（`1 / (k + i + 1)`）合并，同名 chunk 的分数相加，输出固定截取前 20 条。注意：即使只要 FTS，`limit` 也由调用方控制；一旦进入融合路径，条数被收敛为 20。

## HTTP 接口与前端协作

- `GET /api/search?repoId=&q=`：两个参数缺一即 400；内部 `searchRepo(repoId, q, 20)`，返回前把 `content` 截到 800 字符（`apps/server/src/api.ts`）。`SearchView` 用 `Highlight` 组件按空格拆词、大小写不敏感地高亮路径与正文，并在标题栏展示 `score.toFixed(2)`。
- `POST /api/qa`：入参 `{ repoId, question, model?, lang? }`，先校验仓库存在，再 `searchRepo(repoId, question, 12)`，把命中拼成 `[path]\ncontent` 并以 `\n---\n` 连接；模型取 `body.model || getSetting("recommended_model")`，缺失则 400；最后调用 `answerQuestion()` 并回传 `{ answer, sources }`（sources 为命中的文件路径）。

```mermaid
sequenceDiagram
  participant U as AskView
  participant C as "api.ts (api)"
  participant H as "handle() in api.ts"
  participant S as search.ts
  participant L as pipeline/llmtask.ts
  U->>C: POST /api/qa {repoId, question, lang}
  C->>H: fetch 或桌面 ow_fetch
  H->>S: searchRepo(repoId, question, 12)
  S-->>H: SearchHit[]
  H->>L: answerQuestion(model, repo.name, question, ctx, lang)
  L-->>H: 纯文本回答
  H-->>U: {answer, sources}
```

`answerQuestion()`（`apps/server/src/pipeline/llmtask.ts`）的提示词要求「只依据给出内容作答，不足时明确说明，引用时给出文件路径」，上下文截断为 40 000 字符，并按 `lang` 切换中英文。问答不走向 SSE 流式输出——`/api/events` 只负责推送任务进度；`AskView` 因此在请求期间显示 `ask.thinking`，拿到结果后追加消息，并把最近 30 条按 `openwiki-ask-${repoId}` 存入 `localStorage`，回答用 `Markdown` 渲染、来源以 Badge 展示前 6 条。

前端网络层 `apps/web/src/api.ts` 统一封装：浏览器/开发态 `BASE = ""` 走 Vite 代理；桌面态通过 `invoke("ow_fetch")` 绕开 WKWebView 对本地 HTTP 的限制，并在 sidecar 端口就绪前轮询 `/api/info`。同一套检索能力也被 MCP 复用：`apps/server/src/mcp.ts` 的 `openwiki_search`（8 条）与 `openwiki_ask`（12 条）分别调用 `searchRepo()` 与 `answerQuestion()`，保证 Web、桌面与外部 Agent 行为一致。

## 验证

`apps/server/test/search.e2e.ts` 覆盖了端到端路径：等待 job 变为 `done` 后请求 `/api/search?q=hello`，断言命中 `greet.ts`；再以 `nonexistentterm` 断言返回空数组而非错误——即「无结果」是正常状态，前端据此渲染 `search.noResults` 空态。