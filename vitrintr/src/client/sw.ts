/// <reference lib="webworker" />
export {};
declare const self: ServiceWorkerGlobalScope;
declare const __VERSION__: string; declare const __SHELL__: string[];
const STATIC = `vitrintr-v4-static-${__VERSION__}`, PAGES = `vitrintr-v4-pages-${__VERSION__}`, MAX_PAGES = 40;
/** Yalnızca herkese açık katalog sayfaları saklanır; hesap, yönetim, başvuru ve API yanıtları asla. */
const PUBLIC = /^(\/en)?(\/|\/magazalar|\/firsatlar|\/karsilastir|\/favoriler|\/nasil-calisir|\/gizlilik|\/cevrimdisi|\/(magaza|kategori|firsat)\/[a-z0-9-]+)?$/;

self.addEventListener('install', (e) => e.waitUntil(caches.open(STATIC).then((c) => c.addAll(__SHELL__)).then(async () => {
  const c = await caches.open(PAGES);
  for (const p of ['/', '/en', '/cevrimdisi', '/en/cevrimdisi']) { const r = await fetch(p, { credentials: 'omit', cache: 'no-store' }); if (r.ok) await c.put(p, await stamp(r)); }
  // v3.2 denetimindeyse bekletme: eski önbellek yeni sayfaları bozabilir.
  const old = (await caches.keys()).some((k) => /^vitrintr/i.test(k) && !k.startsWith('vitrintr-v4-'));
  if (old) await self.skipWaiting();
})));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => /^vitrintr/i.test(k) && k !== STATIC && k !== PAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') void self.skipWaiting(); });

/** Bu adresler aynı arayüzü yükler; kendi kopyası yoksa ana sayfanın kopyası adresi kendisi çözer. */
const APP = /^(\/en)?(\/|\/magazalar|\/firsatlar|\/karsilastir|\/favoriler|\/(magaza|kategori|firsat)\/[a-z0-9-]+)?$/;
/** Kopyanın alındığı an sayfaya yazılır; çevrimdışı şerit bu tarihi gösterir. */
async function stamp(r: Response): Promise<Response> {
  const h = new Headers(r.headers); h.delete('content-encoding'); h.delete('content-length'); h.delete('set-cookie');
  return new Response((await r.text()).replace('<html ', `<html data-cached-at="${Date.now()}" `), { status: r.status, headers: h });
}
async function save(req: Request, r: Response) { const c = await caches.open(PAGES); await c.put(req.url, await stamp(r)); const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - MAX_PAGES))) if (!/\/(cevrimdisi|en)?$/.test(new URL(k.url).pathname)) await c.delete(k); }

self.addEventListener('fetch', (e) => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.startsWith('/assets/') || u.pathname.startsWith('/icons/')) { e.respondWith(caches.match(req).then(async (m) => { if (m) return m; const r = await fetch(req); if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(STATIC).then((c) => c.put(req, copy))); } return r; })); return; }
  if (req.mode !== 'navigate') return;
  const open = PUBLIC.test(u.pathname) && !u.searchParams.has('sepet');
  e.respondWith((async () => {
    try { const r = await fetch(req); if (open && r.ok && !r.redirected) e.waitUntil(save(req, r.clone())); return r; }
    catch {
      const c = await caches.open(PAGES), en = /^\/en(\/|$)/.test(u.pathname);
      const hit = open ? (await c.match(req.url)) ?? (APP.test(u.pathname) ? await c.match(en ? '/en' : '/') : await c.match(u.pathname)) : undefined;
      return hit ?? (await c.match(en ? '/en/cevrimdisi' : '/cevrimdisi')) ?? Response.error();
    }
  })());
});
