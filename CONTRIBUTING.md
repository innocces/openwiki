# Contributing / 共建指南

<div align="center">

[简体中文](#简体中文-1) · [English](#english-1)

</div>

---

## 简体中文

感谢参与 OpenWiki 共建！本指南覆盖环境搭建、开发流程与提交约定。

### 环境准备

| 工具 | 版本要求 | 说明 |
|---|---|---|
| Deno | ≥ 2.4 | 后端 + 前端构建工具链（无 Node 依赖） |
| Rust | stable | 仅桌面壳（`src-tauri`）开发需要 |
| git | ≥ 2.40 | |

```bash
git clone https://github.com/innocces/openwiki && cd openwiki
deno install          # 安装依赖
deno task server:dev  # 后端
deno task web:dev     # 前端（另开终端；默认代理到 58080，可用 OPENWIKI_PORT 调整）
```

### 目录结构

```
apps/server        Deno 后端（管线/调度/opencode 集成/检索/MCP）
apps/web           React + Tailwind v4 + shadcn/ui 前端
apps/download-page 静态下载页（GitHub Pages）
src-tauri          Tauri v2 桌面壳
scripts            构建/生成脚本（sidecar、许可清单）
docs/screenshots   README 截图
test (apps/server) 按测试点分文件的 e2e
```

### 开发约定

1. **测试先行**：改动后端行为请同步补 `apps/server/test/*.e2e.ts`（按测试点一文件）；跑 `deno task server:test`（fake LLM 模式，不消耗额度）。
2. **i18n**：所有用户可见文案走 `react-i18next`（`apps/web/src/i18n/index.ts` 增加键值），后端自有文案进 `apps/server/src/i18n.ts`；禁止在视图里写死中文/英文字符串。
3. **设计**：UI 用 Tailwind v4 + shadcn/ui 组件（`apps/web/src/components/ui/`）；图标用 `lucide-react`；不引入新的色相（主色 wiki 绿，语义色从主色/中性推导）。
4. **许可**：新增 npm 依赖后运行 `deno task notices` 更新 `THIRD_PARTY_NOTICES.md` 并一并提交；禁止引入 copyleft（GPL/AGPL）运行时依赖。
5. **样式**：代码风格交给 `deno fmt`（提交前运行）；`deno check apps/server/main.ts` 应 0 错误。

### 提交与 PR

- 分支命名：`feat/xxx`、`fix/xxx`、`docs/xxx`。
- 提交信息：英文或中文均可，建议遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)（`feat:` / `fix:` / `docs:` / `chore:`）。
- PR 必须通过 CI（类型检查 + e2e + web 构建 + 桌面壳编译检查）。
- 涉及需求/设计变更：先在 issue 里对齐，再改代码；设计基准记录在 `.demand/design.md`（该目录不入库，仅本地）。

### 行为准则

保持友善与尊重；讨论聚焦技术本身。

---

## English

Thanks for contributing to OpenWiki! This guide covers setup, workflow and commit conventions.

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Deno | ≥ 2.4 | Backend + frontend toolchain (no Node required) |
| Rust | stable | Only for the desktop shell (`src-tauri`) |
| git | ≥ 2.40 | |

```bash
git clone https://github.com/innocces/openwiki && cd openwiki
deno install          # install deps
deno task server:dev  # backend
deno task web:dev     # frontend (separate terminal; proxies to 58080, adjust via OPENWIKI_PORT)
```

### Layout

```
apps/server        Deno backend (pipeline / scheduler / opencode integration / search / MCP)
apps/web           React + Tailwind v4 + shadcn/ui frontend
apps/download-page Static download page (GitHub Pages)
src-tauri          Tauri v2 desktop shell
scripts            Build/generation scripts (sidecar, license notices)
docs/screenshots   README screenshots
test (apps/server) e2e tests, one file per test point
```

### Conventions

1. **Tests first**: backend behavior changes come with `apps/server/test/*.e2e.ts` (one file per test point); run `deno task server:test` (fake LLM mode — no quota consumed).
2. **i18n**: all user-visible strings go through `react-i18next` (add keys in `apps/web/src/i18n/index.ts`); backend-owned copy lives in `apps/server/src/i18n.ts`. No hardcoded Chinese/English strings in views.
3. **Design**: Tailwind v4 + shadcn/ui components (`apps/web/src/components/ui/`); icons from `lucide-react`; no new hues (primary wiki-green; semantic colors derive from it/neutrals).
4. **Licensing**: after adding npm deps run `deno task notices` and commit the updated `THIRD_PARTY_NOTICES.md`; copyleft (GPL/AGPL) runtime dependencies are not allowed.
5. **Style**: `deno fmt` before committing; `deno check apps/server/main.ts` must pass with 0 errors.

### Commits & PRs

- Branches: `feat/xxx`, `fix/xxx`, `docs/xxx`.
- Commit messages: follow [Conventional Commits](https://www.conventionalcommits.org/en/) (`feat:` / `fix:` / `docs:` / `chore:`); either language is fine.
- PRs must pass CI (type check + e2e + web build + desktop shell check).
- For requirement/design changes, align in an issue first. The design baseline lives in `.demand/design.md` (local-only, not committed).

### Code of Conduct

Be friendly and respectful; keep discussions technical.
