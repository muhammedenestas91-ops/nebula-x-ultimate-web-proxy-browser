export function httpsUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname.includes('.') ? u : null;
  } catch { return null; }
}
export const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');
/** Hedef, mağazanın alan adında veya onun alt alan adında olmalı. */
export function onDomain(raw: string, storeUrl: string): boolean {
  const u = httpsUrl(raw), s = httpsUrl(storeUrl);
  if (!u || !s) return false;
  const host = bareHost(u.hostname), base = bareHost(s.hostname);
  return host === base || host.endsWith(`.${base}`);
}
export const validSearchTemplate = (tpl: string, storeUrl: string) => tpl.split('{q}').length === 2 && onDomain(tpl.replace('{q}', 'x'), storeUrl);
export const fillSearch = (tpl: string, q: string) => tpl.replace('{q}', () => encodeURIComponent(q.trim().slice(0, 120)));

export const PRICE_ENGINES = [
  { id: 'akakce', name: 'Akakçe', url: 'https://www.akakce.com/arama/?q={q}' },
  { id: 'cimri', name: 'Cimri', url: 'https://www.cimri.com/arama?q={q}' },
  { id: 'epey', name: 'Epey', url: 'https://www.epey.com/ara/?ara={q}' },
] as const;
