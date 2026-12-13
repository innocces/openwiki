# Architecture Overview

OpenWiki is made of three artifact types across five units: a Deno workspace containing the **server** and the **web frontend** (`deno.json` lists `apps/server`, `apps/web`, `apps/download` in `workspace`), a Rust-written **Tauri desktop shell** (`src-tauri/`), and a **download site** deployed to Cloudflare (`cloudflare/worker.js` plus static assets). The boundary is simple: all business state lives in the server; every other unit is either a shell around it or a distribution channel for it.

## Deployment units

| Unit | Entry point | Responsibility | Artifact |
| --- | --- | --- | --- |
| Server | `apps/server/main.ts` | Config loading, DB init, scheduler, HTTP/SSE/MCP | `openwiki-server` binary from `deno compile` |
| Web frontend | `apps/web/src/main.tsx` | UI only; talks to server via HTTP + SSE | static files in `apps/web/dist` |
| Desktop shell | `src-tauri/src/main.rs` | Hosts the sidecar, tray, auto-update, request forwarding | installer + `externalBin` |
| Download page | `apps/download/src` | Landing page and download entry points | built into `cloudflare/public/` |
| Edge Worker | `cloudflare/worker.js` | Static fallback, release proxy, R2 video | Workers + Assets + R2 |

## Runtime boundaries

In the desktop form, `main.rs` spawns the sidecar through `tauri_plugin_shell` on the fixed port `41888`, parses `[openwiki-server] listening on http://127.0.0.1:<port>` from stdout, and injects that address into the WebView as `window.__OPENWIKI_API__`. `apps/web/src/api.ts` reads that global as the API `BASE`, so the UI never hardcodes a port.

Because the WebView restricts local http calls, backend requests can also go through the `ow_fetch` command on Rust's `reqwest` stack. The shell only forwards method/headers/body transparently and adds no business logic.

```mermaid
flowchart LR
  subgraph Desktop["Desktop app (Tauri, src-tauri/)"]
    UI["WebView<br/>apps/web/dist"]
    RUST["ow_fetch command<br/>src-tauri/src/main.rs"]
  end

  subgraph ServerProc["sidecar process (apps/server/)"]
    API["handle()<br/>src/api.ts"]
    SSE["/api/events"]
    MCP["/mcp"]
    DB[("SQLite<br/>data dir")]
    SCH["scheduler<br/>src/scheduler.ts"]
  end

  UI -->|"window.__OPENWIKI_API__ + HTTP"| API
  UI -->|"ow_fetch (reqwest)"| RUST
  RUST --> API
  API --> DB
  API --> SSE --> UI
  API --> MCP
  SCH --> DB
  SCH -->|"publish()"| SSE
```

Inside the server it is one single-process pipeline: `main.ts` runs `loadConfig()` then `initDb()`, exiting with `Deno.exit(1)` on failure; then `schedulerStart()` brings up scheduling and `Deno.serve` hands every request to `handle()`. `handle()` is a framework-free path dispatcher covering `/api/events` (SSE with a 15-second heartbeat), `/mcp` (POST JSON-RPC 2.0), `/api/repos`, `/api/models`, `/api/setup/*` and more. Job state changes are written to the event bus via `publish()` and pushed to all SSE subscribers.

## Build and distribution chain

- `deno task server:dev` and `web:dev` run the server and frontend separately; `web:build` produces the static bundle that becomes Tauri's `frontendDist` (`../apps/web/dist`).
- `scripts/build-sidecar.sh` calls `deno compile -A` and writes `src-tauri/openwiki-server-<triple>` for the target triple, matching `externalBin: ["openwiki-server"]` in `tauri.conf.json`; it also copies a copy into `target/debug/` for `cargo dev`.
- The download site has its own chain: `deno task download:build` builds `apps/download`, copies `dist/client` into `cloudflare/public/`, runs `scripts/finalize-download.ts`, then deploys with `wrangler`. In the Worker, `/api/latest-release` avoids the GitHub API (anonymous limits cause frequent 403s) by resolving the `releases/latest` 302 to a tag and then scraping the `expanded_assets` page for asset links; successful responses are cached at the edge for 10 minutes. `/demo/demo-app.mov` is served from the `DEMO` R2 binding, sidestepping the 25MB Assets limit.

In one sentence: **the server is the only stateful core, the frontend and the desktop shell are just two entry points into it, and the download page plus Worker exist only to deliver installers** — they share no code, only an HTTP contract.