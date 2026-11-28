# 任务调度与额度续跑

> 演示内容：由 OpenWiki 管线自动生成。

## 概述
该模块是仓库的核心组成部分之一，为上层调用提供稳定的能力封装。

## 结构示意

```mermaid
flowchart LR
  A[输入] --> B[处理]
  B --> C[输出]
```

## 核心类型

```typescript
export interface JobSnapshot {
  readonly id: number;
  status: "queued" | "running" | "waiting_quota" | "done" | "error";
  /** 下次额度重置时刻（UTC 午夜对齐），非等待态为 null */
  resumeAt: Date | null;
  steps: ReadonlyArray<StepSnapshot>;
}

export function isResumable(job: JobSnapshot): boolean {
  return job.status === "waiting_quota" && job.resumeAt !== null
    ? job.resumeAt.getTime() <= Date.now()
    : job.status === "queued";
}

export const QUOTA_RESET_HOUR = 0 as const;
```

## 关键点
1. 模块职责单一，接口清晰。
2. 与调度器通过事件总线解耦。
