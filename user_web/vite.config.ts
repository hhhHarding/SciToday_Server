import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// 开发时把 /api 代理到本地后端（默认 tools/dev_backend.py 的 5299 端口），
// 保持与生产一致的同源 Cookie + CSRF 行为。
const apiTarget = process.env.SCITODAY_API_TARGET || "http://127.0.0.1:5299";

export default defineConfig({
  base: "/user/",
  plugins: [vue()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: apiTarget, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
  },
});
