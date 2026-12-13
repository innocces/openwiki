# Overview

OpenWiki is a desktop app that **turns any Git repository into a local, DeepWiki-style documentation site**. It is not about hand-writing one README per project: the goal is to make the whole chain — repository → multi-page technical docs → searchable and answerable — run end to end. Given a local directory or a remote repository URL, the app plans a page structure, writes each page, builds a local index, and presents architecture, data flow and key mechanisms in a desktop reader.

## Positioning

- **Broad input**: both local paths and remote URLs are accepted; remote URLs are shallow-cloned into the data directory and then follow the same pipeline (`apps/server/src/pipeline/ingest.ts`).
- **A site, not fragments**: output is a multi-page document set with an on-page TOC and previous/next navigation, produced in both Chinese and English (`PageContent { zh, en }` in `apps/server/src/pipeline/llmtask.ts`).
- **Offline by default**: pages are stored on disk and search runs against a local SQLite FTS5 index (`apps/server/src/search.ts`), with no dependency on an online docs service.
- **AI is externalized**: model calls are delegated to OpenCode free models; when quota runs out, jobs pause and resume after reset instead of failing and losing progress.

## One mainline, four stages

```mermaid
flowchart LR
  A["Repository<br/>local dir / remote URL"] --> B["ingest<br/>repomix pack + file list"]
  B --> C["llmtask<br/>plan structure (generateStructure)"]
  C --> D["llmtask<br/>write pages (generatePage)"]
  D --> E["indexer<br/>chunking + FTS5 index"]
  E --> F["Wiki reader<br/>apps/web/src/views/WikiView.tsx"]
  E --> G["Search / Ask<br/>apps/server/src/search.ts"]
  E --> H["MCP server<br/>apps/server/src/mcp.ts"]
```

1. **Ingest**: `ingest.ts` packs the repository into a single-file context with the repomix library, collects the file list, directory tree and README, and detects existing wiki pages (`docs/wiki/**`, `wiki/**`, and similar) so the "refine existing wiki" mode can build on them.
2. **Plan and write**: `generateStructure` produces a page plan (`PagePlan`: stable `key`, title, parent, summary, referenced files), then `generatePage` writes each page — which keeps hierarchy and references consistent across pages.
3. **Index**: `indexer.ts` splits content into 1600-character chunks with 200-character overlap and inserts them into FTS5; when an embedding key is configured, semantic retrieval is added and merged with full-text hits.
4. **Consume**: the same data serves the reader, search/ask and MCP clients, so the repository is never reprocessed per use case.

## Components and boundaries

| Unit | Location | Responsibility |
|---|---|---|
| Deno server | `apps/server` (entry `main.ts`) | Load config, init DB, start scheduler and HTTP server; compiled to a sidecar via `deno compile` |
| Scheduler | `apps/server/src/scheduler.ts` | Persistent job queue, quota pause/resume, model-expiry handling |
| React frontend | `apps/web` (views in `src/views/`) | Wiki, Search, Ask, models, repository management, environment setup |
| Tauri shell | `src-tauri` | Hosts the WebView UI and launches the sidecar binary |
| Download & hosting | `apps/download`, `cloudflare/` | Download-site build output and Worker static hosting |

The server entry stays deliberately thin: `main.ts` only does "load config → init DB → start scheduler → `Deno.serve`". All behavior lives in the pipeline, storage and API modules under `src/`, so the same code runs both inside the desktop app and standalone for debugging.

## Verifiability

The repository ships `docs/example-wiki`, generated for real from this repository's full contents by `scripts/gen-example-wiki.ts` (`deno task wiki:example`) through the local app, with Chinese and English produced together. Re-running it after each iteration shows whether new content is picked up incrementally — making "the docs describe the current code" a repeatable check rather than a promise.

Later pages cover the architecture layers, server core, frontend organization, pipeline details, storage adapters, LLM orchestration, the MCP interface, search and ask, licensing and quota, testing, and deployment.