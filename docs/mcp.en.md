# OpenWiki MCP Integration Guide

English · [简体中文](mcp.md)

1. Start OpenWiki and let it finish generating a wiki for your repository.
2. Point your MCP client at `http://127.0.0.1:<PORT>/mcp` (Streamable HTTP, stateless).
3. Call `openwiki_list_wikis` to discover repos, then `openwiki_search` / `openwiki_read_page` / `openwiki_ask`.
