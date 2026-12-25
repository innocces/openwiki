<div align="center">

<img src="apps/web/assets/icon.svg" width="72" alt="OpenWiki icon" />

# OpenWiki

**把任何仓库，变成可检索的知识库。**

[简体中文](README.md) · [English](README.en.md)

DeepWiki 风格 · Deno 桌面应用 · AI 能力来自 [OpenCode](https://opencode.ai) 免费模型

</div>

---

## 简体中文

OpenWiki 在本地为你的代码仓库生成 DeepWiki 风格的技术文档：架构、数据流、关键机制，逐页成文、全文可检索、可对话问答。额度耗尽时自动等待重置并续跑。

### 功能

- **仓库 → Wiki**：本地目录或远程 URL，自动生成多页技术文档（结构规划 → 逐页成文 → 本地索引）
- **完善已有 wiki**：识别仓库中已有文档（`docs/wiki`、`wiki/` 等），保留优点、补齐缺失、升级过时内容
- **界面预览**：下载页提供 7 张真实截图的 3D 自动轮播
- **编辑器风代码渲染**：shiki 全语言语法高亮、行号、一键复制；Mermaid 架构图与正文图片均可点击全屏查看 / 下载
- **阅读体验**：页内目录、上一篇 / 下一篇导航、一键复制页面 Markdown；检索结果词元高亮
- **自定义主题**：深色 / 浅色 / 跟随系统 + 5 种强调色，Wiki 正文与代码块同步跟随
- **额度续跑**：免费额度耗尽自动暂停（UTC 午夜重置倒计时），重置后从断点续跑，不重复消耗
- **Token 统计**：任务面板实时展示本次生成的输入 / 输出 / 合计 token 与 LLM 调用次数
- **知识库管理**：独立页面锁定 / 解锁 / 删除知识库（锁定后禁止删除与重新生成），侧栏单项支持快捷删除
- **模型巡检**：每 6 小时拉取 OpenCode 免费模型清单，评分推荐（依据透明展示），模型失效自动切换或交由用户选择
- **本地检索**：SQLite FTS5 全文索引离线可用；可选配置 embedding key 启用语义混合检索；支持「全部知识库」跨库检索与问答，结果标注所属知识库并可跳转
- **MCP server**：把已生成的知识库接入 Claude Code / opencode 等客户端；内置受限文件工具（列目录 / 读源码 / 搜索文件），无需额外 filesystem server —— 指南见 [docs/mcp.md](docs/mcp.md)
- **Bot 协作**：钉钉 / 飞书多机器人（全能 / 绑定知识库）基于项目知识库问答（含代码引用与 Git 提交推断），通过 Cloudflare Worker 出站轮询中转，无需公网入站；回答先发状态再编辑/流式；secret 采用 AES-256-GCM 加密且 API 只返回掩码；发现问题后仅在你确认时创建 GitHub/GitLab PR/MR（描述含分析/原因/方案/范围/回归建议）；支持全局硬规则 —— 指南见 [docs/bots.md](docs/bots.md)
- **自动增量**：每 5 分钟检测仓库提交/内容指纹变化，自动升级 wiki；切回旧提交或分叉时会暂停，避免旧分支污染；知识库侧栏「Git」页签高亮触发增量的提交
- **单库独立设置**：每个知识库独立配置模型、Git 基线、Bot 绑定、硬规则，以及本机 Agent 工具（opencode / Claude / Codex / Pi，支持 CLI / service / daemon 代理）
- **离线分享**：整库可导出为单文件 HTML（自带目录与样式），也可导出 Markdown；每次 Release 随附 `deps-licenses.yaml` 记录该版本全部依赖与许可证
- **演示模式**：由 Wiki 页面自动生成幻灯片大纲，全屏展示、方向键翻页，适合快速回顾一个项目
- **国际化**：界面简体中文 / English 一键切换
- **法律信息**：第三方许可、免责声明、模型隐私提示内置应用

### 截图

| | |
|---|---|
| ![Wiki 阅读器](docs/screenshots/wiki-reader.png) | ![知识库问答](docs/screenshots/ask.png) |
| *Wiki 阅读器：目录树 · Mermaid 图 · 双语正文 · 页内查找 · HTML 导出* | *知识库问答：单库 / 全部知识库 · 引用来源 · 历史持久化* |
| ![知识图谱](docs/screenshots/graph.png) | ![演示模式](docs/screenshots/slides.png) |
| *放射状知识图谱：可缩放 / 拖拽 / 点击跳转* | *演示模式：由 Wiki 自动生成幻灯片，方向键翻页* |
| ![快捷键](docs/screenshots/shortcuts.png) | |
| *快捷键：`/` 检索 · `?` 帮助 · 页内查找与翻页* | |
| ![知识库管理](docs/screenshots/repos.png) | |
| *知识库管理：锁定 / 解锁 · 删除保护 · 导出数据库* | |
| ![引入仓库](docs/screenshots/add-repo.png) | ![模型管理](docs/screenshots/models.png) |
| *引入仓库：原生目录选择 / 远程 URL · 模型选择* | *模型管理：免费模型清单 · 透明评分依据* |
| ![检索](docs/screenshots/search.png) | ![环境检测](docs/screenshots/setup.png) |
| *本地全文检索（离线可用 · 关键词高亮）* | *环境检测：缺失说明 + 引导安装（支持国内镜像）* |
| ![法律信息](docs/screenshots/licenses.png) | |
| *法律信息：许可 · 免责 · 隐私提示* | |
| ![Bot 协作](docs/screenshots/bots.png) | |
| *Bot 协作：钉钉/飞书问答 · 中转 · PR/MR* | |

下载页（Cloudflare Workers，TanStack Start + shadcn/ui + Tailwind v4，`deno task download:build` 构建）：

![下载页](docs/screenshots/download-page.png)

下载页支持 GitHub / 国内加速源自主切换，并可直接预览下方示例 Wiki 的每一页（中英双语切换）。

### 示例输出

[docs/example-wiki](docs/example-wiki) 由 `deno task wiki:example` 调用**本机 OpenWiki App** 对**本仓库全量内容**真实生成（非演示内容），中英双语同步产出（`en/` 子目录）。每次迭代重跑即可验证新增内容是否被增量纳入，下方链接由脚本自动维护：

<!-- example-wiki:start -->

| 页面（中文 / English） | 说明 |
|---|---|
| [总体介绍](docs/example-wiki/01-overview.md) / [Overview](docs/example-wiki/en/01-overview.md) | 介绍 OpenWiki 的定位与目标，说明它如何把任意 Git 仓库转化为可检索、可问答的 DeepWiki 风格本地文档站。 |
| [架构概览](docs/example-wiki/02-architecture.md) / [Architecture Overview](docs/example-wiki/en/02-architecture.md) | 以进程与部署单元为视角，总览 Deno 服务端、React Web 前端、Tauri 桌面壳、下载站与 Cloudflare Worker 之间的分层边界与协作关系。 |
| [服务端核心](docs/example-wiki/03-server-core.md) / [Server Core](docs/example-wiki/en/03-server-core.md) | 讲解 apps/server 的启动入口、HTTP API 路由、配置加载、事件总线、定时调度、国际化与初始化流程等核心骨架。 |
| [Web 前端](docs/example-wiki/04-web-frontend.md) / [Web Frontend](docs/example-wiki/en/04-web-frontend.md) | 介绍 apps/web 的入口、API 客户端、Markdown 与代码渲染、主题和 i18n 体系，以及 Wiki、Search、Ask 等主要视图的组织方式。 |
| [桌面壳与下载站](docs/example-wiki/05-desktop-shell.md) / [Desktop Shell & Download Site](docs/example-wiki/en/05-desktop-shell.md) | 说明 Tauri v2 桌面应用的构建与权限配置、sidecar 打包脚本，以及 download 前端与 download-page 静态下载入口的实现。 |
| [数据流与处理管线](docs/example-wiki/06-data-pipeline.md) / [Data Flow & Pipeline](docs/example-wiki/en/06-data-pipeline.md) | 沿仓库接入到最终页面产出的主线，描述 ingest、indexer、llmtask 三段管线的输入输出、事件流转与导出路径。 |
| [存储层与多后端适配](docs/example-wiki/07-storage-layer.md) / [Storage Layer & Adapters](docs/example-wiki/en/07-storage-layer.md) | 讲解 storage 适配器抽象及其 SQLite、PostgreSQL、Cloudflare D1 与镜像同步实现，以及数据库初始化与迁移方式。 |
| [LLM 集成与任务编排](docs/example-wiki/08-llm-integration.md) / [LLM Integration & Task Orchestration](docs/example-wiki/en/08-llm-integration.md) | 说明仓库分类与 OpenCode 调用封装、llmtask 任务编排、模型巡检切换以及额度暂停恢复等机制如何驱动文档生成。 |
| [MCP 接口](docs/example-wiki/09-mcp-interface.md) / [MCP Interface](docs/example-wiki/en/09-mcp-interface.md) | 介绍服务端通过 Streamable HTTP 暴露的 MCP 工具与资源协议、受限文件访问能力及其端到端测试覆盖。 |
| [检索与问答](docs/example-wiki/10-search-ask.md) / [Search & Ask](docs/example-wiki/en/10-search-ask.md) | 描述 FTS5 全文检索与可选语义混合检索链路、Ask 视图的问答请求流程，以及前后端在检索问答场景下的协作方式。 |
| [许可与配额管理](docs/example-wiki/11-licensing-quota.md) / [Licensing & Quota Management](docs/example-wiki/en/11-licensing-quota.md) | 说明开源许可证识别与第三方声明生成、LLM 额度计量与暂停续跑调度，以及 Setup、Licenses 界面的交互流程。 |
| [测试策略](docs/example-wiki/12-testing-strategy.md) / [Testing Strategy](docs/example-wiki/en/12-testing-strategy.md) | 梳理以 e2e 为主的测试布局、sample-repo 夹具的构造方式，以及 CI 中的依赖检查与质量门禁。 |
| [部署与使用](docs/example-wiki/13-deployment-usage.md) / [Deployment & Usage](docs/example-wiki/en/13-deployment-usage.md) | 汇总本地 Deno 服务、Vite 前端、Tauri 桌面包与 Cloudflare Worker 静态部署的构建发布流程及日常使用方式。 |

<!-- example-wiki:end -->

### 开发

```bash
deno install                    # 安装 npm 依赖（node_modules）
deno task server:dev            # 后端（默认随机端口，OPENWIKI_PORT 可固定）
deno task web:dev               # 前端（Vite，代理到 OPENWIKI_PORT）
deno task server:test           # 后端 e2e（fake LLM 模式，无需模型额度）
deno task notices               # 重新生成 THIRD_PARTY_NOTICES.md
./scripts/build-sidecar.sh      # deno compile → src-tauri/sidecar/
cd src-tauri && cargo build     # 桌面壳
```

无额度/无网调试：`OPENWIKI_FAKE_LLM=1`；注入额度错误：`OPENWIKI_FAKE_QUOTA_FAIL=N`；注入模型失效：`OPENWIKI_FAKE_MODEL_FAIL=1`。

### 架构

```
Tauri v2 壳 (Rust, src-tauri)
 ├─ WebView UI (React + Tailwind v4 + shadcn/ui, apps/web)
 └─ sidecar: openwiki-server (deno compile, apps/server)
      ├─ repomix 库（仓库打包）
      ├─ opencode service / CLI 客户端（免费模型执行 agent 任务）
      ├─ 调度器（SQLite 持久化任务队列 + 额度暂停/续跑 + 模型失效处理）
      ├─ FTS5 检索 + 可选语义
      └─ MCP server
```

### 发版

打 tag（`v*`）触发 `.github/workflows/release.yml`：macOS（Apple Silicon + Intel）/ Windows / Linux 矩阵构建 → GitHub Release + `latest.json`（内置 updater 自动更新）；下载页同步发布 GitHub Pages。

### 许可

[MIT](LICENSE)。第三方组件许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与应用内「法律信息」页。

共建指南：[CONTRIBUTING.md](CONTRIBUTING.md) · English guide: [CONTRIBUTING.en.md](CONTRIBUTING.en.md)

---
