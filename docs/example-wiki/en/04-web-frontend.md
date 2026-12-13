# Web Frontend

`apps/web` is the browser UI layer of OpenWiki, and the same bundle is loaded directly by the Tauri desktop shell. It owns no business logic such as indexing or generation; it renders whatever `/api/*` returns as a readable wiki.

## Entry point and shell

`apps/web/src/main.tsx` does four things: call `applyTheme()` so the persisted theme lands on `documentElement`, import `./i18n/index.ts` to initialize i18next, mount `<App />` via `createRoot`, and wrap everything in `TooltipProvider` plus sonner's `<Toaster />`.

`apps/web/src/App.tsx` is the single-page shell: a repository list and tool navigation on the left, conditional rendering on the right driven by a `View` union:

```ts
export type View =
  | { kind: "wiki"; repoId: number }
  | { kind: "search" } | { kind: "ask" }
  | { kind: "models" } | { kind: "repos" }
  | { kind: "setup" } | { kind: "licenses" };
```

On mount, App calls `refreshRepos()` against `/api/repos` and subscribes to `repo:update` / `job:update` from `openEvents()` to refresh the list; job states such as `done`, `waiting_quota` and `model_expired` surface as toasts. Deletion, theme selection and update checks each have their own Dialog inside App, and `closeDeletedRepo` clears the current view after a delete instead of jumping to another repository.

## API client

`apps/web/src/api.ts` centralizes requests. The crux is `resolveBase()`: on desktop it waits for `window.__OPENWIKI_API__` or polls `/api/info` on the fixed port `41888` until the sidecar is ready; in browser/dev mode it returns an empty prefix so `vite.config.ts` proxies `/api` and `/mcp` to `OPENWIKI_PORT` (default 58080). Desktop requests go through `desktopFetch`, which invokes the Rust-side `ow_fetch` command, bypassing WKWebView restrictions on local http.

```mermaid
flowchart TD
  A[api path] --> B{resolveBase}
  B -->|__OPENWIKI_API__ injected| C[sidecar base]
  B -->|desktop, not injected| D[poll 127.0.0.1:41888/api/info]
  B -->|browser / dev| E[empty prefix → Vite proxy]
  C --> F[desktopFetch → invoke ow_fetch]
  D --> F
  E --> G[fetch same-origin /api]
```

`api<T>()` reads the language from `openwiki-lang` in `localStorage` and sets `Accept-Language`, so server-owned copy comes back localized. `openEvents()` uses a native `EventSource` on `/api/events` in the browser; on desktop it degrades to polling `/api/jobs` and `/api/repos` every 1800 ms and diffing the response text, emitting events of the same shape.

## Markdown, code and diagrams

`apps/web/src/components/Markdown.tsx` parses text with `marked` into HTML, then enhances the DOM: `pre > code` nodes are replaced with React `CodeBlock`s, and `language-mermaid` blocks first pass through `sanitizeMermaid()`, which quotes node labels containing special characters, before mermaid renders them to SVG. It also adds heading anchors for the in-page outline, wraps `findText` matches in `<mark>`, turns file paths into clickable previews backed by `/api/repos/:id/file`, and supports full-screen image/diagram viewing with SVG and PNG download.

`apps/web/src/components/CodeBlock.tsx` lazily `import("shiki")`, preloading only `typescript/javascript/tsx/json` and calling `loadLanguage` for other languages on first use, falling back to plain text when a language is unknown. Highlighting uses `github-dark-default` / `github-light-default` and re-runs on `subscribeTheme`; the header offers a language label, a line-number toggle and a copy button.

## Theming and i18n

`apps/web/src/theme.ts` defines three modes (`dark | light | system`) plus `ACCENTS` (violet, green, blue, orange, rose, all oklch values). `applyTheme()` toggles the `light` class and writes the primary color into `--primary`, `--ring`, `--chart-1`, `--sidebar-primary` and friends — the `.wiki-prose` and `.code-block` styles consume the same variables, so body text and code follow the theme. Changes are broadcast through a `listeners` set.

`apps/web/src/i18n/index.ts` embeds complete `zh-CN` and `en` dictionaries, stores the choice under `openwiki-lang`, guesses from `navigator.language` on first run, and falls back to `zh-CN`. Components read strings via `useTranslation()`.

## Main views

- `views/WikiView.tsx` is the heaviest one: page tree, `Markdown` body, generation step timeline, quota countdown and token stats; the "Graph" tab derives a mermaid `flowchart TD` from page parent/child relations; when a model expires it fetches `/api/models` and retries via `POST /api/jobs/:id/retry`.
- `views/SearchView.tsx` queries `/api/search?repoId=&q=`, highlights matched terms in paths and snippets with the `Highlight` component, and shows each hit's `score`.
- `views/AskView.tsx` posts to `/api/qa`, renders assistant replies through `Markdown` and lists `sources`; the last 30 messages per repository are stored under `openwiki-ask-<repoId>`.
- `views/ModelsView.tsx`, `ReposView.tsx`, `SetupView.tsx` and `LicensesView.tsx` cover model inventory, repository management (lock/delete), environment checks and legal notices; `views/AddRepoDialog.tsx` adds a local directory or remote URL.

Shared primitives live in `apps/web/src/components/ui/` (badge, button, card, dialog, input, misc, select), with visual tokens defined in `apps/web/src/index.css` and Tailwind.