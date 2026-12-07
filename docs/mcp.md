# OpenWiki MCP 接入指南

简体中文 · [English](mcp.en.md)

OpenWiki 内置一个 MCP（Model Context Protocol）server，把已生成的知识库暴露给任意 MCP 客户端：Claude Code、opencode、Cursor 等。

OpenWiki ships a built-in MCP (Model Context Protocol) server that exposes your generated knowledge bases to any MCP client: Claude Code, opencode, Cursor, etc.

---

## 端点 / Endpoint

```
http://127.0.0.1:<PORT>/mcp
```

- 传输方式 / Transport: **Streamable HTTP**（JSON-RPC 2.0，无状态模式 / stateless mode）
- 端口查看 / Find the port: 应用侧边栏底部「环境检测」页显示 server 地址；CLI 模式下启动日志也会打印
- The Environment view in the app shows the server address; CLI mode prints it on boot.

## 一键接入 / One-click install

> **关于 `mcp://`**：MCP 官方规范只定义传输方式（stdio / Streamable HTTP），并没有 `mcp://` 这个 URL scheme。各客户端的「一键安装」使用自己的 deeplink：Cursor 用 `cursor://`，VS Code 用 `vscode:mcp/install`。下载页的 MCP 卡片已提供两个按钮。

> **About `mcp://`**: the MCP spec defines transports (stdio / Streamable HTTP), not a `mcp://` URL scheme. One-click install is client-specific: `cursor://` for Cursor, `vscode:mcp/install` for VS Code. Both buttons are on the download page.

前提：先启动 OpenWiki 桌面应用（sidecar 固定监听 `127.0.0.1:41888`）。/ Start the desktop app first — the sidecar listens on `127.0.0.1:41888`.

安装的配置 / Config installed:

```json
{ "type": "http", "url": "http://127.0.0.1:41888/mcp" }
```

- **Cursor**：
  ```
  cursor://anysphere.cursor-deeplink/mcp/install?name=openwiki&config=eyJ0eXBlIjoiaHR0cCIsInVybCI6Imh0dHA6Ly8xMjcuMC4wLjE6NDE4ODgvbWNwIn0%3D
  ```
  格式：`name` 是服务器名，`config` 是配置 JSON 的 base64（需再 URL 编码）。/ `name` is the key, `config` is base64 of the JSON.

- **VS Code**：
  ```
  vscode:mcp/install?%7B%22name%22%3A%22openwiki%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22http%3A%2F%2F127.0.0.1%3A41888%2Fmcp%22%7D
  ```
  网页里可用 `https://vscode.dev/redirect/mcp/install?name=openwiki&config=<URL 编码的 JSON>` 中转（会 302 到上面的 scheme）。/ The `vscode.dev` redirect works from web pages and 302s to the link above.

非桌面模式（CLI / dev）端口是动态的，请在「环境检测」页读取实际端口后替换上面 URL 中的 `41888`。/ In CLI/dev mode the port is dynamic — read it from the Environment view and replace `41888`.

## 工具 / Tools

| 工具 | 参数 | 说明 |
|---|---|---|
| `openwiki_list_wikis` | — | 列出已就绪的仓库 / List ready wikis |
| `openwiki_search` | `repo`, `query` | 全文/语义混合检索 / hybrid search |
| `openwiki_read_page` | `repo`, `page_key` | 读取 wiki 页面 Markdown / read a wiki page |
| `openwiki_ask` | `repo`, `question` | 基于检索上下文问答 / Q&A over the wiki |
| `openwiki_job_status` | `repo` | 查询生成任务进度 / generation job status |
| `openwiki_list_files` | `repo`, `path`（可选） | 列出仓库内目录或文件（路径沙箱）/ list files in the repo |
| `openwiki_read_file` | `repo`, `path`, `head`/`tail`（可选） | 读取仓库源码文件 / read a source file |
| `openwiki_search_files` | `repo`, `pattern` | 按文件名搜索（正则，不区分大小写）/ search file names |
| `openwiki_file_info` | `repo`, `path` | 文件/目录元数据 / file metadata |

文件工具仅访问**已引入仓库的本地目录**，自动拦截 `..` 与 symlink 路径逃逸；远程 URL 仓库没有本地路径时返回错误。无需额外安装 filesystem MCP server 或 Node。/ File tools are sandboxed to the imported repository's local directory; path traversal and symlink escapes are rejected. Remote-URL repositories have no local path and return an error. No extra filesystem MCP server or Node.js required.

`repo` 接受仓库数字 id 或名称 / `repo` accepts the numeric id or the name.

---

## Claude Code 接入

在项目或全局 MCP 配置中添加（`~/.claude.json` 或项目 `.mcp.json`）：

```json
{
  "mcpServers": {
    "openwiki": {
      "type": "http",
      "url": "http://127.0.0.1:<PORT>/mcp"
    }
  }
}
```

重启 Claude Code 后即可使用：*“用 openwiki_search 在 openwiki-server 里搜一下 quota 续跑的实现”*。

## opencode 接入

`~/.config/opencode/opencode.json`（或项目 `opencode.json`）：

```json
{
  "mcp": {
    "openwiki": {
      "type": "remote",
      "url": "http://127.0.0.1:<PORT>/mcp",
      "enabled": true
    }
  }
}
```

## 通用 MCP 客户端 / Generic MCP clients

任何支持 Streamable HTTP 的客户端直接指向 `/mcp` 即可。协议流程：

```bash
# 1. initialize
curl -s -X POST http://127.0.0.1:<PORT>/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"demo","version":"0"}}}'

# 2. tools/list
curl -s -X POST http://127.0.0.1:<PORT>/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 3. tools/call
curl -s -X POST http://127.0.0.1:<PORT>/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"openwiki_search","arguments":{"repo":"openwiki-server","query":"quota reset"}}}'
```

---

## 使用示例 / Example prompts

接入后可以在任意 MCP 客户端里这样用：

- 「列出 openwiki 里已生成的知识库」（→ `openwiki_list_wikis`）
- 「在 openwiki-server 的 wiki 里检索 FTS5 的用法」（→ `openwiki_search`）
- 「读取 openwiki-server 的 架构概览 页面」（→ `openwiki_read_page`）
- 「OpenWiki 的额度续跑是怎么实现的？」（→ `openwiki_ask`）
