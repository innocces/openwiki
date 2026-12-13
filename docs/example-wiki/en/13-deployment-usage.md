# Deployment & Usage

OpenWiki ships four independently built artifacts: the Deno server (`apps/server`), the Vite frontend (`apps/web`), the Tauri desktop shell (`src-tauri`) and the download site (`apps/download` + `cloudflare`). Day-to-day development touches the first two, users install the third, and the fourth is the landing page.

```mermaid
flowchart TD
  subgraph Dev["Local development"]
    A1["deno install"] --> A2["deno task server:dev<br/>OpenWiki Server :random port / OPENWIKI_PORT"]
    A1 --> A3["deno task web:dev<br/>Vite :5173 proxying to server"]
  end

  subgraph Desktop["Desktop packaging"]
    B1["./scripts/build-sidecar.sh<br/>deno compile → src-tauri/openwiki-server-&lt;triple&gt;"]
    B2["deno task web:build → apps/web/dist"]
    B3["cargo build / tauri-action"]
    B1 --> B3
    B2 --> B3
  end

  subgraph Download["Download site"]
    C1["deno task --cwd apps/download build"]
    C2["cp → cloudflare/public"]
    C3["scripts/finalize-download.ts<br/>inject entry script and CSS"]
    C1 --> C2 --> C3
  end

  Desktop --> D["tag v* → release.yml<br/>per-platform bundles + latest.json"]
  Download --> E["wrangler deploy<br/>Worker + Assets + R2"]
```

## Local development: Deno server + Vite frontend

Start with `deno install` for npm dependencies (the root `deno.json` sets `nodeModulesDir: auto`, with `apps/server`, `apps/web` and `apps/download` in the workspace). Then `deno task server:dev` runs `apps/server/main.ts` under `--watch`, while `deno task web:dev` serves Vite on port 5173 and proxies to the server.

Server settings live in `apps/server/src/config.ts`: `OPENWIKI_PORT` defaults to `0` (a random free port), `OPENWIKI_HOST` defaults to `127.0.0.1`, `OPENWIKI_DATA_DIR` chooses the data directory, and `OPENWIKI_DB_BACKEND` selects SQLite, PostgreSQL or D1.

For quota-free debugging use `OPENWIKI_FAKE_LLM=1`; `OPENWIKI_FAKE_QUOTA_FAIL=N` injects N quota errors to exercise the pause → reset → resume path; `OPENWIKI_FAKE_MODEL_FAIL=1` forces the expired-model branch (see `apps/server/src/llm/opencode.ts`). Backend e2e is `deno task server:test`, i.e. `deno test -A --no-check test/*.e2e.ts` from `apps/server/deno.json`, entirely fake-LLM driven and quota-free.

## Desktop packaging

`scripts/build-sidecar.sh` compiles `apps/server/main.ts` with `deno compile -A` into `src-tauri/openwiki-server-<target-triple>`, adding `--target` automatically when `TARGET_TRIPLE` differs from the host triple. It also copies the binary to `src-tauri/target/debug/sidecar/openwiki-server` (triple suffix dropped) so `cargo dev` resolves it the way plugin-shell expects.

In `src-tauri/tauri.conf.json`, `externalBin: ["openwiki-server"]` pairs with `frontendDist: "../apps/web/dist"` and a `beforeBuildCommand` that builds the web app. At runtime `src-tauri/src/main.rs` spawns `.sidecar("openwiki-server")` with `OPENWIKI_PORT=41888`, parses `listening on http://127.0.0.1:<port>` from stdout, and writes the address into `window.__OPENWIKI_API__`. Every backend call goes through the `ow_fetch` command using reqwest, sidestepping WKWebView restrictions on local http.

## Download site and Cloudflare deployment

`deno task download:build` chains three steps: build `apps/download`, copy `dist/client` into `cloudflare/public`, then run `scripts/finalize-download.ts`. That script reads the bootstrap manifest inside `_shell.html`, extracts `/assets/index-*.js` plus stylesheet paths, and injects `<script type="module">` and `<link rel="stylesheet">` into the generated `index.html`.

`cloudflare/wrangler.jsonc` declares the `worker.js` entry, the `./public` assets directory (`not_found_handling: single-page-application`) and an R2 binding `DEMO → openwiki-demo`. `cloudflare/worker.js` has three routes: `/api/latest-release` proxies GitHub Releases server-side (following the 302 tag, scraping the `expanded_assets` page, edge-cached for 600s, success responses only, to avoid anonymous API rate limits); `/demo/demo-app.mov` streams from R2 past the 25MB Assets limit; everything else falls through to `env.ASSETS`.

## Releases and CI

Pushing a `v*` tag triggers `.github/workflows/release.yml` across macOS arm64, macOS x86_64 (cross-compiled on an arm runner), Ubuntu 22.04 and Windows. Each job regenerates third-party notices with `deno task notices`, compiles the sidecar for `TARGET_TRIPLE`, then lets `tauri-action` publish the Release and `latest.json`. The updater endpoint in `tauri.conf.json` points at `releases/latest/download/latest.json`, with the signing public key embedded in `plugins.updater.pubkey`. A `download-page` job publishes `./apps/download-page` to GitHub Pages.

`.github/workflows/ci.yml` has three jobs: server type-check (`deno check apps/server/main.ts`) plus e2e; web install, notices freshness check and build; and a desktop matrix that compiles the sidecar and runs `cargo check`.

## Everyday usage

On first launch, confirm dependencies in the Environment view, then add a repository (local directory or remote URL) and pick a model from the Add Repository view. The job panel reports progress and token counts; when free quota runs out the job pauses with a UTC-midnight countdown and resumes from the last checkpoint. The Knowledge Bases view can lock a wiki (no delete or regenerate while locked) or delete it.

To expose wikis to Claude Code, opencode or Cursor, use the built-in MCP server at `http://127.0.0.1:41888/mcp` (Streamable HTTP, stateless). The desktop port is fixed; CLI/dev ports are dynamic and must be read from the Environment view — see `docs/mcp.md`. `deno task wiki:example` regenerates the sample wiki; `scripts/export-wiki.ts` takes `<dataDir> <repoId> <outDir>`, dumps finished pages from the `wiki_page` table and writes an index page.