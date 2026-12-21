// İstemci çekirdeği: önyükleme verisi, API çağrısı, güvenli depolama, bildirimler.
import type { Lang } from '../shared/i18n.ts';
import { t, type MsgKey } from '../shared/i18n.ts';

export interface Boot {
  lang: Lang; serverNow: string; demo: boolean; mode: string;
  user: { id: string; displayName: string; role: string; emailVerified: boolean; historyEnabled: boolean } | null;
  csrf: string | null;
}

export const boot: Boot = JSON.parse(document.getElementById('vt-boot')?.textContent || '{}');
export const L: Lang = boot.lang === 'en' ? 'en' : 'tr';
export const tr = (k: MsgKey) => t(L, k);

/** Sunucu saatine göre "şimdi" (cihaz saati/saat dilimi farkı düzeltilir). */
const skew = new Date(boot.serverNow).getTime() - Date.now();
export const serverNowIso = () => new Date(Date.now() + skew).toISOString();

export class ApiFail extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

export async function api<T = any>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(boot.csrf ? { 'x-csrf-token': boot.csrf } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiFail(0, 'network', L === 'tr' ? 'Bağlantı kurulamadı.' : 'Could not connect.');
  }
  if (res.status === 204) return undefined as T;
  let json: any = null;
  try { json = await res.json(); } catch { /* boş */ }
  if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? 'error', json?.error?.message ?? tr('error_generic'), json?.error?.details);
  return json as T;
}

// ---- Depolama: kapalı/dolu olduğunda sessiz geçmez
let storageWarned = false;
export const store = {
  get<T>(key: string, fallback: T): T {
    try { const v = localStorage.getItem(key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; }
  },
  set(key: string, value: unknown): boolean {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch {
      if (!storageWarned) { storageWarned = true; toast(L === 'tr' ? 'Bu cihazda kayıt yapılamadı (tarayıcı depolaması kapalı veya dolu). Seçimleriniz sayfa kapanınca kaybolabilir.' : 'Could not save on this device (storage disabled or full). Your selections may be lost when the page closes.', true); }
      return false;
    }
  },
  del(key: string) { try { localStorage.removeItem(key); } catch { /* yok */ } },
};

let toastTimer: number | undefined;
export function toast(msg: string, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('toast--error', isError);
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.hidden = true; }, isError ? 7000 : 3500);
  announce(msg);
}

export function announce(msg: string) {
  const live = document.getElementById('live');
  if (!live) return;
  live.textContent = '';
  window.setTimeout(() => { live.textContent = msg; }, 50);
}

export function $(sel: string, root: ParentNode = document) { return root.querySelector(sel) as HTMLElement | null; }
export function $$(sel: string, root: ParentNode = document) { return Array.from(root.querySelectorAll(sel)) as HTMLElement[]; }

/** Güvenli DOM üretimi: metin her zaman textContent ile. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...children: (Node | string | null | undefined)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v); else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c != null) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

/** Anonim olay sayacı: kişisel veri yok; yalnızca olay adı + herkese açık kimlik. */
export function track(event: string, dim = '') {
  try {
    const body = JSON.stringify({ event, dim });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/v1/events', new Blob([body], { type: 'application/json' }));
    else void fetch('/api/v1/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true });
  } catch { /* ölçüm başarısızlığı kullanıcıyı etkilemez */ }
}

export function randomKey(): string {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return 'k_' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
