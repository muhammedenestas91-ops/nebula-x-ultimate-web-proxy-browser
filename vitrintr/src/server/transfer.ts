import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Catalog } from './catalog.ts';
import type { Content } from './content.ts';
import { ContentError, dealContent, storeContent } from './content.ts';
import { dealSchema, problems, slugSchema, storeSchema } from '../shared/schema.ts';

const SCHEMA = 'vitrintr-catalog-4';
export const catalogFile = z.strictObject({
  schema: z.literal(SCHEMA), exportedAt: z.string().max(40).optional(),
  categories: z.array(z.strictObject({ id: slugSchema, name: z.strictObject({ tr: z.string(), en: z.string() }) })).max(200).optional(),
  stores: z.array(z.strictObject({ id: slugSchema, content: storeSchema })).max(12_000), deals: z.array(z.strictObject({ id: slugSchema, content: dealSchema })).max(20_000),
});
export const exportCatalog = (cat: Catalog) => ({
  schema: SCHEMA, exportedAt: new Date(cat.now).toISOString(), categories: cat.data.categories.map((c) => ({ id: c.id, name: c.name })),
  stores: [...cat.data.stores.values()].map((s) => ({ id: s.id, content: storeContent(s) })), deals: cat.data.deals.map((d) => ({ id: d.id, content: dealContent(d) })),
});
export function previewImport(json: string, cat: Catalog) {
  if (json.length > 2_000_000) throw new ContentError(413, 'too_large', 'Dosya 2 MB sınırını aşıyor.');
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new ContentError(422, 'invalid', 'Geçerli bir JSON değil.'); }
  const r = catalogFile.safeParse(raw);
  if (!r.success) throw new ContentError(422, 'invalid', 'Dosya şemaya uymuyor.', problems(r.error).slice(0, 30));
  const f = r.data, cats = new Set(cat.data.categories.map((c) => c.id)), ids = new Set<string>(), issues: { field: string; message: string }[] = [];
  for (const s of f.stores) {
    if (ids.has(s.id)) issues.push({ field: s.id, message: 'Yinelenen kimlik' });
    ids.add(s.id);
    for (const c of s.content.categories) if (!cats.has(c)) issues.push({ field: s.id, message: `Kategori yok: ${c}` });
  }
  const dealIds = new Set<string>();
  for (const d of f.deals) {
    if (dealIds.has(d.id)) issues.push({ field: d.id, message: 'Yinelenen kimlik' });
    dealIds.add(d.id);
    if (!cat.store(d.content.storeId)) issues.push({ field: d.id, message: `Mağaza yok: ${d.content.storeId}. Önce mağazayı aktarın.` });
  }
  if (issues.length) throw new ContentError(422, 'invalid', 'İlişkiler tutarsız; hiçbir kayıt aktarılmadı.', issues.slice(0, 50));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const deals = new Map(cat.data.deals.map((d) => [d.id, d]));
  const rows = [
    ...f.stores.flatMap((s) => { const e = cat.store(s.id); return !e ? [{ id: s.id, what: 'yeni mağaza (incelemeye)' }] : same(storeSchema.parse(storeContent(e)), s.content) ? [] : [{ id: s.id, what: e.status === 'published' ? 'mağaza değişikliği (taslağa)' : 'mağaza değişikliği' }]; }),
    ...f.deals.flatMap((d) => { const e = deals.get(d.id); return !e ? [{ id: d.id, what: 'yeni kampanya (taslak)' }] : same(dealSchema.parse(dealContent(e)), d.content) ? [] : [{ id: d.id, what: 'kampanya değişikliği' }]; }),
  ];
  const state = rows.map((r) => `${r.id}:${cat.store(r.id)?.version ?? deals.get(r.id)?.version ?? 0}`).join();
  return { file: f, rows, token: createHash('sha256').update(json).update(state).digest('hex') };
}
export function applyImport(p: ReturnType<typeof previewImport>, cat: Catalog, content: Content, actor: string) {
  const touched = new Set(p.rows.map((r) => r.id));
  content.batch(() => {
    for (const s of p.file.stores) if (touched.has(s.id)) { const e = cat.store(s.id); if (e) content.saveStore(s.id, s.content, e.version, actor); else content.createStore(s.content, actor, s.id); }
    for (const d of p.file.deals) if (touched.has(d.id)) { const e = cat.data.deals.find((x) => x.id === d.id); if (e) content.saveDeal(d.id, d.content, e.version, actor); else content.createDeal(d.content, actor, d.id); }
    content.audit(actor, 'catalog.import', `${touched.size} kayıt`);
  });
}
