// Builds release/NEBULA-X-Setup-<version>.exe from release/win-unpacked with makensis (no Windows or wine needed).
// makensis comes with electron-builder's NSIS download; set MAKENSIS / NSISDIR to use another copy.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");
const { version } = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8"));
const src = path.join(desktop, "release", "win-unpacked");
if (!existsSync(path.join(src, "NEBULA X.exe"))) throw new Error("release/win-unpacked is missing: run electron-builder --win dir first");

function findNsis() {
  if (process.env.MAKENSIS) return { bin: process.env.MAKENSIS, dir: process.env.NSISDIR };
  const cache = process.env.ELECTRON_BUILDER_CACHE ?? path.join(os.homedir(), process.platform === "win32" ? "AppData/Local/electron-builder/Cache" : ".cache/electron-builder");
  for (const d of readdirSync(cache).filter((d) => d.startsWith("nsis-") && !d.startsWith("nsis-resources"))) {
    for (const sub of readdirSync(path.join(cache, d))) {
      const dir = path.join(cache, d, sub);
      const bin = path.join(dir, process.platform === "win32" ? "makensis.exe" : process.platform === "darwin" ? "mac/makensis" : "linux/makensis");
      if (existsSync(bin)) return { bin, dir };
    }
  }
  throw new Error("makensis not found (run electron-builder once, or set MAKENSIS and NSISDIR)");
}

const { bin, dir } = findNsis();
const out = path.join(desktop, "release", `NEBULA-X-Setup-${version}.exe`);
execFileSync(bin, [
  "-V2", "-INPUTCHARSET", "UTF8",
  `-DVERSION=${version}`, `-DSRC=${src}`, `-DICON=${path.join(desktop, "build", "icon.ico")}`, `-DOUT=${out}`,
  path.join(here, "nebula.nsi"),
], { stdio: "inherit", env: { ...process.env, ...(dir ? { NSISDIR: dir } : {}) } });
console.log(`installer: ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);
