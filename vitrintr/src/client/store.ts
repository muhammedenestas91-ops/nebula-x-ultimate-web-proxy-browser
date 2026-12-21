// Cihazdaki tercihler. Yazma başarısız olursa çağıran bilir ve kullanıcıya söyler.
const P = 'vitrintr:';
export interface Mini { id: string; name: string; slug?: string }
export function read<T>(key: string, fallback: T): T { try { const v = localStorage.getItem(P + key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; } }
export function write(key: string, value: unknown): boolean { try { localStorage.setItem(P + key, JSON.stringify(value)); return true; } catch { return false; } }
export function drop(key: string) { try { localStorage.removeItem(P + key); } catch { /* yok */ } }
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[a-z0-9-]{1,80}$/.test(x)))] : []);

/**
 * v2.1/v3 tarayıcı verisinden yalnızca tercihleri taşır. Eski kullanıcı, parola özeti, oturum ve rol okunmaz;
 * favori kimlikleri dışında hesap bilgisi alınmaz. Tekrar çalışınca ek kayıt üretmez.
 */
export function migrateLegacy(): { lang: string | null } | null {
  try {
    if (localStorage.getItem(`${P}migrated`)) return null;
    const old = (k: string) => { for (const p of ['vitrintr_v3_', 'vitrintr_v2_1_']) { const v = localStorage.getItem(p + k); if (v != null) try { return JSON.parse(v) as unknown; } catch { return null; } } return null; };
    const users = old('users'), session = old('session');
    const fav = Array.isArray(users) ? ids((users.find((u) => u && u.id === session) as { favorites?: unknown } | undefined)?.favorites) : [];
    const theme = old('theme'), lang = old('lang');
    if ((theme === 'dark' || theme === 'light') && localStorage.getItem(`${P}theme`) == null) localStorage.setItem(`${P}theme`, theme);
    write('favs', ids([...read<string[]>('favs', []), ...fav]));
    if (!read<Mini[]>('compare', []).length) write('compare', ids(old('compareIds')).slice(0, 4).map((id) => ({ id, name: id })));
    if (!read<Mini[]>('recent', []).length) write('recent', ids(old('recentlyViewed')).slice(0, 8).map((id) => ({ id, slug: id, name: id })));
    localStorage.setItem(`${P}migrated`, '1');
    return { lang: lang === 'en' ? 'en' : null };
  } catch { return null; }
}
export const legacyKeys = () => { try { return Object.keys(localStorage).filter((k) => /^vitrintr_v(3|2_1)_/.test(k)); } catch { return []; } };
