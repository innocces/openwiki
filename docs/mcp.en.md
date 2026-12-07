# OpenWiki MCP Integration Guide

English · [简体中文](mcp.md)

1. Start OpenWiki and let it finish generating a wiki for your repository.
2. Point your MCP client at `http://127.0.0.1:<PORT>/mcp` (Streamable HTTP, stateless).
3. Call `openwiki_list_wikis` to discover repos, then `openwiki_search` / `openwiki_read_page` / `openwiki_ask`.

## File tools (built in)

No extra filesystem MCP server or Node.js is needed — these tools are part of OpenWiki's own MCP server:

| Tool | Arguments | Description |
|---|---|---|
| `openwiki_list_files` | `repo`, `path` (optional) | List a directory or files inside the repo |
| `openwiki_read_file` | `repo`, `path`, `head` / `tail` (optional) | Read a UTF-8 source file (capped at 200 KB) |
| `openwiki_search_files` | `repo`, `pattern` | Search file names with a case-insensitive regex |
| `openwiki_file_info` | `repo`, `path` | File / directory metadata |

All paths are sandboxed to the imported repository's local directory; `..` traversal and symlink escapes are rejected. Remote-URL repositories have no local path and return an error.

See [简体中文](mcp.md) for the full tool table, protocol examples and prompts.

## One-click install

> **About `mcp://`**: the MCP spec defines transports (stdio / Streamable HTTP), not a `mcp://` URL scheme. One-click install is client-specific: `cursor://` for Cursor and `vscode:mcp/install` for VS Code. Both buttons are on the download page.

Start the desktop app first — the sidecar listens on a fixed port `127.0.0.1:41888`. Installed config:

```json
{ "type": "http", "url": "http://127.0.0.1:41888/mcp" }
```

- **Cursor**: `cursor://anysphere.cursor-deeplink/mcp/install?name=openwiki&config=eyJ0eXBlIjoiaHR0cCIsInVybCI6Imh0dHA6Ly8xMjcuMC4wLjE6NDE4ODgvbWNwIn0%3D` — `config` is base64 of the JSON above (URL-encoded again).
- **VS Code**: `vscode:mcp/install?%7B%22name%22%3A%22openwiki%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22http%3A%2F%2F127.0.0.1%3A41888%2Fmcp%22%7D` — from a web page use `https://vscode.dev/redirect/mcp/install?name=openwiki&config=<url-encoded JSON>` (302s to the scheme above).

In CLI/dev mode the port is dynamic: read the actual port from the Environment view and replace `41888` in the URL above.

See [简体中文](mcp.md) for the full tool table, protocol examples and prompts.
