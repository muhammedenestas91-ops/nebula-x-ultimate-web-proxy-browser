// Development: backend (tsx watch) on :8080 + Vite dev server on :5173 (proxies to the backend).
import { spawn } from "node:child_process";

const procs = [
  spawn("npx", ["tsx", "watch", "--clear-screen=false", "server/src/index.ts"], { stdio: "inherit", env: { ...process.env, PORT: process.env.PORT ?? "8080", LOG_LEVEL: process.env.LOG_LEVEL ?? "info" } }),
  spawn("npx", ["vite", "--host", "127.0.0.1"], { stdio: "inherit", env: { ...process.env, NEBULA_BACKEND: `http://127.0.0.1:${process.env.PORT ?? "8080"}` } }),
];
const stop = () => { for (const p of procs) p.kill("SIGTERM"); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of procs) p.on("exit", (code) => { if (code) { console.error(`process exited with ${code}`); stop(); } });
