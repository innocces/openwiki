# 项目总览

> 演示内容：由 OpenWiki 管线自动生成。

## 概述
仓库的用途、范围与整体结构。

## 结构示意

```mermaid
flowchart LR
  R[仓库] --> P[repomix 打包]
  P --> G[生成管线]
  G --> W[可检索 Wiki]
```

## 核心实现（README.md）

```markdown
<div align="center">

<img src="apps/web/assets/icon.svg" width="72" alt="OpenWiki icon" />

# OpenWiki

**把任何仓库，变成可检索的知识库。**

[简体中文](README.md) · [English](README.en.md)

DeepWiki 风格 · Deno 桌面应用 · AI 能力来自 [OpenCode](https://opencode.ai) 免费模型

</div>

---

## 简体中文

// …
```

以上为 `README.md` 的关键片段，完整实现请参考源文件。

## 相关代码（apps/server/main.ts）

```typescript
// OpenWiki Server 入口：加载配置 → 初始化 DB → 启动调度器 → 起 HTTP 服务。
// 以 deno compile 打成 sidecar 二进制随桌面应用分发；也可 deno task start 独立运行。
import { loadConfig, type Config } from "./src/config.ts";
import { initDb } from "./src/db.ts";
import { handle } from "./src/api.ts";
import { start as schedulerStart, stop as schedulerStop } from "./src/scheduler.ts";

let config: Config;
try {
  config = await loadConfig();
  initDb(config);
} catch (e) {
  console.error("[boot] 初始化失败", e);
  Deno.exit(1);
}

schedulerStart();

// …
```

以上为 `apps/server/main.ts` 的关键片段，完整实现请参考源文件。

## 本页覆盖的文件

- `README.md`（98 行）
- `apps/server/main.ts`（32 行）

## 关键点
1. 仓库用途与范围由 README 定义。
2. 生成管线：摄入 → 结构 → 分页 → 索引。
