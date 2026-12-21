// Özgün arayüz (src/web/app.js) ile hesap/form sayfalarının (main.ts) ortak sunucu bağlantısı.
import { drop, read } from './store.ts';

export const isEn = () => document.documentElement.lang === 'en';
export const L = (tr: string, en: string) => (isEn() ? en : tr);

export class ApiError extends Error { readonly status: number; readonly code: string; constructor(status: number, code: string, m: string) { super(m); this.status = status; this.code = code; } }
export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(url, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: AbortSignal.timeout(15_000) }); }
  catch { throw new ApiError(0, 'network', L('Bağlantı kurulamadı. Girdikleriniz duruyor; yeniden deneyin.', 'Could not connect. Your input is kept; try again.')); }
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) {
    const e = j?.error, issue = e?.issues?.[0]?.message;
    const text = isEn() ? '' : [e?.message, issue].filter(Boolean).join(' ');
    throw new ApiError(r.status, e?.code ?? j?.code ?? '', r.status === 429 ? L('Çok fazla deneme. Biraz sonra yeniden deneyin.', 'Too many attempts. Try again later.') : text || L('İşlem tamamlanamadı.', 'The request could not be completed.'));
  }
  return j as T;
}
/** Kişi bilgisi veya arama metni gitmez; yalnızca olay adı ve mağaza kimliği. */
export const track = (name: string, storeId?: string) => { try { navigator.sendBeacon('/api/v1/events', new Blob([JSON.stringify({ name, storeId })], { type: 'application/json' })); } catch { /* ölçüm isteğe bağlıdır */ } };

export interface Me {
  signUp: boolean; user: null | { id: string; name: string; email: string; role: string; twoFactorEnabled: boolean; staff: boolean };
  favorites: string[]; votes: Record<string, boolean>; helpful: string[];
  reviews: { id: string; storeId: string; store: string; slug: string; rating: number; body: string; status: string; reason: string; updatedAt: number }[];
}
export const GUEST: Me = { signUp: true, user: null, favorites: [], votes: {}, helpful: [], reviews: [] };

const AUTH_ERRORS: Record<string, [string, string]> = {
  INVALID_EMAIL_OR_PASSWORD: ['E-posta veya şifre hatalı.', 'Wrong email or password.'],
  EMAIL_NOT_VERIFIED: ['E-postanızı doğrulayın. Yeni doğrulama iletisi gönderildi.', 'Verify your email. We sent a new link.'],
  ACCOUNT_SUSPENDED: ['Hesap askıya alınmış. İletişim sayfasından itiraz edebilirsiniz.', 'This account is suspended. You can appeal via the contact page.'],
  INVALID_CODE: ['Kod hatalı veya süresi geçmiş.', 'The code is wrong or expired.'], INVALID_BACKUP_CODE: ['Yedek kod hatalı.', 'Wrong backup code.'],
  INVALID_PASSWORD: ['Şifre hatalı.', 'Wrong password.'], INVALID_TOKEN: ['Bağlantı geçersiz veya süresi dolmuş.', 'The link is invalid or expired.'],
  PASSWORD_TOO_SHORT: ['Şifre en az 10 karakter olmalı.', 'Use at least 10 characters.'],
};
export const auth = async <T = any>(p: string, body: unknown = {}): Promise<T> => {
  try { return await api<T>('POST', `/api/auth/${p}`, body); }
  catch (e) { const x = e as ApiError, m = AUTH_ERRORS[x.code]; throw new ApiError(x.status, x.code, m ? L(...m) : x.message); }
};

/** Girişten sonra bu cihazdaki favorileri hesaba ekler; başarısız olursa cihazda bırakır. */
export async function mergeGuestFavs(): Promise<string | null> {
  const guest = read<string[]>('favs', []);
  if (!guest.length) return null;
  try { await api('POST', '/api/v1/me/favorites/merge', { ids: guest }); drop('favs'); } catch { return null; }
  return L(`Bu cihazdaki ${guest.length} favori hesabınızla birleştirildi.`, `${guest.length} favourites on this device were merged into your account.`);
}
