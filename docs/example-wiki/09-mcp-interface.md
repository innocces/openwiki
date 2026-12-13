# MCP 接口

OpenWiki 内置一个**自研 MCP server**，把已生成的知识库与仓库源码暴露给 Claude Code、opencode、Cursor 等任意 MCP 客户端。它不走 stdio，而是以无状态 Streamable HTTP 承载 JSON-RPC 2.0，端点固定为 `/mcp`（`apps/server/src/api.ts`）。整个实现集中在一个文件里：`apps/server/src/mcp.ts`。

## 协议与请求生命周期

`handleMcpPost` 承担全部方法分发，只识别四类方法：

- `initialize`：返回 `protocolVersion: "2025-06-18"`、`capabilities.tools`，以及 `serverInfo.name = "openwiki-mcp"`（版本号与 `apps/server/deno.json` 中的 `0.1.14` 对齐）。
- `notifications/initialized`：直接回 `202` 空响应，不产生 JSON-RPC 结果。
- `tools/list`：返回九个工具的 `name` / `description` / `inputSchema`。
- `tools/call`：按 `params.name` 进入 `callTool` 的 `switch`，把返回文本包成 `content: [{ type: "text", text }]`。

其余方法统一返回 `-32601 method not found`。注意一个设计取舍：**工具内部异常不会变成 JSON-RPC 的 `error` 字段**，而是被 `try/catch` 捕获后写成 `isError: true` 的 content，让客户端模型能读到错误文本（例如「仓库不存在」或「路径超出仓库目录」）。所有响应都带 `mcp-session-id: stateless` 头（`jsonRpc()`），呼应无状态模式：服务端不保存会话。

```mermaid
sequenceDiagram
    participant C as MCP 客户端
    participant A as api.handle (/mcp)
    participant M as mcp.handleMcpPost
    participant T as callTool
    participant S as db / searchRepo / answerQuestion
    C->>A: POST JSON-RPC 2.0
    A->>M: handleMcpPost(body) + withCors
    alt initialize / tools/list
        M-->>C: result（版本、工具清单）
    else notifications/initialized
        M-->>C: 202 空响应
    else tools/call
        M->>T: callTool(name, args)
        T->>S: 查询 repo / wiki_page / job，或检索问答
        S-->>T: 文本片段
        T-->>M: text
        M-->>C: content[0].text（isError 标记成败）
    else 其他方法
        M-->>C: error -32601
    end
```

## 两类工具

**知识库工具**面向 wiki 本身：`openwiki_list_wikis`（只列 `status='ready'` 的仓库）、`openwiki_search`、`openwiki_read_page`、`openwiki_ask`、`openwiki_job_status`。其中 `openwiki_search` 与 `openwiki_ask` 都调用 `searchRepo`（`apps/server/src/search.ts`），后者以 FTS5 为主、配置嵌入模型后叠加语义检索并用 RRF 融合；`search` 取 8 条命中，`ask` 取 12 条作为上下文，再读取 `setting.recommended_model` 交给 `answerQuestion`，未配置模型时返回提示而非报错。`openwiki_job_status` 只回最近 5 条任务。

**文件工具**让客户端直接读源码，无需另装 filesystem MCP server：`openwiki_list_files`、`openwiki_read_file`、`openwiki_search_files`、`openwiki_file_info`。`read_file` 支持 `head` / `tail` 行数切片，未指定时超过 200 KB 会截断；`search_files` 用大小写不敏感正则遍历，深度上限 8 层、结果上限 200 条，并跳过点文件、`node_modules`、`target`。

所有工具的第一个参数 `repo` 都经 `resolveRepo` 解析：先按数字 id 查，再按名称取最新一条，找不到即抛错。因此客户端既可用 `3` 也可用 `openwiki-server`。

## 受限文件访问

路径安全由 `safePath` 统一把关，分三层：

1. 仓库必须有 `local_path`，远程 URL 来源的仓库直接报错「没有可直接读取的本地路径」；
2. `resolve(root, rel)` 后做字符串前缀校验（按 `Deno.build.os` 选择分隔符），拦掉 `../../etc/passwd` 这类逃逸；
3. 对 root 与目标分别 `Deno.realPath` 后再校验一次，防止 symlink 指向仓库外。

## 传输层与端到端测试

`/mcp` 的 POST 响应统一过 `withCors`（`apps/server/src/api.ts`），因为桌面 webview 以 `tauri://localhost` 跨源访问 sidecar；`GET /mcp` 则返回一条提示，说明本端点是 streamable HTTP。

测试覆盖在两个 e2e 文件里：`apps/server/test/mcp.e2e.ts` 验证 `initialize` 的协议版本与 `serverInfo`、五个知识库工具均已注册、`openwiki_search` 能命中 fixture 中的 `greet.ts`、`openwiki_read_page` 返回含 `# 项目总览` 的 Markdown；`apps/server/test/mcp.files.e2e.ts` 验证四个文件工具注册、列目录/搜文件/读元数据成功，以及 `../../etc/passwd` 被拒绝。两者都通过 `apps/server/test/helpers.ts` 的 `startServer()` 拉起隔离子进程——随机端口、临时 `OPENWIKI_DATA_DIR`、`OPENWIKI_FAKE_LLM=1`——再用 `createLocalRepo` 建仓并 `waitFor` 等任务跑完，全程真实 HTTP 调用，用 `deno task server:test` 执行。客户端接入方式另见 `docs/mcp.md` 与 `docs/mcp.en.md`。