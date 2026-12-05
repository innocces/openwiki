# 架构概览

> 演示内容：由 OpenWiki 管线自动生成。

## 概述
模块划分与数据流。

## 结构示意

```mermaid
flowchart LR
  UI[前端] -->|HTTP| S[Server]
  S -->|SSE| UI
  S --> OC[opencode daemon]
  S --> DB[(SQLite)]
```

## 核心实现（apps/web/src/App.tsx）

```tsx
// App 壳：侧边导航（lucide 图标）+ 视图路由 + SSE 全局事件 + sonner toast。
import { useEffect, useState, useCallback } from "react";
import {
  CircleAlert, CircleCheck, CircleDashed, CircleMinus,
  Cpu, Download, FolderPlus, Globe, Library, RefreshCw, Scale, Search, Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { LANGS, setLang, currentLang, type Lang } from "./i18n/index.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select.tsx";
import { api, openEvents, type Repo } from "./api.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog.tsx";
import { Button } from "./components/ui/button.tsx";
import { Progress, Separator } from "./components/ui/misc.tsx";
import { WikiView } from "./views/WikiView.tsx";
import { SearchView } from "./views/SearchView.tsx";
import { ModelsView } from "./views/ModelsView.tsx";
// …
```

以上为 `apps/web/src/App.tsx` 的关键片段，完整实现请参考源文件。

## 相关代码（apps/server/src/api.ts）

```typescript
// HTTP API + SSE。所有 UI 交互都走这里；SSE 推送任务进度（简报第 10 条）。
import { db, touch } from "./db.ts";
import { subscribe, publish } from "./events.ts";
import { searchRepo } from "./search.ts";
import { answerQuestion } from "./pipeline/llmtask.ts";
import { serviceStatus } from "./llm/opencode.ts";
import { refreshModelsNow } from "./scheduler.ts";
import { detectTools, installTool, installedSummary } from "./setup.ts";
import { components, disclaimers, privacyNotices, noticesText, loadThirdPartyNotices } from "./licenses.ts";
import { handleMcpPost } from "./mcp.ts";
import { tick, start as schedulerStart } from "./scheduler.ts";
import { getSetting, setSetting } from "./db.ts";
import { pickLang } from "./i18n.ts";

export async function handle(req: Request): Promise<Response> {
  // CORS：桌面 webview（tauri://localhost）跨源访问 sidecar 必需
  if (req.method === "OPTIONS") {
    return new Response(null, {
// …
```

以上为 `apps/server/src/api.ts` 的关键片段，完整实现请参考源文件。

## 本页覆盖的文件

- `apps/web/src/App.tsx`（139 行）
- `apps/server/src/api.ts`（139 行）

## 关键点
1. 前端通过 SSE 接收任务与步骤事件。
2. 服务端以 sidecar 形式提供 API 与 MCP 端点。
