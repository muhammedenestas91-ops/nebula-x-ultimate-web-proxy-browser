// Yöneticinin değiştirebildiği site metinleri ve anahtarlar.
import type { Db } from './db.ts';
import type { SiteSettings } from '../shared/types.ts';

export const SITE_DEFAULTS: SiteSettings = {
  showAnnouncement: true, maintenanceMode: false, photos: true, contactEmail: '',
  announcementTr: 'Alışveriş siteleri, kampanyalar ve mağaza karşılaştırma tek platformda!', announcementEn: 'Online stores, deals and side-by-side comparison in one place!',
  heroTitleTr: 'Aradığın ürünü satan doğru mağazayı anında bul.', heroTitleEn: 'Instantly find the right Turkish store for any product.',
  heroSubTr: 'Alışveriş sitelerini kategorilere göre keşfet, karşılaştır, yorumları incele ve tek tıkla mağazaya git.', heroSubEn: 'Explore online stores by category, compare them, read reviews and visit the store in one click.',
};
const MAX: Partial<Record<keyof SiteSettings, number>> = { announcementTr: 200, announcementEn: 200, heroTitleTr: 100, heroTitleEn: 100, heroSubTr: 240, heroSubEn: 240, contactEmail: 120 };

export function loadSite(db: Db): SiteSettings {
  const out: Record<string, unknown> = { ...SITE_DEFAULTS };
  for (const r of db.all('SELECT key, value FROM setting')) if (r.key in out) out[r.key] = JSON.parse(r.value);
  return out as unknown as SiteSettings;
}
/** Hata varsa yazmaz, mesajları döndürür. */
export function saveSite(db: Db, get: (k: string) => string): string[] {
  const issues: string[] = [], next: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(SITE_DEFAULTS)) {
    if (typeof d === 'boolean') { next[k] = get(k) === '1'; continue; }
    const v = get(k), max = MAX[k as keyof SiteSettings]!;
    if (v.length > max) issues.push(`${k}: en çok ${max} karakter.`);
    if (!v && k !== 'contactEmail') issues.push(`${k}: boş bırakılamaz.`);
    if (k === 'contactEmail' && v && !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v)) issues.push('İletişim e-postası geçersiz.');
    next[k] = v;
  }
  if (!issues.length) db.tx(() => { for (const [k, v] of Object.entries(next)) db.run('INSERT INTO setting (key, value) VALUES (?,?) ON CONFLICT DO UPDATE SET value = excluded.value', k, JSON.stringify(v)); });
  return issues;
}
