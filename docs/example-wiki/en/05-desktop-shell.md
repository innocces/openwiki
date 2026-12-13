# Desktop Shell and Download Site

OpenWiki ships through two delivery paths: a **Tauri v2 desktop app** for end users, and a **download site** for visitors. The desktop app packages the Deno server as a sidecar; the download site resolves the latest GitHub Release assets and presents per-platform download links. Both share the same version number and release artifacts.

## Desktop shell: a Tauri app hosting the sidecar

The shell lives in `src-tauri/`. `Cargo.toml` declares `tauri`, `tauri-plugin-shell`, `tauri-plugin-process`, `tauri-plugin-dialog`, `tauri-plugin-updater`, and `reqwest`, with the `tray-icon` and `devtools` features enabled.

In `src-tauri/src/main.rs`, startup registers the plugins, then in `setup` calls `app.shell().sidecar("openwiki-server")` with `OPENWIKI_PORT=41888`. It reads the listening address from the sidecar's stdout and injects `window.__OPENWIKI_API__ = 'http://127.0.0.1:<port>'` into the main window. The frontend can therefore use a fixed global instead of negotiating a dynamic port.

```mermaid
flowchart LR
  A["OpenWiki desktop process<br/>src-tauri/src/main.rs"] -->|"spawn sidecar<br/>OPENWIKI_PORT=41888"| B["openwiki-server<br/>deno compile output"]
  B -->|"stdout: listening on ..."| A
  A -->|"eval inject window.__OPENWIKI_API__"| C["WebView<br/>apps/web/dist"]
  C -->|"HTTP API"| B
  C -->|"invoke ow_fetch"| D["Rust reqwest<br/>bypasses WKWebView limits"]
```

`main.rs` also exposes a `#[tauri::command] ow_fetch`, which forwards method, URL, headers, and body to `reqwest`. Requests therefore run on the Rust network stack, avoiding WKWebView restrictions on local HTTP access. `parse_port` extracts the port from a line such as `[openwiki-server] listening on http://127.0.0.1:<port>`.

Build settings are in `src-tauri/tauri.conf.json`. Development runs `deno task --cwd apps/web dev` against `http://127.0.0.1:5173`; production runs `deno task --cwd apps/web build` and embeds `../apps/web/dist` as `frontendDist`. The window defaults to 1280×840 with a 960×600 minimum, and CSP is `null`. Bundling targets `all`, enables `createUpdaterArtifacts`, and includes the sidecar via `externalBin: ["openwiki-server"]`. `build.rs` adds `rerun-if-changed=../apps/web/dist` so incremental builds do not embed a stale UI.

Auto-update is configured under `plugins.updater`: a public key verifies signatures and `endpoints` points at the GitHub Release `latest.json`. For permissions, `src-tauri/capabilities/default.json` applies only to the `main` window and grants `core:default`, `updater:default`, `process:allow-restart`, and `dialog:allow-open`.

## Sidecar packaging and release pipeline

`scripts/build-sidecar.sh` compiles `apps/server/main.ts` into the sidecar. It derives the host triple from `rustc -Vv` or accepts `TARGET_TRIPLE`; native builds use `deno compile -A`, while cross builds add `--target`. The output is `src-tauri/openwiki-server-<target-triple>`, matching Tauri's `externalBin` convention. If `src-tauri/target/debug` exists, the script also copies a triple-less `openwiki-server` there for `cargo dev`.

`.github/workflows/release.yml` triggers on `v*` tags. Its matrix covers macOS Apple Silicon, macOS Intel (cross-compiled on an ARM runner), Ubuntu, and Windows. Each job installs dependencies, builds the web UI, regenerates third-party notices, compiles the matching sidecar, and lets `tauri-action` create the GitHub Release and upload updater artifacts. Afterwards, a separate `download-page` job publishes `apps/download-page` to GitHub Pages with `peaceiris/actions-gh-pages`.

## React download site: apps/download

`apps/download` uses TanStack Start in SPA mode, Tailwind v4, and shadcn-style components. `vite.config.ts` writes the build to `dist`. The root `deno.json` task `download:build` builds the app, copies `apps/download/dist/client/.` into `cloudflare/public/`, then runs `scripts/finalize-download.ts`. That script parses entry JS and CSS paths from `_shell.html`, injects the module script and stylesheet links, and writes the final `cloudflare/public/index.html`.

Page logic is in `apps/download/src/routes/index.tsx`. It keeps Chinese/English dictionaries and a language preference in `dw-lang`, and uses six regexes in `PLATFORMS` to match release assets for macOS arm64/x64, Windows, and Linux deb/rpm/AppImage. Users can switch between GitHub and the `https://ghfast.top/` mirror; the choice is stored in `ow-download-source`. Release data is fetched from same-origin `/api/latest-release`, falling back to `api.github.com`. The page also auto-advances screenshots every 3.2 seconds, and `ExampleWiki` reads the table of contents from `docs/example-wiki/README.md` on jsDelivr, renders pages with `marked`, and falls back to Chinese when an English page is missing.

## Static page and Cloudflare Worker

`apps/download-page/index.html` is a single-file static page with inline CSS, an `I18N` dictionary, platform detection, release fetching, and a demo video. It needs no build step and is suitable for GitHub Pages as a lightweight fallback entry point.

Production serving is handled by `cloudflare/worker.js` and `cloudflare/wrangler.jsonc`. For `/api/latest-release`, the Worker avoids the GitHub API's 60-requests/hour/IP limit: it follows the `releases/latest` 302 redirect to obtain the tag, fetches the `expanded_assets` page, extracts asset links, and caches the response at the edge for ten minutes. `/demo/demo-app.mov` is streamed from the R2 binding `DEMO`, bypassing the 25MB Workers Assets limit. Other paths go to `ASSETS` with `not_found_handling` set to SPA fallback. The download site can therefore absorb anonymous traffic while staying in sync with desktop release artifacts.