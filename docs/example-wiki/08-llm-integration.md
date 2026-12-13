# LLM 集成与任务编排

本页说明 OpenWiki 如何把「免费档模型 + 本机 opencode」变成一条可靠、可中断、可续跑的文档生成流水线。代码分四层：`apps/server/src/llm/opencode.ts`（与 opencode 通信、模型清单）、`apps/server/src/llm/classify.ts`（错误分类）、`apps/server/src/pipeline/llmtask.ts`（prompt 构造与输出校验）、`apps/server/src/scheduler.ts`（任务状态机与额度续跑）。对外由 `apps/server/src/api.ts` 暴露 `/api/models`、`/api/repos`、`/api/jobs/:id/retry` 等端点，`apps/web/src/views/ModelsView.tsx` 负责展示评分。

## 一、opencode 集成层：动态发现 + 双通道执行

免费档模型只能经 opencode 客户端使用，不能拿 key 直连推理端点，因此集成层首先要解决「服务在哪」的问题。`resolveServiceBase()` 先用缓存的 base 探活 `/api/info`，失败则解析 `opencode service status` 输出里的 `http://127.0.0.1:<port>`，再依次探活 4096/49374/3000 等常见端口；`ensureService()` 在全部失败时尝试 `opencode service start` 并等待 1.5 秒后重试。登录状态由 `checkLoggedIn()` 调 `opencode auth list` 判断，注释明确「只读登录状态、绝不读凭据内容」。

`runTask()` 有三条路径：

- `OPENWIKI_FAKE_LLM=1` → `fakeRun()`，返回结构化假数据并可按 `OPENWIKI_FAKE_QUOTA_FAIL` / `OPENWIKI_FAKE_MODEL_FAIL` 注入故障；
- 默认 `runViaCli()`：`opencode run --format json -m <model> --auto --file <临时 prompt>`，逐行解析 `type=text` 事件；
- CLI 不可用时回退 `runViaApi()`：建 session → 发 prompt → `waitSessionDone()`（优先 `/api/experimental/session/:id/wait`，否则轮询 `/api/session/active`）→ 取 message。

关键约定写在注释里：CLI 在额度耗尽时输出 `type=error` 事件而非正文，因此必须显式抛出；`runTask()` 在 `!result.ok` 时统一 `throw`，绝不把错误 JSON 当成 wiki 正文。`extractUsage()` 防御式读取多版本字段，得到 `TokenUsage`，仅用于进度展示，不写入任何额度系统。

## 二、模型清单与巡检

`listModels()` 优先请求 `https://opencode.ai/inference/v1/models`：`cost.text.*.price === 0` 或 ID 命中 `-free` 后缀判定免费；端点返回裸 id（如 `mimo-v2.6-flash-free`），而 CLI 只接受 `provider/model`，所以必须补 `opencode/` 前缀，否则报 `Invalid model reference`。网络不可用时降级为 `opencode models` 输出。

`recommend()` 的打分规则透明可解释：上下文长度按 `/200_000 * 40` 封顶 40 分；`v\d|super|pro|big` 命名 +15；`flash|lightning|fast` +10；`alpha|preview|beta` −10。`ModelsView.tsx` 的 `score()` 用同一规则重算并逐条展示理由，用户能看到推荐依据而不是黑盒结果。

巡检由 `scheduler.start()` 驱动：启动即 `pollModels()` 一次，随后按 `cfg().modelPollIntervalMs`（默认 6 小时，`OPENWIKI_MODEL_POLL_MS` 可覆盖）周期执行。`pollModels()` 写 `settings.recommended_model`、`free_models` 与 `model_cache` 表，并 `publish({ type: "model:update" })`；若推荐模型发生变化，事件里带 `推荐模型变化：旧 → 新`。更关键的是它顺带扫一遍 `queued / waiting_quota / model_expired` 的任务：模型已从免费清单下线时，勾选「始终用推荐」的任务自动改写 `model` 并重新排队，否则置为 `model_expired` 等用户选择。

## 三、任务编排：两段式生成 + 状态机

`llmtask.ts` 沿用 deepwiki-open 的「结构 → 分页」两段式。`generateStructure()` 要求 6~14 个页面，输出严格 JSON（`key/title/title_en/parent_key/summary/file_refs`），`parsePlansJson()` 会剥离 ```json 围栏并截取首个 `{` 到末个 `}`；解析为空则抛错。若仓库已有 wiki，prompt 追加「完善与升级」段落，加载现有页面并打 `[升级]/[新增]` 标记。`generatePage()` 要求中英双语并用 `<<<ZH>>> /