# Contributing Guide

English · [简体中文](CONTRIBUTING.md)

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
