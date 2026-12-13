# Testing Strategy

openwiki puts its testing weight on **end-to-end (e2e)** tests. Rather than mocking modules heavily, each test spawns a real server subprocess and drives the full business path over HTTP, so a single test exercises routing, the job queue, persistence, and the generation pipeline at once.

## Test layout

All specs live in `apps/server/test/` and share the `*.e2e.ts` suffix. They run through the task in `apps/server/deno.json`:

```json
"test": "deno test -A --no-check test/*.e2e.ts"
```

`--no-check` keeps type checking out of the test task; CI runs `deno check` separately, so the two concerns stay decoupled.

| File | Coverage |
| --- | --- |
| `pipeline.wiki.e2e.ts` | structure → pages → index, step ordering, token accounting |
| `ingest.local.e2e.ts` | local ingest, repomix packing, secret scanning |
| `enhance.existing-wiki.e2e.ts` | upgrade pipeline that detects an existing wiki |
| `search.e2e.ts` | FTS5 search (no LLM) |
| `mcp.e2e.ts` / `mcp.files.e2e.ts` | MCP JSON-RPC protocol and file-tool sandbox |
| `quota.pause-resume.e2e.ts` | quota exhaustion → `waiting_quota` → resume |
| `model.switch.e2e.ts` | automatic switch to the recommended model on failure |
| `repos.manage.e2e.ts` | locking and delete protection |
| `export.e2e.ts`, `setup.licenses.e2e.ts` | whole-wiki export, environment probes |
| `storage.e2e.ts` | storage abstraction via `loadConfig` and `createAdapter` |

## Shared e2e harness

`apps/server/test/helpers.ts` exposes `startServer()`, which creates a temporary data directory per test (`Deno.makeTempDir`), injects `OPENWIKI_DATA_DIR` and `OPENWIKI_FAKE_LLM=1`, and stretches `OPENWIKI_MODEL_POLL_MS` to a full day so the model watchdog never interferes with assertions. The port is chosen by the server itself; the harness scrapes `baseUrl` from stdout with `/listening on (http:\/\/127\.0\.0\.1:\d+)/`, so tests never race for a fixed port.

Failure injection is environment driven: `OPENWIKI_FAKE_QUOTA_FAIL`, `OPENWIKI_FAKE_MODEL_FAIL`, and `OPENWIKI_TEST_RECOMMENDED_MODEL` drive the quota and model-switch scenarios. `getJob()` parses `progress_json` from `/api/jobs/:id` into a typed snapshot, and `waitFor()` polls at a fixed interval until the predicate holds or a timeout (60s by default) expires. `dispose()` sends `SIGTERM` and removes the temp directory.

```mermaid
flowchart LR
  A["Deno.test case"] --> B["startServer()<br/>temp dataDir + fake LLM"]
  B --> C["createLocalRepo()<br/>points at sample-repo fixture"]
  C --> D["getJobId()<br/>reads /api/repos/:id"]
  D --> E["waitFor() polls /api/jobs/:id"]
  E --> F{"status === done ?"}
  F -- yes --> G["assert pages / steps / tokens"]
  F -- timeout --> H["throw"]
  G --> I["server.dispose()"]
  H --> I
```

## The sample-repo fixture

`apps/server/test/fixtures/sample-repo/` is a deliberately tiny repository where every file backs one assertion:

- `src/greet.ts` defines `hello()`, which is why the `q=hello` search and MCP cases can hit `greet.ts`;
- `src/config.ts` holds a credential-shaped dummy key (commented `fixture dummy key`) to verify secret scanning detects and redacts it;
- `docs/wiki/overview.md` and `data.md` give the repo an existing-wiki shape for the enhance pipeline to recognize;
- `README.md` guarantees the ingest manifest is non-empty.

Specs locate the fixture with `new URL("./fixtures/sample-repo", import.meta.url).pathname`, so they do not depend on the current working directory.

## CI and quality gates

`.github/workflows/ci.yml` defines three jobs: `server` runs `deno check apps/server/main.ts` then `deno task server:test`; `web` runs `deno install` → `deno task notices` (third-party notice freshness check) → `deno task web:build`; `desktop` builds the sidecar and runs `cargo check` across a macOS / Ubuntu / Windows matrix, with `fail-fast: false` so one platform's failure does not hide the others.

Dependency freshness is handled by `scripts/check-deps.ts`: it shells out to `deno outdated --recursive`, strips ANSI colors, filters table rows, and exits with code 1 when outdated packages exist, which makes it usable from CI or a scheduled job; passing `--update` maps to `deps:update`. It is a standalone task and is not part of the workflow above — it needs to be triggered on a schedule. A failed command exits with code 2 instead, so "command broke" is never mistaken for "dependencies are stale".