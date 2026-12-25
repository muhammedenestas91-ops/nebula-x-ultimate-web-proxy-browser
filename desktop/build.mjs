// Builds the desktop app into app/: the interface (vite --mode native), the main process and the two preloads.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const out = path.join(here, "app");

if (!process.argv.includes("--skip-ui")) execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--mode", "native"], { cwd: root, stdio: "inherit" });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(path.join(root, "dist/native-ui"), path.join(out, "ui"), { recursive: true, filter: (f) => !/(sw\.js|manifest\.webmanifest)$/.test(f) });

const common = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], legalComments: "none", minify: true, sourcemap: false, logLevel: "warning" };
await build({ ...common, entryPoints: [path.join(here, "src/main.ts")], outfile: path.join(out, "main.js") });
await build({ ...common, entryPoints: [path.join(here, "src/preload-ui.ts")], outfile: path.join(out, "preload-ui.js") });
await build({ ...common, entryPoints: [path.join(here, "src/preload-page.ts")], outfile: path.join(out, "preload-page.js") });
for (const f of ["icon.png", "icon.ico"]) if (existsSync(path.join(here, "build", f))) cpSync(path.join(here, "build", f), path.join(out, f));
console.log("desktop app built in", out);
