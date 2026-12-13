# 测试策略

openwiki 的测试重心放在 **端到端（e2e）**：不做大量模块级 mock，而是真拉起一个 server 子进程，用 HTTP 从外部驱动完整业务链路。这样一次测试就同时覆盖路由、任务队列、持久化与生成管线。

## 测试布局

全部用例位于 `apps/server/test/`，统一以 `*.e2e.ts` 命名，由 `apps/server/deno.json` 中的任务执行：

```json
"test": "deno test -A --no-check test/*.e2e.ts"
```

`--no-check` 表示类型检查不放在测试任务里，而是由 CI 单独跑 `deno check`，两件事解耦。

| 文件 | 覆盖面 |
| --- | --- |
| `pipeline.wiki.e2e.ts` | structure → 分页 → index 全链路、步骤顺序、token 统计 |
| `ingest.local.e2e.ts` | 本地仓库摄入、repomix 打包、密钥扫描 |
| `enhance.existing-wiki.e2e.ts` | 识别已有 wiki 的升级管线 |
| `search.e2e.ts` | FTS5 检索（无 LLM） |
| `mcp.e2e.ts` / `mcp.files.e2e.ts` | MCP JSON-RPC 协议与文件工具沙箱 |
| `quota.pause-resume.e2e.ts` | 额度耗尽 → `waiting_quota` → 续跑 |
| `model.switch.e2e.ts` | 模型失效后自动切换推荐模型 |
| `repos.manage.e2e.ts` | 锁定 / 删除保护 |
| `export.e2e.ts`、`setup.licenses.e2e.ts` | 整库导出、环境检测 |
| `storage.e2e.ts` | 存储抽象层，直接调 `loadConfig` 与 `createAdapter` |

## e2e 公共设施

`apps/server/test/helpers.ts` 提供 `startServer()`：它为每个用例创建临时数据目录（`Deno.makeTempDir`），注入 `OPENWIKI_DATA_DIR` 与 `OPENWIKI_FAKE_LLM=1`，并把模型巡检间隔（`OPENWIKI_MODEL_POLL_MS`）调成一天，避免后台任务干扰断言。端口由 server 自行分配，测试从 stdout 里用正则 `/listening on (http:\/\/127\.0\.0\.1:\d+)/` 抓取 `baseUrl`，因此用例之间不会抢端口。

失败注入通过环境变量完成：`OPENWIKI_FAKE_QUOTA_FAIL`、`OPENWIKI_FAKE_MODEL_FAIL`、`OPENWIKI_TEST_RECOMMENDED_MODEL` 分别驱动额度与模型切换场景。`getJob()` 把 `/api/jobs/:id` 的 `progress_json` 解析成结构化快照，`waitFor()` 则以固定间隔轮询直到条件成立或超时（默认 60s）。`dispose()` 负责 `SIGTERM` 进程并删除临时目录。

```mermaid
flowchart LR
  A["Deno.test 用例"] --> B["startServer()<br/>临时 dataDir + fake LLM"]
  B --> C["createLocalRepo()<br/>指向 sample-repo 夹具"]
  C --> D["getJobId()<br/>从 /api/repos/:id 取 job"]
  D --> E["waitFor() 轮询 /api/jobs/:id"]
  E --> F{"status === done ?"}
  F -- 是 --> G["断言页面/步骤/token"]
  F -- 超时 --> H["抛错"]
  G --> I["server.dispose()"]
  H --> I
```

## sample-repo 夹具

`apps/server/test/fixtures/sample-repo/` 是一个刻意做小的仓库，每个文件都服务于一个断言点：

- `src/greet.ts` 定义 `hello()`，是检索与 MCP 用例中 `q=hello` 能命中 `greet.ts` 的依据；
- `src/config.ts` 放了一个形似真实凭证的假 key（注释标注 `fixture dummy key`），用来验证密钥扫描会命中并脱敏；
- `docs/wiki/overview.md` 与 `data.md` 提供「仓库已有 wiki」的形态，供 enhance 管线识别；
- `README.md` 作为普通文档存在，保证摄入的文件清单非空。

用例都通过 `new URL("./fixtures/sample-repo", import.meta.url).pathname` 定位夹具，不依赖当前工作目录。

## CI 与质量门禁

`.github/workflows/ci.yml` 分三个 job：`server` 先 `deno check apps/server/main.ts`，再 `deno task server:test`；`web` 走 `deno install` → `deno task notices`（第三方声明新鲜度检查）→ `deno task web:build`；`desktop` 在 macOS / Ubuntu / Windows 三平台矩阵上编译 sidecar 并 `cargo check`，`fail-fast: false` 让单平台失败不掩盖其他平台。

依赖新鲜度由 `scripts/check-deps.ts` 负责：它调用 `deno outdated --recursive`，剥掉 ANSI 颜色后按表格行筛选，发现过期依赖即以退出码 1 结束，便于 CI 或定时任务感知；带 `--update` 时走 `deps:update`。它是独立任务，不在上述 workflow 内，需要定时触发。脚本自身的异常以退出码 2 区分，避免把「命令失败」误判成「依赖过期」。