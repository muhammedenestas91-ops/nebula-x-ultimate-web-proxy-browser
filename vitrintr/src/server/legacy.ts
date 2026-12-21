import type { Db } from './db.ts';
import type { StoreContent, TermValues, PaymentCode } from '../shared/types.ts';
import { PAYMENT_CODES } from '../shared/types.ts';
import { storeSchema, problems, slugSchema } from '../shared/schema.ts';

export interface LegacyStore {
  id: string; name: string; domain: string; url: string; searchUrl: string; category: string; photo: string; desc: { tr: string; en: string }; tags: string[];
  delivery: { tr: string; en: string }; installments: { tr: string; en: string }; returns: { tr: string; en: string };
  brandColor: string; freeShippingLimit?: { amount: number }; paymentMethods?: string[]; active: boolean; [k: string]: unknown;
}
export interface LegacyFile { schema: string; categories: { id: string; tr: string; en: string; photo?: string; kw?: string; visible?: boolean }[]; stores: LegacyStore[]; demoDeals: any[] }

/**
 * v3.2 metinlerinden editöre ÖNERİ çıkarır. Sonuç hiçbir zaman doğrulanmış sayılmaz; belirsiz metin öneri üretmez.
 */
export function suggestTerms(s: LegacyStore): Partial<TermValues> {
  const out: Partial<TermValues> = {};
  const d = s.delivery?.tr ?? '', range = d.match(/(\d+)(?:-(\d+))? Gün/), same = /aynı gün/i.test(d);
  if (range || same) out.delivery = { min: range ? Number(range[1]) : null, max: range ? Number(range[2] ?? range[1]) : null, unit: 'unknown', sameDay: same ? 'yes' : 'unknown' };
  const amount = s.freeShippingLimit?.amount;
  if (typeof amount === 'number') out.shipping = amount === 0 ? { kind: 'free' } : { kind: 'threshold', amount: amount * 100, basis: 'unknown' };
  const r = s.returns?.tr?.match(/^(\d+) Gün$/); if (r) out.returns = { days: Number(r[1]) };
  const i = s.installments?.tr?.match(/^(\d+) Taksit$/); if (i) out.installments = { max: Number(i[1]) }; else if (s.installments?.tr === 'Tek Çekim') out.installments = { max: 1 };
  const accepted = (s.paymentMethods ?? []).filter((p): p is PaymentCode => (PAYMENT_CODES as readonly string[]).includes(p));
  if (accepted.length) out.payments = { accepted, notAccepted: [] };
  return out;
}

export function legacyContent(s: LegacyStore): StoreContent {
  return { name: s.name, url: s.url, searchUrl: s.searchUrl ?? '', categories: [s.category], desc: { tr: s.desc?.tr ?? '', en: s.desc?.en ?? '' }, tags: s.tags ?? [], brandColor: s.brandColor ?? '#4B5563', photo: s.photo ?? '', placement: 'none', terms: {} };
}

export interface ImportReport { categories: { source: number; created: number; existing: number }; stores: { source: number; created: number; existing: number; rejected: number }; issues: { record: string; problem: string }[]; published: number }

/** Tekrar çalıştırılabilir: var olan kayda dokunmaz, böylece editör düzenlemeleri ezilmez. */
export function importLegacy(db: Db, file: LegacyFile, now: number): ImportReport {
  if (file.schema !== 'vitrintr-legacy-1') throw new Error('Tanınmayan geçiş dosyası.');
  const rep: ImportReport = { categories: { source: file.categories.length, created: 0, existing: 0 }, stores: { source: file.stores.length, created: 0, existing: 0, rejected: 0 }, issues: [], published: 0 };
  const issue = (record: string, problem: string) => {
    rep.issues.push({ record, problem });
    db.run('INSERT OR IGNORE INTO import_issue (at, source, record, problem) VALUES (?,?,?,?)', now, file.schema, record, problem);
  };
  db.tx(() => {
    file.categories.forEach((c, i) => {
      if (!slugSchema.safeParse(c.id).success || !c.tr || !c.en) return issue(`kategori:${c.id}`, 'Kimlik veya ad geçersiz');
      const n = db.run('INSERT OR IGNORE INTO category (id, slug, name_tr, name_en, keywords, visible, sort, photo) VALUES (?,?,?,?,?,?,?,?)', c.id, c.id, c.tr, c.en, c.kw ?? '', c.visible === false ? 0 : 1, i, c.photo ?? '');
      rep.categories[n ? 'created' : 'existing']++;
    });
    const cats = new Set(db.all('SELECT id FROM category').map((r) => r.id)), seen = new Set<string>(), urls = new Map<string, string>();
    for (const s of file.stores) {
      const reject = (why: string) => { rep.stores.rejected++; issue(`mağaza:${s.id}`, why); };
      if (!slugSchema.safeParse(s.id).success) { reject('Kimlik geçersiz'); continue; }
      if (seen.has(s.id)) { reject('Yinelenen kimlik'); continue; }
      seen.add(s.id);
      if (!cats.has(s.category)) { reject(`Kategori bulunamadı: ${s.category}`); continue; }
      const p = storeSchema.safeParse(legacyContent(s));
      if (!p.success) { reject(problems(p.error).map((x) => `${x.field}: ${x.message}`).join('; ')); continue; }
      if (urls.has(s.url)) issue(`mağaza:${s.id}`, `Adres ${urls.get(s.url)} ile aynı`); else urls.set(s.url, s.id);
      const c = p.data;
      const n = db.run(`INSERT OR IGNORE INTO store (id, slug, name, url, search_url, desc_tr, desc_en, tags, brand_color, photo, status, updated_at, legacy) VALUES (?,?,?,?,?,?,?,?,?,?,'review',?,?)`,
        s.id, s.id, c.name, c.url, c.searchUrl, c.desc.tr, c.desc.en, JSON.stringify(c.tags), c.brandColor, c.photo, now, JSON.stringify(s));
      if (!n) { rep.stores.existing++; continue; }
      db.run('INSERT INTO store_category (store_id, category_id, sort) VALUES (?,?,0)', s.id, s.category);
      rep.stores.created++;
    }
  });
  rep.published = db.get("SELECT count(*) n FROM store WHERE status = 'published'")!.n;
  return rep;
}
