# MCP Interface

OpenWiki ships a **self-built MCP server** that exposes generated knowledge bases — and the underlying repository source — to any MCP client such as Claude Code, opencode or Cursor. It uses no stdio transport: it serves JSON-RPC 2.0 over stateless Streamable HTTP at the fixed endpoint `/mcp` (`apps/server/src/api.ts`). The whole implementation lives in one file, `apps/server/src/mcp.ts`.

## Protocol and request lifecycle

`handleMcpPost` dispatches every method and recognises exactly four:

- `initialize` — returns `protocolVersion: "2025-06-18"`, `capabilities.tools`, and `serverInfo.name = "openwiki-mcp"` (version aligned with `0.1.14` in `apps/server/deno.json`).
- `notifications/initialized` — answers with an empty `202`, no JSON-RPC result.
- `tools/list` — returns `name` / `description` / `inputSchema` for nine tools.
- `tools/call` — routes on `params.name` into the `switch` in `callTool` and wraps the returned text as `content: [{ type: "text", text }]`.

Anything else returns `-32601 method not found`. One deliberate trade-off: **tool failures never become a JSON-RPC `error`**; they are caught and returned as content with `isError: true`, so the calling model can read the message (for example “repository not found” or “path escapes the repository directory”). Every response carries `mcp-session-id: stateless` (`jsonRpc()`), matching stateless mode: the server keeps no session.

```mermaid
sequenceDiagram
    participant C as MCP client
    participant A as api.handle (/mcp)
    participant M as mcp.handleMcpPost
    participant T as callTool
    participant S as db / searchRepo / answerQuestion
    C->>A: POST JSON-RPC 2.0
    A->>M: handleMcpPost(body) + withCors
    alt initialize / tools/list
        M-->>C: result (version, tool list)
    else notifications/initialized
        M-->>C: 202 empty response
    else tools/call
        M->>T: callTool(name, args)
        T->>S: query repo / wiki_page / job, or search and answer
        S-->>T: text fragments
        T-->>M: text
        M-->>C: content[0].text (isError marks success)
    else unknown method
        M-->>C: error -32601
    end
```

## Two families of tools

**Knowledge-base tools** cover the wiki itself: `openwiki_list_wikis` (only repos with `status='ready'`), `openwiki_search`, `openwiki_read_page`, `openwiki_ask`, `openwiki_job_status`. Both `openwiki_search` and `openwiki_ask` call `searchRepo` (`apps/server/src/search.ts`), which is FTS5-first and, once an embedding model is configured, adds semantic retrieval merged by RRF; `search` takes 8 hits, `ask` takes 12 as context and passes them with `setting.recommended_model` to `answerQuestion` — with no model configured it returns a message instead of throwing. `openwiki_job_status` reports the five most recent jobs.

**File tools** let clients read source directly, with no extra filesystem MCP server: `openwiki_list_files`, `openwiki_read_file`, `openwiki_search_files`, `openwiki_file_info`. `read_file` accepts `head` / `tail` line slices and truncates anything above 200 KB when neither is given; `search_files` walks with a case-insensitive regex, capped at depth 8 and 200 results, skipping dotfiles, `node_modules` and `target`.

Every tool's first argument, `repo`, goes through `resolveRepo`: numeric id first, then newest row by name, otherwise an error. So both `3` and `openwiki-server` work.

## Restricted file access

Path safety is centralised in `safePath`, in three layers:

1. The repo must have a `local_path`; remote-URL repos fail immediately with “no local path to read”.
2. `resolve(root, rel)` is followed by a string-prefix check (separator chosen via `Deno.build.os`), rejecting escapes such as `../../etc/passwd`.
3. Both root and target are resolved with `Deno.realPath` and re-checked, so a symlink cannot point outside the repository.

## Transport and end-to-end coverage

POST responses from `/mcp` always pass through `withCors` (`apps/server/src/api.ts`), because the desktop webview reaches the sidecar cross-origin from `tauri://localhost`; `GET /mcp` returns a hint that this endpoint speaks streamable HTTP.

Coverage sits in two e2e files. `apps/server/test/mcp.e2e.ts` checks the `initialize` protocol version and `serverInfo`, that the five knowledge tools are registered, that `openwiki_search` hits `greet.ts` in the fixture, and that `openwiki_read_page` returns Markdown containing `# 项目总览`. `apps/server/test/mcp.files.e2e.ts` checks the four file tools are registered, that listing, file search and metadata reads succeed, and that `../../etc/passwd` is rejected. Both use `startServer()` from `apps/server/test/helpers.ts`, which spawns an isolated subprocess — random port, temporary `OPENWIKI_DATA_DIR`, `OPENWIKI_FAKE_LLM=1` — then `createLocalRepo` and `waitFor` until the job finishes, all over real HTTP, run via `deno task server:test`. Client setup is documented in `docs/mcp.md` and `docs/mcp.en.md`.