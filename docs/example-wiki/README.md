# OpenWiki 示例输出

> 本目录由 `scripts/gen-example-wiki.ts` 调用**本机 OpenWiki 桌面 App** 对**本仓库全量内容**真实生成并导出（非 fake 演示内容）。
> 每次重跑都会从当前仓库重新生成，可用于验证新增内容是否被增量纳入。
> 生成时间：2026-12-13T02:33:41.240Z · 模型：`opencode/mimo-v2.6-flash-free` · 页面：13 · 中英双语

| # | 页面（中文 / English） | 说明 |
|---|---|---|
| 1 | [总体介绍](01-overview.md) / [Overview](en/01-overview.md) | 介绍 OpenWiki 的定位与目标，说明它如何把任意 Git 仓库转化为可检索、可问答的 DeepWiki 风格本地文档站。 |
| 2 | [架构概览](02-architecture.md) / [Architecture Overview](en/02-architecture.md) | 以进程与部署单元为视角，总览 Deno 服务端、React Web 前端、Tauri 桌面壳、下载站与 Cloudflare Worker 之间的分层边界与协作关系。 |
| 3 | [服务端核心](03-server-core.md) / [Server Core](en/03-server-core.md) | 讲解 apps/server 的启动入口、HTTP API 路由、配置加载、事件总线、定时调度、国际化与初始化流程等核心骨架。 |
| 4 | [Web 前端](04-web-frontend.md) / [Web Frontend](en/04-web-frontend.md) | 介绍 apps/web 的入口、API 客户端、Markdown 与代码渲染、主题和 i18n 体系，以及 Wiki、Search、Ask 等主要视图的组织方式。 |
| 5 | [桌面壳与下载站](05-desktop-shell.md) / [Desktop Shell & Download Site](en/05-desktop-shell.md) | 说明 Tauri v2 桌面应用的构建与权限配置、sidecar 打包脚本，以及 download 前端与 download-page 静态下载入口的实现。 |
| 6 | [数据流与处理管线](06-data-pipeline.md) / [Data Flow & Pipeline](en/06-data-pipeline.md) | 沿仓库接入到最终页面产出的主线，描述 ingest、indexer、llmtask 三段管线的输入输出、事件流转与导出路径。 |
| 7 | [存储层与多后端适配](07-storage-layer.md) / [Storage Layer & Adapters](en/07-storage-layer.md) | 讲解 storage 适配器抽象及其 SQLite、PostgreSQL、Cloudflare D1 与镜像同步实现，以及数据库初始化与迁移方式。 |
| 8 | [LLM 集成与任务编排](08-llm-integration.md) / [LLM Integration & Task Orchestration](en/08-llm-integration.md) | 说明仓库分类与 OpenCode 调用封装、llmtask 任务编排、模型巡检切换以及额度暂停恢复等机制如何驱动文档生成。 |
| 9 | [MCP 接口](09-mcp-interface.md) / [MCP Interface](en/09-mcp-interface.md) | 介绍服务端通过 Streamable HTTP 暴露的 MCP 工具与资源协议、受限文件访问能力及其端到端测试覆盖。 |
| 10 | [检索与问答](10-search-ask.md) / [Search & Ask](en/10-search-ask.md) | 描述 FTS5 全文检索与可选语义混合检索链路、Ask 视图的问答请求流程，以及前后端在检索问答场景下的协作方式。 |
| 11 | [许可与配额管理](11-licensing-quota.md) / [Licensing & Quota Management](en/11-licensing-quota.md) | 说明开源许可证识别与第三方声明生成、LLM 额度计量与暂停续跑调度，以及 Setup、Licenses 界面的交互流程。 |
| 12 | [测试策略](12-testing-strategy.md) / [Testing Strategy](en/12-testing-strategy.md) | 梳理以 e2e 为主的测试布局、sample-repo 夹具的构造方式，以及 CI 中的依赖检查与质量门禁。 |
| 13 | [部署与使用](13-deployment-usage.md) / [Deployment & Usage](en/13-deployment-usage.md) | 汇总本地 Deno 服务、Vite 前端、Tauri 桌面包与 Cloudflare Worker 静态部署的构建发布流程及日常使用方式。 |
