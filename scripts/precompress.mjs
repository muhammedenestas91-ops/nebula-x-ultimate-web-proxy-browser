// Build step: writes .br and .gz copies of the UI and of the Compatibility engine (Scramjet, its controller and
// Epoxy) next to the originals, so the server sends compressed files without compressing anything per request.
// The engine files are copied from node_modules into dist/engine (source maps left out).
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { createRequire } from "node:module";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(join(root, "package.json"));
const pkgDir = (name) => {
  let d = dirname(require.resolve(name));
  while (!existsSync(join(d, "package.json"))) d = dirname(d);
  return d;
};

const engine = join(root, "dist/engine");
rmSync(engine, { recursive: true, force: true });
for (const [name, as] of [["@mercuryworkshop/scramjet", "scramjet"], ["@mercuryworkshop/scramjet-controller", "controller"], ["@mercuryworkshop/epoxy-transport", "epoxy"]]) {
  cpSync(join(pkgDir(name), "dist"), join(engine, as), { recursive: true, filter: (src) => !src.endsWith(".map") && !src.endsWith(".d.ts") });
}

const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|wasm|webmanifest|txt)$/;
let files = 0, raw = 0, br = 0;
function walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!COMPRESSIBLE.test(n)) continue;
    const buf = readFileSync(p);
    if (buf.length < 1024) continue;
    const b = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
    const g = gzipSync(buf, { level: 9 });
    if (b.length < buf.length * 0.95) writeFileSync(p + ".br", b);
    if (g.length < buf.length * 0.95) writeFileSync(p + ".gz", g);
    files++; raw += buf.length; br += Math.min(b.length, buf.length);
  }
}
for (const d of [join(root, "dist/web"), engine]) if (existsSync(d)) walk(d);
console.log(`precompress: ${files} files, ${(raw / 1048576).toFixed(2)} MB -> ${(br / 1048576).toFixed(2)} MB with brotli`);
