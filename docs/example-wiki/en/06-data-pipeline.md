# 数据流与处理管线

生成主链路是「一次任务、四类步骤」：调度器把 `job` 拆成 ingest → structure → page（×N）→ index，每步的输入输出都落进 SQLite，因此崩溃或额度暂停后可原地续跑；进度经 `apps/server/src/events.ts` 推给 SSE。

## 步骤与输入输出

| 步骤 | 输入 | 输出 |
|---|---|---|
| ingest | `repo.source_type` / `local_path` / `source_url` | `IngestResult`：文件清单、目录树、README、现有 wiki、打包路径 |
| structure | 目录树 + README（+ 现有 wiki） | `PagePlan[]`，写 `wiki_page` 并动态插入 page 步骤 |
| page | 该页 `file_refs` 源码 + 上级概要 | 中英双份 Markdown，写 `content_md` / `content_md_en` |
| index | 文件清单 | `chunk` + `chunk_fts`（可选 `chunk_embedding`） |

## ingest：先归一为「本地路径 + 文件清单」
`apps/server/src/pipeline/ingest.ts` 的 `ingestLocal` 用 repomix `pack()` 把仓库打成 `dataDir/repos/<repoId>/packed.xml`，同时产出 `safeFilePaths`、`buildTree()` 目录树、`readReadme()` 摘要（≤8000 字）与 `collectExistingWiki()` 抓到的既有 wiki 页（`docs/wiki`、`wiki/`、`docs/*.md`、`SUMMARY.md`，最多 12 页）。远程仓库由 `ingestRemote` 执行 `git clone --depth 1` 后复用同一管线。Deno 下 repomix 的 secretlint 与 metrics 任务池会静默挂起，故注入自实现的正则密钥扫描（AWS/Slack/GitHub/Stripe/Google/PEM）与 metrics stub，并关闭 `compress`；token 数改用 `TokenCounter("o200k_base")` 自算。

## structure → page：两段式生成
`generateStructure`（`pipeline/llmtask.ts`）只拿目录树与 README，要求输出 JSON 页面计划（`key` / `title` / `title_en` / `parent_key` / `summary` / `file_refs`）；`parsePlansJson` 剥掉 ```json 围栏后取首尾花括号解析。`persistPlans` 以 `ON CONFLICT(repo_id, page_key)` 写 `wiki_page`，按序插入 page 步骤，index 永远排在最后；`enhance` 模式下现有 wiki 节选进入 prompt，并要求 summary 前缀 `[升级]` / `[新增]`。

每页由 `readFilesCapped` 按 `file_refs` 读源码（单文件 6000 字符、总量 48000，带路径逃逸防护），加上 `collectParentSummaries` 的祖先概要，交给 `generatePage`；输出按 `<<<ZH>>>` / `