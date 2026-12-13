# 许可与配额管理

本页说明 OpenWiki 如何汇总开源许可与免责信息、如何计量 LLM 用量，以及免费额度耗尽后任务如何暂停并在额度重置后自动续跑。

## 1. 许可证识别与第三方声明

仓库根部的 `LICENSE` 为 MIT。运行时的许可数据由 `apps/server/src/licenses.ts` 聚合：`COMPONENTS_BASE` 维护 OpenWiki、repomix、opencode、Deno、Tauri、React、Vite 等组件，`components(lang)` 再按语言合并 `apps/server/src/i18n.ts` 中的 `COMPONENT_NOTES`（例如 opencode 标注为「外部 CLI，非打包分发，运行时检测安装」）。同文件的 `disclaimers()`、`privacyNotices()`、`noticesText()` 分别提供免责声明、免费模型隐私提示（如 `beam-free` 数据保留 30 天）与纯文本版本。

`THIRD_PARTY_NOTICES.md` 由 `scripts/gen-notices.ts` 生成（`deno task notices`）：它扫描 `node_modules/.deno/<pkg@ver>/node_modules/<name>/package.json` 的 `license` 字段（字符串或数组），再拼上手写的 `MANUAL` 条目（Deno runtime、Tauri、OpenCode CLI、`@std/*`、mermaid）。`loadThirdPartyNotices()` 会优先读取当前目录或 `Deno.cwd()` 下的该文件，存在时随包分发。

`GET /api/licenses`（`apps/server/src/api.ts`）按 `pickLang(req)` 返回上述四类数据及 `thirdParty`，`apps/web/src/views/LicensesView.tsx` 据此渲染组件表格、免责列表、隐私提示，以及可折叠滚动的第三方声明 Markdown。

## 2. LLM 额度计量

额度不在本地硬编码。`apps/server/src/scheduler.ts` 的 `executeStep` 订阅任务事件，`kind === "usage"` 时调用 `addTokenUsage`，把 `TokenUsage` 累加进 `job.progress_json` 的 `tokens` 字段（`input`/`output`/`total`/`calls`），并通过 `job:update` 事件推送给前端进度。真正的配额判定来自上游错误文案：`apps/server/src/llm/classify.ts` 的 `classifyError` 用正则把错误分为 `quota_exhausted`、`model_expired`、`transient`、`fatal` 四类，因为免费档限额未公布，只能实测。

## 3. 暂停与续跑调度

`handleStepError` 是状态机的核心：

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: tick() 取最早任务
    running --> done: 所有步骤完成
    running --> waiting_quota: quota_exhausted
    waiting_quota --> queued: 定时器到 00:00 UTC / 手动 retry
    running --> model_expired: model_expired 且未勾选始终推荐
    running --> error: transient 超过 3 次或 fatal
    model_expired --> queued: 换模型后 retry
    error --> queued: retry / cancel
    done --> [*]
```

命中额度错误时，`nextQuotaResetIso()` 计算下一个 00:00 UTC，任务写入 `status='waiting_quota'`、`resume_at`，步骤同步标记，`scheduleQuotaResume` 以 `delay + 5000` 毫秒挂定时器（并对 `setTimeout` 上限做保护）；本步返回 `pause`，`executeJob` 提前退出，释放 `runningJobId` 让队列继续。定时器触发时若任务仍处 `waiting_quota`，则改回 `queued`、清空 `resume_at` 并 `tick()`，从同一 checkpoint 续跑。

进程重启时 `recover()` 把 `running` 回退为 `queued`/`pending`，未到期的额度等待重新挂定时器，已到期的直接重新排队。瞬时错误最多重试 `TRANSIENT_MAX = 3` 次（按步骤类型记在 `progress.attempts`）；模型失效时若勾选了 `always_recommended` 则自动切到推荐模型继续，否则转 `model_expired` 等用户选择。`pollModels()` 定期巡检免费模型清单，任务状态机与 `apps/server/test/quota.pause-resume.e2e.ts` 的断言一致。

## 4. Setup 与 Licenses 界面

`apps/web/src/views/SetupView.tsx` 挂载时请求 `GET /api/setup/status`，`apps/server/src/setup.ts` 的 `detectTools` 检测 deno、git、opencode 的版本与路径，并附 `why` 说明；git 与 opencode 标记为必需，deno 因桌面版内嵌 sidecar 而非必需。勾选「使用镜像」后，按钮改为 `POST /api/setup/install` 的 `{ tool, useMirror }`，`installTool` 用 `sh -c` 执行官方或 `ghfast.top` 代理脚本，成功结果进入 `installedThisSession`，由 `installedSummary()` 回传给页面做「本次安装了什么」汇总。`GET /api/info` 同时给出 `quotaNote`：「免费额度每日 00:00 UTC 重置（以实测错误为准）」。

Licenses 页为只读展示：加载中显示 `licenses.loading`，成功后依次呈现组件表、免责声明、隐私提示脚注，以及仅在 `thirdParty` 非空时出现的 THIRD_PARTY_NOTICES 区块。