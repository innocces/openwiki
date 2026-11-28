// 开发时把 /api、/mcp 代理到本地 openwiki-server（OPENWIKI_PORT 指定）。
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

const target = `http://127.0.0.1:${process.env.OPENWIKI_PORT ?? "58080"}`;

export default defineConfig({
  plugins: [tailwindcss()],
  server: { port: 5173, strictPort: true, proxy: { "/api": { target, changeOrigin: true }, "/mcp": { target, changeOrigin: true } } },
  build: { outDir: "dist", chunkSizeWarningLimit: 2000 },
});
