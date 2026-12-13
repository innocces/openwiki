// 下载页：TanStack Start（SPA 模式）+ Tailwind v4 + shadcn 风格组件。
// 构建产物直接输出到 Cloudflare Worker 的静态资源目录。
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({ spa: { enabled: true } }),
    react(),
  ],
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 2000,
  },
});
