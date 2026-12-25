import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const backend = process.env.NEBULA_BACKEND ?? "http://127.0.0.1:8080";
const http = ["/api", "/fp", "/fd", "/fc", "/__nx", "/scramjet", "/controller", "/epoxy", "/rb/download"];
const ws = ["/fw", "/wisp", "/rb/ws"];

/**
 * `vite build --mode native` builds the interface bundled into the desktop and Android apps: the same UI with
 * __NX_NATIVE__ set (pages open in the app's own engine, no proxy, no server), and without the website's
 * server bootstrap request and install manifest.
 */
function nativeHtml(): Plugin {
  return {
    name: "nebula-native-html",
    transformIndexHtml(html) {
      return html
        .replace(/<script>\s*\/\/ Ask for the session[\s\S]*?<\/script>\s*/, "")
        .replace(/\s*<link rel="manifest"[^>]*>/, "")
        .replace(/\s*<meta name="(?:mobile-web-app-capable|apple-mobile-web-app-[^"]+)"[^>]*>/g, "")
        .replace('content="NEBULA X ULTIMATE — HYPERCORE proxy browser"', 'content="NEBULA X browser"');
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: "web",
  define: { __NX_NATIVE__: JSON.stringify(mode === "native") },
  plugins: [react(), tailwindcss(), ...(mode === "native" ? [nativeHtml()] : [])],
  build: { outDir: mode === "native" ? "../dist/native-ui" : "../dist/web", emptyOutDir: true, target: "es2022", sourcemap: false, chunkSizeWarningLimit: 600 },
  server: {
    port: 5173,
    proxy: Object.fromEntries([
      ...http.map((p) => [p, { target: backend, changeOrigin: false }]),
      ...ws.map((p) => [p, { target: backend, ws: true, changeOrigin: false }]),
    ]),
  },
}));
