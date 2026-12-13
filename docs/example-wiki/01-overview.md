# 总体介绍

OpenWiki 是一个**把任意 Git 仓库转成 DeepWiki 风格本地文档站**的桌面应用。它的目标不是给单个项目手写一份 README，而是让「仓库 → 多页技术文档 → 可检索、可问答」这条链路可以一键跑通：给定一个本地目录或远程仓库地址，应用自动完成结构规划、逐页成文与本地索引，并在桌面上以阅读器形式呈现架构、数据流与关键机制。

## 定位

- **输入足够宽**：本地路径与远程 URL 都接受；远程地址会浅克隆到数据目录后再走同一条处理管线（`apps/server/src/pipeline/ingest.ts`）。
- **输出是站点而非片段**：产出多页文档、页内目录、上一篇/下一篇导航，并同时生成中英双语文案（`PageContent { zh, en }` 定义在 `apps/server/src/pipeline/llmtask.ts`）。
- **离线可用**：正文落盘、检索走 SQLite FTS5 本地索引（`apps/server/src/search.ts`），不依赖在线文档服务。
- **AI 能力外部化**：模型调用委托给 OpenCode 免费模型，额度耗尽时任务自动暂停并在重置后续跑，而不是报错丢弃进度。

## 一条主线的四个阶段

```mermaid
flowchart LR
  A["仓库<br/>本地目录 / 远程 URL"] --> B["ingest<br/>repomix 打包 + 文件清单"]
  B --> C["llmtask<br/>结构规划 generateStructure"]
  C --> D["llmtask<br/>逐页成文 generatePage"]
  D --> E["indexer<br/>切块 + FTS5 索引"]
  E --> F["Wiki 阅读器<br/>apps/web/src/views/WikiView.tsx"]
  E --> G["Search / Ask<br/>apps/server/src/search.ts"]
  E --> H["MCP server<br/>apps/server/src/mcp.ts"]
```

1. **摄入**：`ingest.ts` 用 repomix 库把仓库打包成单文件上下文，同时收集文件列表、目录树、README，并识别仓库里已存在的 wiki 页面（`docs/wiki/**`、`wiki/**` 等），供「完善已有 wiki」模式复用。
2. **规划与成文**：`generateStructure` 先产出页面计划（`PagePlan`：稳定 `key`、标题、父级、摘要、引用文件），`generatePage` 再逐页写作，因此页面之间可以保持层级与引用一致。
3. **索引**：`indexer.ts` 按 1600 字符、200 字符重叠切块写入 FTS5；配置了 embedding key 时再叠加语义检索，与全文结果做混合排序。
4. **消费**：同一份数据同时服务阅读器、检索问答与 MCP 客户端，避免为每种场景重复处理仓库。

## 组成与边界

| 单元 | 位置 | 职责 |
|---|---|---|
| Deno 服务端 | `apps/server`（入口 `main.ts`） | 加载配置、初始化 DB、启动调度器与 HTTP 服务；以 `deno compile` 打成 sidecar |
| 调度器 | `apps/server/src/scheduler.ts` | 持久化任务队列、额度暂停/续跑、模型失效处理 |
| React 前端 | `apps/web`（视图在 `src/views/`） | Wiki、Search、Ask、模型、仓库管理、环境检测等界面 |
| Tauri 桌面壳 | `src-tauri` | 承载 WebView UI 并拉起 sidecar 二进制 |
| 下载与托管 | `apps/download`、`cloudflare/` | 下载站构建产物与 Worker 静态托管 |

服务端入口刻意保持极薄：`main.ts` 只做「加载配置 → 初始化 DB → 启动调度器 → `Deno.serve`」，业务逻辑全部落在 `src/` 下的管线、存储与接口模块中，因此既能随桌面应用分发，也能独立运行调试。

## 可验证性

仓库自带 `docs/example-wiki`，由 `scripts/gen-example-wiki.ts`（`deno task wiki:example`）调用本机应用对仓库全量内容真实生成，中英双语同步产出。每次迭代重跑即可确认新增内容是否被增量纳入——这使「文档站是否真的描述了当前代码」成为一个可重复检验的事实，而不是一句承诺。

后续页面将分别展开架构分层、服务端骨架、前端组织、管线细节、存储适配、LLM 编排、MCP 接口、检索问答、许可配额、测试与部署。