# 任务调度与额度续跑

> 演示内容：由 OpenWiki 管线自动生成。

## 概述
队列状态机、quota 等待与模型切换。

## 结构示意

```mermaid
flowchart LR
  N[new job] --> Q[(队列)]
  Q --> RU[running]
  RU --> WQ[waiting_quota]
  WQ --> RU
```

## 核心实现（apps/server/src/scheduler.ts）

```typescript
// 调度器：持久化任务队列 + 额度暂停/续跑 + 模型失效处理（设计文档 §3.3、§3.2）。
// 状态机：queued → running → done | (waiting_quota ↔ queued) | model_expired/needs_attention → user resolves
import { db, cfg, touch } from "./db.ts";
import { publish } from "./events.ts";
import { classifyError, nextQuotaResetIso } from "./llm/classify.ts";
import { fetchFreeModels, recommend, type ModelInfo } from "./llm/opencode.ts";
import { ingestLocal, ingestRemote, readFilesCapped } from "./pipeline/ingest.ts";
import { generateStructure, generatePage, type PagePlan } from "./pipeline/llmtask.ts";
import { indexRepo } from "./pipeline/indexer.ts";
import { getSetting, setSetting } from "./db.ts";

const TRANSIENT_MAX = 3;

let runningJobId: number | null = null;
let quotaTimers = new Map<number, ReturnType<typeof setTimeout>>();
let pollTimer: ReturnType<typeof setInterval> | null = null;

export function start() {
// …
```

以上为 `apps/server/src/scheduler.ts` 的关键片段，完整实现请参考源文件。

## 相关代码（apps/server/src/llm/classify.ts）

```typescript
// 错误分类：决定任务命运（重试 / 等额度重置 / 等用户换模型 / 失败）。
// 免费档限额数未公布，只能靠错误文案实测分类（设计文档 §3.3）。
export type ErrClass = "quota_exhausted" | "model_expired" | "transient" | "fatal";

const QUOTA_PATTERNS = [
  /usage limit/i,
  /free (tier )?limit/i,
  /limit (has been )?(reached|exceeded)/i,
  /quota/i,
  /rate limit/i,
  /\b429\b/,
  /cool[- ]?down/i,
  /too many requests/i,
];

const MODEL_EXPIRED_PATTERNS = [
  /model .* not (found|available|exist)/i,
  /invalid model/i,
// …
```

以上为 `apps/server/src/llm/classify.ts` 的关键片段，完整实现请参考源文件。

## 本页覆盖的文件

- `apps/server/src/scheduler.ts`（152 行）
- `apps/server/src/llm/classify.ts`（47 行）

## 关键点
1. 任务队列按状态机流转：queued → running → done。
2. 额度耗尽转 waiting_quota，UTC 午夜重置后续跑。
