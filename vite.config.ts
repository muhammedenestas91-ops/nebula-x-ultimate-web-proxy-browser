import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const backend = process.env.NEBULA_BACKEND ?? "http://127.0.0.1:8080";
const http = ["/api", "/fp", "/fd", "/fc", "/__nx", "/scramjet", "/controller", "/epoxy", "/rb/download"];
const ws = ["/fw", "/wisp", "/rb/ws"];

export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist/web", emptyOutDir: true, target: "es2022", sourcemap: false, chunkSizeWarningLimit: 600 },
  server: {
    port: 5173,
    proxy: Object.fromEntries([
      ...http.map((p) => [p, { target: backend, changeOrigin: false }]),
      ...ws.map((p) => [p, { target: backend, ws: true, changeOrigin: false }]),
    ]),
  },
});
