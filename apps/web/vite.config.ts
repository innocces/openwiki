// 开发时把 /api、/mcp 代理到本地 openwiki-server（OPENWIKI_PORT 指定）。
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

const target = `http://127.0.0.1:${process.env.OPENWIKI_PORT ?? "58080"}`;

function buildDateLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default defineConfig({
  plugins: [tailwindcss()],
  define: {
    // dev 与 build 都注入（dev 模式 Vite 也处理 define）
    __BUILD_DATE__: JSON.stringify(buildDateLocal()),
  },
  server: { port: 5173, strictPort: true, proxy: { "/api": { target, changeOrigin: true }, "/mcp": { target, changeOrigin: true } } },
  build: { outDir: "dist", chunkSizeWarningLimit: 2000 },
});
