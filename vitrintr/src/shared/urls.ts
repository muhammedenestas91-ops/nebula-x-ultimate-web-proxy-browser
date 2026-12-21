// Bağlantı doğrulama kuralları: standart URL ayrıştırıcısı kullanılır.

export function hostOf(u: string): string | null {
  try { return new URL(u).hostname.toLowerCase(); } catch { return null; }
}

/** Kayıtlı alan adının kendisi veya alt alan adı mı? ("www.trendyol.com" ↔ "trendyol.com") */
export function sameSite(host: string, officialDomain: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, '');
  const d = officialDomain.toLowerCase().replace(/^www\./, '');
  return h === d || h.endsWith(`.${d}`);
}

/** Mağaza ana adresi: yalnızca https, kullanıcı adı/parola yok, port yok. */
export function validateStoreUrl(raw: string): { ok: true; url: string; domain: string } | { ok: false; error: string } {
  let u: URL;
  try { u = new URL(String(raw).trim()); } catch { return { ok: false, error: 'invalid_url' }; }
  if (u.protocol !== 'https:') return { ok: false, error: 'https_required' };
  if (u.username || u.password) return { ok: false, error: 'credentials_not_allowed' };
  if (u.port) return { ok: false, error: 'port_not_allowed' };
  if (!u.hostname.includes('.')) return { ok: false, error: 'invalid_host' };
  return { ok: true, url: u.origin + (u.pathname === '/' ? '' : u.pathname), domain: u.hostname.toLowerCase() };
}

/** Arama şablonu: https, mağazanın alan adında ve tam olarak bir {q} yer tutucusu. */
export function validateSearchTemplate(raw: string, officialDomain: string): { ok: true; template: string } | { ok: false; error: string } {
  const t = String(raw).trim();
  if ((t.match(/\{q\}/g) || []).length !== 1) return { ok: false, error: 'placeholder_required' };
  const probe = t.replace('{q}', 'test');
  let u: URL;
  try { u = new URL(probe); } catch { return { ok: false, error: 'invalid_url' }; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return { ok: false, error: 'https_required' };
  if (!sameSite(u.hostname, officialDomain)) return { ok: false, error: 'domain_mismatch' };
  return { ok: true, template: t };
}

/** Kampanya hedefi: https ve mağazanın alan adında (veya onaylı ortak alan adlarında). */
export function validateDealTarget(raw: string, officialDomain: string, approvedPartners: string[] = []): { ok: true; url: string } | { ok: false; error: string } {
  let u: URL;
  try { u = new URL(String(raw).trim()); } catch { return { ok: false, error: 'invalid_url' }; }
  if (u.protocol !== 'https:' || u.username || u.password) return { ok: false, error: 'https_required' };
  const ok = sameSite(u.hostname, officialDomain) || approvedPartners.some((p) => sameSite(u.hostname, p));
  if (!ok) return { ok: false, error: 'domain_mismatch' };
  return { ok: true, url: u.toString() };
}

/** Kaynak bağlantısı: https yeterli (resmî duyuru, yardım sayfası vb.). */
export function validateSourceUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  let u: URL;
  try { u = new URL(String(raw).trim()); } catch { return { ok: false, error: 'invalid_url' }; }
  if (u.protocol !== 'https:' || u.username || u.password) return { ok: false, error: 'https_required' };
  return { ok: true, url: u.toString() };
}

/** Arama sorgusunu şablona güvenle yerleştirir. */
export function buildSearchUrl(template: string, query: string): string {
  return template.replace('{q}', encodeURIComponent(query.trim()));
}

/** Marka rengi: yalnızca #RRGGBB. */
export function safeHex(c: string | null | undefined): string | null {
  return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toUpperCase() : null;
}

/** Fiyat arama motorları: dış arama seçenekleri (fiyat karşılaştırması iddiası yok, yalnızca yönlendirme). */
export const EXTERNAL_SEARCH_ENGINES = [
  { id: 'akakce', name: 'Akakçe', domain: 'www.akakce.com', template: 'https://www.akakce.com/arama/?q={q}' },
  { id: 'cimri', name: 'Cimri', domain: 'www.cimri.com', template: 'https://www.cimri.com/arama?q={q}' },
  { id: 'epey', name: 'Epey', domain: 'www.epey.com', template: 'https://www.epey.com/ara/?ara={q}' },
] as const;
