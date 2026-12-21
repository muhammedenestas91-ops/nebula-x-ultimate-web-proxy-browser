// Statik dosyalar: derlenmiş varlıklar (içerik özetli adlar → uzun süreli önbellek), simgeler, fontlar, SW, manifest.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { loadCatalog } from '../repo/catalog.ts';

export const PUBLIC_DIR = join(process.cwd(), 'dist', 'public');

let manifestCache: Record<string, string> | null = null;
export function assetUrl(name: string): string {
  if (!manifestCache) {
    const p = join(PUBLIC_DIR, 'asset-manifest.json');
    manifestCache = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
  }
  return manifestCache![name] ?? `/assets/${name}`;
}
export function resetAssetManifest() { manifestCache = null; }

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.map': 'application/json',
};
const COMPRESSIBLE = new Set(['.js', '.css', '.json', '.webmanifest', '.svg', '.txt']);
const cache = new Map<string, { raw: Buffer; br?: Buffer; gz?: Buffer; mtime: number }>();

function serveFile(req: FastifyRequest, reply: FastifyReply, rel: string, cacheControl: string) {
  const full = normalize(join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR) || !existsSync(full) || !statSync(full).isFile()) return reply.code(404).type('text/plain').send('Not found');
  const ext = extname(full);
  const mtime = statSync(full).mtimeMs;
  let entry = cache.get(full);
  if (!entry || entry.mtime !== mtime) {
    entry = { raw: readFileSync(full), mtime };
    if (COMPRESSIBLE.has(ext)) {
      entry.br = brotliCompressSync(entry.raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
      entry.gz = gzipSync(entry.raw, { level: 9 });
    }
    cache.set(full, entry);
  }
  reply.header('Content-Type', TYPES[ext] ?? 'application/octet-stream').header('Cache-Control', cacheControl).header('Vary', 'Accept-Encoding');
  const ae = String(req.headers['accept-encoding'] ?? '');
  if (entry.br && /\bbr\b/.test(ae)) return reply.header('Content-Encoding', 'br').send(entry.br);
  if (entry.gz && /\bgzip\b/.test(ae)) return reply.header('Content-Encoding', 'gzip').send(entry.gz);
  return reply.send(entry.raw);
}

export function registerStatic(app: FastifyInstance) {
  app.get('/assets/*', (req, reply) => serveFile(req, reply, join('assets', (req.params as { '*': string })['*']), 'public, max-age=31536000, immutable'));
  app.get('/icons/*', (req, reply) => serveFile(req, reply, join('icons', (req.params as { '*': string })['*']), 'public, max-age=604800'));
  app.get('/fonts/*', (req, reply) => serveFile(req, reply, join('fonts', (req.params as { '*': string })['*']), 'public, max-age=31536000, immutable'));
  app.get('/favicon.ico', (req, reply) => serveFile(req, reply, 'icons/favicon-32.png', 'public, max-age=604800'));
  // Service worker: kapsam kökü; her zaman yeniden doğrulanır ki güncelleme gecikmesin
  app.get('/sw.js', (req, reply) => serveFile(req, reply, 'sw.js', 'no-cache').header('Service-Worker-Allowed', '/'));
  app.get('/manifest.webmanifest', (req, reply) => serveFile(req, reply, 'manifest.webmanifest', 'public, max-age=3600'));

  app.get('/robots.txt', async (req, reply) => {
    const lines = app.cfg.mode === 'production'
      ? ['User-agent: *', 'Disallow: /ara', 'Disallow: /hesap', 'Disallow: /yonetim', 'Disallow: /api/', 'Disallow: /karsilastir', `Sitemap: ${app.cfg.publicOrigin}/sitemap.xml`]
      : ['User-agent: *', 'Disallow: /']; // demo/test/geliştirme ortamı indekslenmez
    return reply.type('text/plain; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(lines.join('\n') + '\n');
  });

  app.get('/sitemap.xml', async (req, reply) => {
    const cat = loadCatalog(app.db, req.ctx.now, req.ctx.demo);
    const o = app.cfg.publicOrigin;
    const urls: { loc: string; lastmod?: string }[] = [{ loc: `${o}/` }, { loc: `${o}/firsatlar` }];
    for (const c of cat.categories) if (cat.stores.some((s) => s.categories.includes(c.id))) urls.push({ loc: `${o}/kategori/${c.id}` });
    for (const s of cat.stores) urls.push({ loc: `${o}/magaza/${s.id}`, lastmod: s.updatedAt.slice(0, 10) });
    for (const d of cat.deals) urls.push({ loc: `${o}/firsat/${d.slug}` });
    const alt = (u: string) => `<xhtml:link rel="alternate" hreflang="tr" href="${u}"/><xhtml:link rel="alternate" hreflang="en" href="${u}${u.includes('?') ? '&' : '?'}lang=en"/>`;
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.map((u) => `<url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}${alt(u.loc)}</url>`).join('\n')}\n</urlset>\n`;
    return reply.type('application/xml; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(body);
  });

  // Android TWA alan adı doğrulaması (yalnızca yapılandırıldıysa)
  app.get('/.well-known/assetlinks.json', async (req, reply) => {
    if (!app.cfg.androidPackage || !app.cfg.androidCertSha256.length) return reply.code(404).send([]);
    return reply.header('Cache-Control', 'public, max-age=3600').send([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: app.cfg.androidPackage, sha256_cert_fingerprints: app.cfg.androidCertSha256 },
    }]);
  });
}
