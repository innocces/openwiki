# Search and Q&A

## Design position

Search and Q&A are two read paths over one local index. Search (`apps/web/src/views/SearchView.tsx`) shows matching chunks directly; Q&A (`apps/web/src/views/AskView.tsx`) feeds those chunks to a model as context. Both sit on `searchRepo()` in `apps/server/src/search.ts` and work fully offline by default — without an embedding key the path is pure FTS5 full-text search with no LLM call. Once an embedding key is configured, it upgrades to a hybrid of full-text and semantic retrieval.

## Indexing: chunks and optional vectors

`indexRepo()` in `apps/server/src/pipeline/indexer.ts` calls `clearChunks(repoId)` first, then reads files one by one (at most 800 files, each truncated to 200,000 characters, unreadable/binary files skipped). `splitChunks()` splits on blank lines, packs paragraphs up to `CHUNK_SIZE = 1600`, and falls back to a sliding window with `CHUNK_OVERLAP = 200` for oversized paragraphs.

Every chunk goes through `insertChunk()`, which writes to both `chunk` and `chunk_fts` (see `apps/server/src/db.ts`). If `getSetting("embedding")` parses into `{ baseUrl, apiKey, model }`, `maybeEmbedRepo()` posts batches of 32 to an OpenAI-compatible `/embeddings` endpoint and stores the bytes of each `Float32Array` in `chunk_embedding`; a failing batch is logged and skipped rather than aborting indexing.

## Retrieval pipeline

`searchRepo(repoId, query, limit)` runs two branches and merges them:

```mermaid
flowchart TD
  Q[query] --> F["ftsSearch(): FTS5 MATCH + bm25"]
  Q --> E{"getEmbeddingConfig() available?"}
  E -- no --> R["return FTS hits"]
  E -- yes --> V["embedQuery()"]
  V -- "null / error" --> R
  V -- vector --> C["scan chunk_embedding, compute cosine"]
  F --> M["rrfMerge(k = 60)"]
  C --> M
  M --> T["sort by fused score, keep top 20"]
```

Full-text side: `ftsSearch()` replaces FTS5 syntax characters such as `["*()]` with spaces, keeps up to 8 terms, quotes each one and joins them with `OR` to avoid syntax errors and injection. Ranking uses `bm25(chunk_fts, 4.0, 1.0)`, and `search.ts` maps it to `score: -row.rank` so higher is better.

Semantic side: `embedQuery()` embeds the query (no cache), then all `chunk_embedding` rows for the repo are scored with `cosine()` and sorted descending, keeping `limit` entries. `rrfMerge()` fuses both lists by reciprocal rank (`1 / (k + i + 1)`) and sums scores per chunk, always returning at most 20 hits. Note that the FTS-only path respects the caller's `limit`, while the fused path is capped at 20.

## HTTP endpoints and frontend cooperation

- `GET /api/search?repoId=&q=`: either parameter missing yields 400; internally `searchRepo(repoId, q, 20)`, and `content` is trimmed to 800 characters before responding (`apps/server/src/api.ts`). `SearchView` uses `Highlight` to split the query on whitespace and highlight paths and body case-insensitively, and shows `score.toFixed(2)` as a badge.
- `POST /api/qa`: takes `{ repoId, question, model?, lang? }`, verifies the repo, then calls `searchRepo(repoId, question, 12)` and joins hits as `[path]\ncontent` with `\n---\n`. The model is `body.model || getSetting("recommended_model")`; if absent it returns 400. Finally `answerQuestion()` produces `{ answer, sources }`, where sources are the hit file paths.

```mermaid
sequenceDiagram
  participant U as AskView
  participant C as "api.ts (api)"
  participant H as "handle() in api.ts"
  participant S as search.ts
  participant L as pipeline/llmtask.ts
  U->>C: POST /api/qa {repoId, question, lang}
  C->>H: fetch, or ow_fetch on desktop
  H->>S: searchRepo(repoId, question, 12)
  S-->>H: SearchHit[]
  H->>L: answerQuestion(model, repo.name, question, ctx, lang)
  L-->>H: plain-text answer
  H-->>U: {answer, sources}
```

The prompt in `answerQuestion()` (`apps/server/src/pipeline/llmtask.ts`) instructs the model to answer only from the supplied excerpts, state clearly when context is insufficient, and cite file paths; context is capped at 40,000 characters and the reply language follows `lang`. Answers are not streamed over SSE — `/api/events` only carries job progress. `AskView` therefore shows `ask.thinking` while waiting, appends the reply, persists the latest 30 messages under `openwiki-ask-${repoId}` in `localStorage`, renders answers with `Markdown`, and lists up to 6 sources as badges.

The web network layer `apps/web/src/api.ts` centralizes transport: in the browser/dev build `BASE = ""` and requests go through the Vite proxy; on desktop it uses `invoke("ow_fetch")` to bypass WKWebView's restrictions on local HTTP and polls `/api/info` until the sidecar port is ready. The same retrieval stack is reused by MCP: `openwiki_search` (8 hits) and `openwiki_ask` (12 hits) in `apps/server/src/mcp.ts` call `searchRepo()` and `answerQuestion()`, keeping behavior consistent across web, desktop and external agents.

## Verification

`apps/server/test/search.e2e.ts` covers the end-to-end path: it waits for the job to reach `done`, requests `/api/search?q=hello` and asserts a hit in `greet.ts`, then queries `nonexistentterm` and asserts an empty array rather than an error — "no results" is a normal state that the UI renders as the `search.noResults` empty view.