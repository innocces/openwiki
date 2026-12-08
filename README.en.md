<div align="center">

<img src="apps/web/assets/icon.svg" width="72" alt="OpenWiki icon" />

# OpenWiki

**Turn any repository into a searchable knowledge base.**

[简体中文](README.md) · [English](README.en.md)

DeepWiki-style · Deno desktop app · AI via [OpenCode](https://opencode.ai) free models

</div>

---

### Features

- **Repo → Wiki**: local directory or remote URL; multi-page technical docs (structure planning → per-page generation → local index)
- **Refine existing wiki**: detects existing docs (`docs/wiki`, `wiki/` and similar); keeps what works, fills gaps, upgrades stale content
- **Editor-grade code rendering**: shiki syntax highlighting for all languages, line numbers, one-click copy; Mermaid diagrams and inline images open full-screen with download
- **Reading experience**: on-page TOC, previous/next navigation, copy page as Markdown; search hits are highlighted
- **Custom themes**: dark / light / system + 5 accent colors, applied to UI, wiki prose and code blocks
- **Quota-aware resume**: jobs pause on free-quota exhaustion (UTC-midnight countdown) and resume from the last checkpoint — no wasted tokens
- **Token stats**: the job panel shows input / output / total tokens and LLM call count in real time
- **Knowledge base management**: lock / unlock / delete in a dedicated page (locked bases cannot be deleted or regenerated), plus quick delete per sidebar item
- **Model inspection**: OpenCode free-model list refreshed every 6h with transparent scoring; expired models auto-switch (opt-in) or hand-pick
- **Local search**: SQLite FTS5 full-text index works offline; optional embedding key for hybrid semantic search
- **MCP server**: expose generated knowledge bases to Claude Code / opencode / other MCP clients; built-in sandboxed file tools (list / read / search source files), no extra filesystem server — see [docs/mcp.en.md](docs/mcp.en.md)
- **i18n**: Simplified Chinese / English UI switcher
- **Legal info**: third-party licenses, disclaimers and model privacy notices built in

### Screenshots

| | |
|---|---|
| ![Wiki reader](docs/screenshots/wiki-reader.png) | ![Add repository](docs/screenshots/add-repo.png) |
| *Wiki reader: TOC · Mermaid diagrams · shiki highlighting* | *Add repository: local dir / remote URL · model picker* |
| ![Models](docs/screenshots/models.png) | ![Search](docs/screenshots/search.png) |
| *Models: free-model list with transparent scoring* | *Local full-text search (offline)* |
| ![Environment](docs/screenshots/setup.png) | ![Legal](docs/screenshots/licenses.png) |
| *Environment: guided install with China-mirror option* | *Legal: licenses · disclaimers · privacy notices* |
| ![Knowledge bases](docs/screenshots/repos.png) | |
| *Knowledge bases: lock / unlock · delete protection* | |

Download page (GitHub Pages):

![Download page](docs/screenshots/download-page.png)

### Example output

[docs/example-wiki](docs/example-wiki) is OpenWiki's generated output **for this very repository** (demo content):

| Page | Summary |
|---|---|
| [Overview](docs/example-wiki/01-overview.md) | purpose, scope and structure |
| [Architecture](docs/example-wiki/02-architecture.md) | modules and data flow |
| [Data persistence](docs/example-wiki/03-data-persistence.md) | SQLite schema and job checkpoints |
| [Scheduling & quota resume](docs/example-wiki/04-scheduling.md) | queue state machine, quota waiting, model switching |

### Development

```bash
deno install                    # install npm deps (node_modules)
deno task server:dev            # backend (random port; pin with OPENWIKI_PORT)
deno task web:dev               # frontend (Vite, proxies to OPENWIKI_PORT)
deno task server:test           # backend e2e (fake LLM mode — no model quota needed)
deno task notices               # regenerate THIRD_PARTY_NOTICES.md
./scripts/build-sidecar.sh      # deno compile → src-tauri/sidecar/
cd src-tauri && cargo build     # desktop shell
```

Debug without quota/network: `OPENWIKI_FAKE_LLM=1`; inject quota errors: `OPENWIKI_FAKE_QUOTA_FAIL=N`; inject model expiry: `OPENWIKI_FAKE_MODEL_FAIL=1`.

### Architecture

```
Tauri v2 shell (Rust, src-tauri)
 ├─ WebView UI (React + Tailwind v4 + shadcn/ui, apps/web)
 └─ sidecar: openwiki-server (deno compile, apps/server)
      ├─ repomix library (repository packing)
      ├─ opencode service / CLI client (free models run agent tasks)
      ├─ scheduler (SQLite-backed job queue + quota pause/resume + model-expiry handling)
      ├─ FTS5 search + optional semantic
      └─ MCP server
```

### Release

Tag `v*` triggers `.github/workflows/release.yml`: matrix builds for macOS (Apple Silicon + Intel) / Windows / Linux → GitHub Release + `latest.json` (built-in updater); the download page is published to GitHub Pages.

### License

[MIT](LICENSE). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the in-app Legal page.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributing guidelines.
