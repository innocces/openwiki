# License and Quota Management

This page covers how OpenWiki aggregates open-source licenses and disclaimers, how it meters LLM usage, and how a job pauses when the free quota runs out and resumes automatically after the reset.

## 1. License identification and third-party notices

The repository root `LICENSE` is MIT. Runtime license data is aggregated by `apps/server/src/licenses.ts`: `COMPONENTS_BASE` lists OpenWiki, repomix, opencode, Deno, Tauri, React and Vite, and `components(lang)` merges per-language notes from `COMPONENT_NOTES` in `apps/server/src/i18n.ts` (for example opencode is described as an external CLI that is detected and installed at runtime rather than bundled). The same file exposes `disclaimers()`, `privacyNotices()` (such as `beam-free` retaining data for 30 days) and `noticesText()` for a plain-text rendering.

`THIRD_PARTY_NOTICES.md` is produced by `scripts/gen-notices.ts` (`deno task notices`). It walks `node_modules/.deno/<pkg@ver>/node_modules/<name>/package.json`, reads the `license` field (string or array), and prepends the hand-written `MANUAL` rows for the Deno runtime, Tauri, OpenCode CLI, `@std/*` and mermaid. `loadThirdPartyNotices()` first looks for that file in the current directory and then under `Deno.cwd()`, so the generated file ships with the package when present.

`GET /api/licenses` in `apps/server/src/api.ts` resolves the language with `pickLang(req)` and returns the four data sets plus `thirdParty`. `apps/web/src/views/LicensesView.tsx` renders the component table, the disclaimer list, privacy notices, and a scrollable third-party notices section.

## 2. Metering LLM usage

Quota is never hard-coded locally. In `apps/server/src/scheduler.ts`, `executeStep` subscribes to task events; when `kind === "usage"` it calls `addTokenUsage`, accumulating `TokenUsage` into the `tokens` field of `job.progress_json` (`input`, `output`, `total`, `calls`) and pushing a `job:update` event for the progress UI. The actual quota verdict comes from upstream error text: `classifyError` in `apps/server/src/llm/classify.ts` regex-matches errors into `quota_exhausted`, `model_expired`, `transient` and `fatal`, since free-tier limits are undocumented and can only be observed empirically.

## 3. Pause and resume scheduling

`handleStepError` is the heart of the state machine:

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: tick() picks oldest job
    running --> done: all steps complete
    running --> waiting_quota: quota_exhausted
    waiting_quota --> queued: timer hits 00:00 UTC / manual retry
    running --> model_expired: model_expired without always-recommended
    running --> error: transient above 3 tries or fatal
    model_expired --> queued: retry with another model
    error --> queued: retry / cancel
    done --> [*]
```

On a quota error, `nextQuotaResetIso()` computes the next 00:00 UTC; the job gets `status='waiting_quota'` and `resume_at`, the step is marked the same way, and `scheduleQuotaResume` arms a timer at `delay + 5000` ms (guarded against the `setTimeout` ceiling). The step returns `pause`, so `executeJob` exits early and releases `runningJobId` for the rest of the queue. When the timer fires and the job is still `waiting_quota`, it flips back to `queued`, clears `resume_at` and calls `tick()`, resuming from the same checkpoint.

On startup, `recover()` rolls `running` back to `queued`/`pending`, re-arms timers for unexpired quota waits, and requeues waits that already expired. Transient failures retry at most `TRANSIENT_MAX = 3` times per step kind (tracked in `progress.attempts`). If a model disappears and `always_recommended` is set, the job switches to the recommended model and continues; otherwise it becomes `model_expired` until the user picks one. `pollModels()` periodically rescans the free model list; `apps/server/test/quota.pause-resume.e2e.ts` asserts this flow end to end.

## 4. Setup and Licenses interfaces

`apps/web/src/views/SetupView.tsx` calls `GET /api/setup/status` on mount. `detectTools` in `apps/server/src/setup.ts` probes deno, git and opencode for version and path and attaches a `why` explanation; git and opencode are required, while deno is optional because the desktop build embeds a sidecar. With the mirror checkbox enabled, the button sends `{ tool, useMirror }` to `POST /api/setup/install`; `installTool` runs the official or `ghfast.top`-proxied script via `sh -c`, records successes in `installedThisSession`, and `installedSummary()` feeds the "what was installed" panel. `GET /api/info` also exposes a `quotaNote`: the free quota resets daily at 00:00 UTC, with observed errors taken as the source of truth.

The Licenses page is read-only: it shows `licenses.loading` while fetching, then the component table, disclaimers, the privacy footnote, and the THIRD_PARTY_NOTICES block only when `thirdParty` is non-null.