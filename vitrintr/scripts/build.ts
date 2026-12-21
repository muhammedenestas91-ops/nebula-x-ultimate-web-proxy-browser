// Tek komutla üretim derlemesi: istemci paketleri (içerik özetli adlar), CSS, sunucu paketi, SW, manifest, simge ve fontlar.
// Çalıştırma: npm run build  →  dist/server.js + dist/public/*
import { build, type BuildResult } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { gzipSync, brotliCompressSync } from 'node:zlib';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const PUB = join(DIST, 'public');
const ASSETS = join(PUB, 'assets');
const dev = process.argv.includes('--dev');

rmSync(DIST, { recursive: true, force: true });
mkdirSync(ASSETS, { recursive: true });

const manifest: Record<string, string> = {};

// 1) İstemci paketleri: app (herkese açık) ve admin (yalnızca /yonetim) ayrı; yönetim kodu genel pakete girmez.
const client: BuildResult & { metafile: any } = await build({
  entryPoints: { app: 'src/client/app.ts', admin: 'src/client/admin.ts' },
  bundle: true, format: 'esm', splitting: true, target: ['es2020', 'chrome90', 'safari15', 'firefox90'], platform: 'browser',
  minify: !dev, sourcemap: dev ? 'inline' : false, outdir: ASSETS, entryNames: '[name]-[hash]', chunkNames: 'chunk-[hash]',
  metafile: true, legalComments: 'none', charset: 'utf8', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' },
});
for (const [out, meta] of Object.entries(client.metafile.outputs) as [string, any][]) {
  if (!meta.entryPoint) continue;
  const name = meta.entryPoint.includes('admin') ? 'admin.js' : 'app.js';
  manifest[name] = `/assets/${basename(out)}`;
}

// 2) CSS: tek dosya, küçültülmüş, içerik özetli ad
const css = await build({ entryPoints: ['src/client/styles.css'], bundle: true, minify: !dev, write: false, external: ['/fonts/*'], logLevel: 'warning', loader: { '.css': 'css' } });
const cssText = css.outputFiles[0].text;
const cssName = `app-${hash(cssText)}.css`;
writeFileSync(join(ASSETS, cssName), cssText);
manifest['app.css'] = `/assets/${cssName}`;

// 3) Fontlar ve simgeler (yerel; CDN yok)
mkdirSync(join(PUB, 'fonts'), { recursive: true });
for (const [pkg, f] of [['inter', 'inter-latin'], ['inter', 'inter-latin-ext'], ['plus-jakarta-sans', 'plus-jakarta-sans-latin'], ['plus-jakarta-sans', 'plus-jakarta-sans-latin-ext']]) {
  cpSync(join(ROOT, `node_modules/@fontsource-variable/${pkg}/files`, `${f}-wght-normal.woff2`), join(PUB, 'fonts', `${f}-wght-normal.woff2`));
}
cpSync(join(ROOT, 'node_modules/@fontsource-variable/plus-jakarta-sans/LICENSE'), join(PUB, 'fonts', 'LICENSE-PlusJakartaSans.txt'));
cpSync(join(ROOT, 'node_modules/@fontsource-variable/inter/LICENSE'), join(PUB, 'fonts', 'LICENSE-Inter.txt'));
cpSync(join(ROOT, 'public'), PUB, { recursive: true });
writeFileSync(join(PUB, 'asset-manifest.json'), JSON.stringify(manifest, null, 1));

