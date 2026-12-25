// Generates the Android browser's assets from the website's sources (they are not committed):
//   android/browser/src/main/assets/ui/   the NEBULA X interface (vite --mode native)
//   android/browser/src/main/assets/page.js   the script run at document start in every page
// Usage: node scripts/android-assets.mjs [--skip-ui]   (--skip-ui reuses dist/native-ui from an earlier build)
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assets = path.join(root, "android/browser/src/main/assets");

if (!process.argv.includes("--skip-ui") || !existsSync(path.join(root, "dist/native-ui/index.html"))) {
  execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--mode", "native"], { cwd: root, stdio: "inherit" });
}
rmSync(path.join(assets, "ui"), { recursive: true, force: true });
mkdirSync(assets, { recursive: true });
cpSync(path.join(root, "dist/native-ui"), path.join(assets, "ui"), { recursive: true, filter: (f) => !/(sw\.js|manifest\.webmanifest)$/.test(f) });

await build({
  entryPoints: [path.join(root, "android/browser/js/page.js")],
  outfile: path.join(assets, "page.js"),
  bundle: true, format: "iife", target: "chrome100", minify: true, legalComments: "none", logLevel: "warning",
});
console.log("android assets written to", assets);
