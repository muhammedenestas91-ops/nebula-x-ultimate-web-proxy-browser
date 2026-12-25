// Checks that the Android browser's filter engine (Java) gives the same answers as the website's (TypeScript) on the
// real AdGuard lists: ~175 000 requests, hosts, page exceptions and element-hiding styles. Needs a JDK (javac, java).
//   node scripts/android-engine-check.mjs [lists dir]   (default: downloads the three lists into a temporary folder)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium/filters";
const work = mkdtempSync(path.join(os.tmpdir(), "nx-engine-"));
let lists = process.argv[2];
if (!lists) {
  lists = path.join(os.tmpdir(), "nx-adguard-lists");
  mkdirSync(lists, { recursive: true });
  for (const n of ["2", "13", "15"]) {
    const f = path.join(lists, `${n}.txt`);
    if (existsSync(f)) continue;
    const r = await fetch(`${REGISTRY}/${n}_optimized.txt`);
    if (!r.ok) throw new Error(`list ${n}: HTTP ${r.status}`);
    writeFileSync(f, await r.text());
  }
}
const corpus = path.join(work, "corpus.jsonl");
execFileSync(process.execPath, ["--import", "tsx", path.join(root, "tests/android/corpus.mts"), lists, corpus], { stdio: "inherit", cwd: root });
const src = path.join(root, "android/browser/src/main/java/app/nebulax/navigator/adblock");
const out = path.join(work, "classes");
execFileSync("javac", ["-d", out, path.join(src, "FilterEngine.java"), path.join(src, "PublicSuffix.java"), path.join(root, "tests/android/EngineCheck.java")], { stdio: "inherit" });
execFileSync("java", ["-Xmx1g", "-cp", out, "EngineCheck", lists, path.join(root, "android/browser/src/main/assets/public_suffix_list.dat"), corpus], { stdio: "inherit" });