// 4) Web uygulaması bildirimi
writeFileSync(join(PUB, 'manifest.webmanifest'), JSON.stringify({
  name: 'VitrinTR — Türkiye online mağaza rehberi', short_name: 'VitrinTR', id: '/', start_url: '/?kaynak=pwa', scope: '/', display: 'standalone',
  lang: 'tr', dir: 'ltr', background_color: '#f6f7f9', theme_color: '#D12F3C', categories: ['shopping'],
  description: 'Mağaza koşullarını karşılaştırın, doğrulanmış kampanyaları görün, mağazanın kendi sitesinde alışveriş yapın.',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
  shortcuts: [
    { name: 'Fırsatlar', url: '/firsatlar', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    { name: 'Karşılaştır', url: '/karsilastir', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
  ],
}, null, 1));

// 5) Service worker: sürümlü ve ad alanlı önbellek; API/hesap/yönetim asla önbelleğe alınmaz.
const precache = [...readdirSync(ASSETS).filter((f) => !f.startsWith('admin-')).map((f) => `/assets/${f}`), '/fonts/inter-latin-wght-normal.woff2', '/fonts/inter-latin-ext-wght-normal.woff2', '/fonts/plus-jakarta-sans-latin-wght-normal.woff2', '/fonts/plus-jakarta-sans-latin-ext-wght-normal.woff2', '/icons/icon-192.png', '/icons/favicon-32.png', '/manifest.webmanifest'];
const version = hash(JSON.stringify(manifest) + readFileSync(join(ROOT, 'package.json'), 'utf8')).slice(0, 10);
writeFileSync(join(PUB, 'sw.js'), swSource(version, precache));

// 6) Sunucu paketi (bağımlılıklar node_modules'tan; npm ci --omit=dev ile kurulur)
await build({
  entryPoints: ['src/server/main.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: join(DIST, 'server.js'),
  packages: 'external', sourcemap: true, logLevel: 'warning', minify: false,
});
cpSync(join(ROOT, 'migrations'), join(DIST, 'migrations'), { recursive: true });

// 7) Boyut raporu (ham / gzip / brotli)
const rows: string[] = [];
for (const f of walk(PUB)) {
  if (!/\.(js|css|webmanifest|json)$/.test(f)) continue;
  const raw = readFileSync(f);
  rows.push(`${f.slice(PUB.length + 1).padEnd(44)} ${String(raw.length).padStart(8)} ${String(gzipSync(raw, { level: 9 }).length).padStart(8)} ${String(brotliCompressSync(raw).length).padStart(8)}`);
}
console.log(`\nDerleme tamam (sw sürümü ${version}).\n${'dosya'.padEnd(44)} ${'ham'.padStart(8)} ${'gzip'.padStart(8)} ${'brotli'.padStart(8)}\n${rows.join('\n')}`);

function hash(s: string) { return createHash('sha256').update(s).digest('hex').slice(0, 10); }
function walk(d: string): string[] { return readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }); }

function swSource(ver: string, pre: string[]) {
  return `// VitrinTR service worker — sürüm ${ver}. Derleme ile üretilir (scripts/build.ts).
const NS = 'vitrintr-';
const STATIC = NS + 'static-${ver}';
const PAGES = NS + 'pages-${ver}';
const PRECACHE = ${JSON.stringify(pre)};
// Kişisel veya değişken içerik: asla önbelleğe alınmaz
const NEVER = [/^\\/api\\//, /^\\/hesap/, /^\\/yonetim/, /^\\/git\\//, /^\\/__test\\//, /^\\/karsilastir/, /^\\/favoriler/];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(STATIC).then((c) => c.addAll(PRECACHE)));
});
self.addEventListener('activate', (e) => {
  // Yalnızca kendi ad alanımızdaki eski sürümleri sil; aynı köken altındaki başka önbelleklere dokunma
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(NS) && k !== STATIC && k !== PAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER.some((r) => r.test(url.pathname))) return;
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(STATIC).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (req.mode === 'navigate') {
    // Ağ öncelikli; çevrimdışıysa daha önce görülen herkese açık sayfa, o da yoksa ana sayfa
    e.respondWith(fetch(req).then((res) => {
      if (res.ok && !/no-store/.test(res.headers.get('cache-control') || '')) { const copy = res.clone(); caches.open(PAGES).then((c) => c.put(req, copy).then(() => trim(c, 40))); }
      return res;
    }).catch(() => caches.open(PAGES).then((c) => c.match(req).then((hit) => hit || c.match('/') ).then((hit) => hit || new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Çevrimdışı | VitrinTR</title><body style="font-family:system-ui;padding:24px"><h1>Çevrimdışısınız</h1><p>Bu sayfa daha önce açılmadığı için gösterilemiyor. Bağlantı gelince yeniden deneyin.</p><p><a href="/">Ana sayfa</a></p>',
      { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } })))));
  }
});
async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}
`;
}

if (!existsSync(join(PUB, 'icons', 'icon-192.png'))) console.warn('Uyarı: PNG simgeler eksik. node --import tsx scripts/gen-png-icons.mts');
