import { createRootRoute, Outlet } from "@tanstack/react-router";
import "../index.css";

export const Route = createRootRoute({
  component: () => (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>OpenWiki · 把任何仓库变成可检索的知识库</title>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="alternate icon" href="/favicon.ico" />
        <meta name="description" content="在本地为代码仓库生成 DeepWiki 风格的可检索知识库" />
      </head>
      <body>
        <Outlet />
      </body>
    </html>
  ),
});
