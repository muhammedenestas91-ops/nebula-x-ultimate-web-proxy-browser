// Editoryal yazma işlemleri: taslak → önizleme → yayın → geri alma. Eşzamanlı düzenleme sürüm numarasıyla korunur.
import type { Db, Row } from './db.ts';
import { toDeal, type Catalog } from './catalog.ts';
import type { Deal, DealContent, DealStatus, Store, StoreContent } from '../shared/types.ts';
import { canTransition, publishProblems } from '../shared/deals.ts';
import { dealSchema, problems, storeSchema, targetOk } from '../shared/schema.ts';
import { fold } from '../shared/search.ts';

export class ContentError extends Error {
  readonly status: number; readonly code: string; readonly issues: { field: string; message: string }[];
  constructor(status: number, code: string, message: string, issues: { field: string; message: string }[] = []) { super(message); this.status = status; this.code = code; this.issues = issues; }
}
const conflict = () => new ContentError(409, 'version_conflict', 'Bu kayıt siz düzenlerken başka biri tarafından değiştirildi. Girdikleriniz aşağıda duruyor; güncel sürümü yeni sekmede açıp karşılaştırın.');
const missing = () => new ContentError(404, 'not_found', 'Kayıt bulunamadı.');
export const slugify = (s: string) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'kayit';

const DEAL_COLS = ['store_id', 'type', 'title_tr', 'title_en', 'summary_tr', 'summary_en', 'code', 'source_url', 'target_url', 'starts_at', 'ends_at', 'open_ended', 'review_at', 'checked_at', 'checked_by', 'method',
  'currency', 'discount_kind', 'discount_value', 'min_basket_state', 'min_basket', 'cap_state', 'cap', 'stackable', 'new_member', 'app_only', 'bank', 'membership', 'scope_tr', 'scope_en', 'exclusions_tr', 'exclusions_en'];
const dealVals = (d: DealContent) => [d.storeId, d.type, d.title.tr, d.title.en, d.summary.tr, d.summary.en, d.code, d.sourceUrl, d.targetUrl, d.startsAt, d.endsAt, d.openEnded ? 1 : 0, d.reviewAt, d.checkedAt, d.checkedBy, d.method,
  d.currency, d.discountKind, d.discountValue, d.minBasketState, d.minBasket, d.capState, d.cap, d.stackable, d.newMember, d.appOnly, d.bank, d.membership, d.scope.tr, d.scope.en, d.exclusions.tr, d.exclusions.en];

export function storeContent(s: Store): StoreContent {
  const { name, url, searchUrl, categories, desc, tags, brandColor, photo, placement, terms } = s;
  return { name, url, searchUrl, categories, desc, tags, brandColor, photo, placement, terms };
}
export function dealContent(d: Deal): DealContent { const { id: _i, slug: _s, status: _t, version: _v, updatedAt: _u, ...c } = d; return c; }

export class Content {
  #db: Db; #cat: Catalog;
  constructor(db: Db, cat: Catalog) { this.#db = db; this.#cat = cat; }

  audit(actor: string, action: string, target: string, result: 'ok' | 'denied' | 'failed' = 'ok', detail = '') {
    this.#db.run('INSERT INTO audit_log (at, actor, action, target, result, detail) VALUES (?,?,?,?,?,?)', this.#cat.now, actor, action, target, result, detail.slice(0, 300));
  }
  draft(entity: 'store' | 'deal', id: string): Row | undefined {
    const r = this.#db.get('SELECT * FROM content_draft WHERE entity = ? AND entity_id = ?', entity, id);
    return r && { ...r, data: JSON.parse(r.data) };
  }
  revisions(entity: 'store' | 'deal', id: string): Row[] { return this.#db.all('SELECT * FROM content_revision WHERE entity = ? AND entity_id = ? ORDER BY id DESC LIMIT 50', entity, id); }

  #revision(entity: 'store' | 'deal', id: string, data: unknown, status: string, action: string, actor: string) {
    this.#db.run('INSERT INTO content_revision (entity, entity_id, data, status, action, actor, at) VALUES (?,?,?,?,?,?,?)', entity, id, JSON.stringify(data), status, action, actor, this.#cat.now);
  }
  #bump(table: 'store' | 'deal', id: string, version: number) {
    if (!this.#db.run(`UPDATE ${table} SET version = version + 1, updated_at = ? WHERE id = ? AND version = ?`, this.#cat.now, id, version)) throw conflict();
  }
  #saveDraft(entity: 'store' | 'deal', id: string, data: unknown, actor: string) {
    this.#db.run('INSERT INTO content_draft (entity, entity_id, data, updated_by, updated_at) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
      entity, id, JSON.stringify(data), actor, this.#cat.now);
  }
  #inBatch = false;
  #do<T>(fn: () => T): T { try { return this.#inBatch ? fn() : this.#db.tx(fn); } finally { this.#cat.invalidate(); } }
  /** Birden çok işlemi tek veritabanı işleminde yapar: biri başarısızsa hiçbiri uygulanmaz. */
  batch(fn: () => void) { this.#do(() => { this.#inBatch = true; try { fn(); } finally { this.#inBatch = false; } }); }

  parseStore(input: unknown): StoreContent {
    const r = storeSchema.safeParse(input);
    if (!r.success) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', problems(r.error));
    const known = new Set(this.#cat.data.categories.map((c) => c.id));
    const bad = r.data.categories.filter((c) => !known.has(c));
    if (bad.length) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', [{ field: 'categories', message: `Bilinmeyen kategori: ${bad.join(', ')}` }]);
    return r.data as StoreContent;
  }
  parseDeal(input: unknown): DealContent {
    const r = dealSchema.safeParse(input);
    if (!r.success) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', problems(r.error));
    const store = this.#cat.store(r.data.storeId);
    if (!store) throw new ContentError(422, 'invalid', 'Mağaza bulunamadı.', [{ field: 'storeId', message: 'Mağaza bulunamadı.' }]);
    if (!targetOk(r.data.targetUrl, store.url)) throw new ContentError(422, 'invalid', 'Hedef adres mağazaya ait değil.', [{ field: 'targetUrl', message: `Hedef, ${store.domain} alan adında olmalı.` }]);
    return r.data;
  }

  writeStore(id: string, c: StoreContent) {
    this.#db.run('UPDATE store SET name=?, url=?, search_url=?, desc_tr=?, desc_en=?, tags=?, brand_color=?, photo=?, placement=? WHERE id=?', c.name, c.url, c.searchUrl, c.desc.tr, c.desc.en, JSON.stringify(c.tags), c.brandColor, c.photo, c.placement, id);
    this.#db.run('DELETE FROM store_category WHERE store_id = ?', id);
    c.categories.forEach((k, i) => this.#db.run('INSERT INTO store_category (store_id, category_id, sort) VALUES (?,?,?)', id, k, i));
    this.#db.run('DELETE FROM store_term WHERE store_id = ?', id);
    for (const [f, t] of Object.entries(c.terms)) if (t) {
      this.#db.run('INSERT INTO store_term (store_id, field, value, source_url, checked_by, checked_at, recheck_at, note_tr, note_en) VALUES (?,?,?,?,?,?,?,?,?)', id, f, JSON.stringify(t.value), t.sourceUrl, t.checkedBy, t.checkedAt, t.recheckAt, t.note.tr, t.note.en);
    }
  }
  #writeDeal(id: string, d: DealContent) { this.#db.run(`UPDATE deal SET ${DEAL_COLS.map((c) => `${c}=?`).join(', ')} WHERE id = ?`, ...dealVals(d), id); }

  #freeId(table: 'store' | 'deal', base: string) {
    let id = base, n = 2;
    while (this.#db.get(`SELECT 1 FROM ${table} WHERE id = ? OR slug = ?`, id, id)) id = `${base.slice(0, 75)}-${n++}`;
    return id;
  }
  createStore(input: unknown, actor: string, wantedId?: string): string {
    const c = this.parseStore(input);
    const host = new URL(c.url).hostname;
    const twin = [...this.#cat.data.stores.values()].find((s) => s.url.replace(/\/$/, '') === c.url.replace(/\/$/, ''));
    if (twin) throw new ContentError(409, 'duplicate', `Bu adres zaten kayıtlı: ${twin.name} (${host})`);
    return this.#do(() => {
      const id = this.#freeId('store', wantedId ?? slugify(c.name));
      this.#db.run('INSERT INTO store (id, slug, name, url, updated_at) VALUES (?,?,?,?,?)', id, id, c.name, c.url, this.#cat.now);
      this.writeStore(id, c);
      this.#revision('store', id, c, 'review', 'create', actor);
      this.audit(actor, 'store.create', id);
      return id;
    });
  }
  /** Yayındaki kayıtta değişiklik taslakta bekler; yayında olmayan kayıtta doğrudan yazılır. */
  saveStore(id: string, input: unknown, version: number, actor: string) {
    const s = this.#cat.store(id); if (!s) throw missing();
    const c = this.parseStore(input);
    this.#do(() => {
      this.#bump('store', id, version);
      if (s.status === 'published') this.#saveDraft('store', id, c, actor); else this.writeStore(id, c);
      this.#revision('store', id, c, s.status, 'save', actor);
      this.audit(actor, 'store.save', id);
    });
  }
  publishStore(id: string, version: number, actor: string) {
    const s = this.#cat.store(id); if (!s) throw missing();
    const c = this.parseStore(this.draft('store', id)?.data ?? storeContent(s));
    if (!c.terms.address) throw new ContentError(422, 'not_ready', 'Yayınlamadan önce resmî mağaza adresini kontrol edip kaynağıyla işaretleyin.', [{ field: 'terms.address', message: 'Resmî adres kontrolü gerekli.' }]);
    if (c.terms.address.recheckAt <= this.#cat.now) throw new ContentError(422, 'not_ready', 'Adres kontrolünün süresi geçmiş; yeniden kontrol edin.');
    this.#do(() => {
      this.#bump('store', id, version);
      this.writeStore(id, c);
      this.#db.run("UPDATE store SET status = 'published' WHERE id = ?", id);
      this.#db.run("DELETE FROM content_draft WHERE entity = 'store' AND entity_id = ?", id);
      this.#revision('store', id, c, 'published', 'publish', actor);
      this.audit(actor, 'store.publish', id);
    });
  }
  setStoreStatus(id: string, status: 'review' | 'archived', version: number, actor: string) {
    const s = this.#cat.store(id); if (!s) throw missing();
    this.#do(() => {
      this.#bump('store', id, version);
      this.#db.run('UPDATE store SET status = ? WHERE id = ?', status, id);
      this.#revision('store', id, storeContent(s), status, status === 'archived' ? 'archive' : 'unpublish', actor);
      this.audit(actor, `store.${status}`, id);
    });
  }

  createDeal(input: unknown, actor: string, wantedId?: string): string {
    const d = this.parseDeal(input);
    return this.#do(() => {
      const id = this.#freeId('deal', wantedId ?? slugify(`${d.storeId}-${d.title.tr}`).slice(0, 70).replace(/-+$/, ''));
      this.#db.run(`INSERT INTO deal (id, slug, updated_at, ${DEAL_COLS.join(', ')}) VALUES (${'?,'.repeat(DEAL_COLS.length + 2)}?)`, id, id, this.#cat.now, ...dealVals(d));
      this.#revision('deal', id, d, 'draft', 'create', actor);
      this.audit(actor, 'deal.create', id);
      return id;
    });
  }
  deal(id: string): Deal { const r = this.#db.get('SELECT * FROM deal WHERE id = ?', id); if (!r) throw missing(); return toDeal(r); }
  saveDeal(id: string, input: unknown, version: number, actor: string) {
    const cur = this.deal(id), d = this.parseDeal(input);
    if (cur.status !== 'approved' && cur.status !== 'draft' && cur.status !== 'rejected' && d.type === 'coupon' && !d.code) throw new ContentError(422, 'invalid', 'Kodlu kuponda kod gerekli.', [{ field: 'code', message: 'Kod gerekli.' }]);
    this.#do(() => {
      this.#bump('deal', id, version);
      if (cur.status === 'approved') this.#saveDraft('deal', id, d, actor); else this.#writeDeal(id, d);
      this.#revision('deal', id, d, cur.status, 'save', actor);
      this.audit(actor, 'deal.save', id);
    });
  }
  /** Onaylı kampanyada to='approved' bekleyen taslağı yayına alır. */
  transitionDeal(id: string, to: DealStatus, version: number, actor: string) {
    const cur = this.deal(id);
    const draft = cur.status === 'approved' && to === 'approved' ? this.draft('deal', id) : undefined;
    if (!draft && !canTransition(cur.status, to)) throw new ContentError(422, 'bad_transition', `Bu geçiş yapılamaz: ${cur.status} → ${to}`);
    const next: Deal = draft ? { ...cur, ...this.parseDeal(draft.data) } : cur;
    if (to === 'approved') {
      const p = publishProblems(next, this.#cat.storeStatus(next.storeId), this.#cat.now);
      if (p.length) throw new ContentError(422, 'not_ready', 'Kampanya yayına hazır değil.', p.map((message) => ({ field: '', message })));
    } else if (to === 'in_review' && next.type === 'coupon' && !next.code) throw new ContentError(422, 'not_ready', 'Kodlu kuponda kod gerekli.');
    this.#do(() => {
      this.#bump('deal', id, version);
      if (draft) { this.#writeDeal(id, dealContent(next)); this.#db.run("DELETE FROM content_draft WHERE entity = 'deal' AND entity_id = ?", id); }
      this.#db.run('UPDATE deal SET status = ? WHERE id = ?', to, id);
      this.#revision('deal', id, dealContent(next), to, 'status', actor);
      this.audit(actor, `deal.${to}`, id);
    });
  }
  discardDraft(entity: 'store' | 'deal', id: string, version: number, actor: string) {
    this.#do(() => { this.#bump(entity, id, version); this.#db.run('DELETE FROM content_draft WHERE entity = ? AND entity_id = ?', entity, id); this.audit(actor, `${entity}.discard_draft`, id); });
  }
  /** Eski sürümü yeni bir kayıt/taslak olarak geri yükler; geçmiş silinmez. */
  restore(entity: 'store' | 'deal', id: string, revision: number, version: number, actor: string) {
    const r = this.#db.get('SELECT data FROM content_revision WHERE id = ? AND entity = ? AND entity_id = ?', revision, entity, id);
    if (!r) throw missing();
    if (entity === 'store') this.saveStore(id, JSON.parse(r.data), version, actor); else this.saveDeal(id, JSON.parse(r.data), version, actor);
  }
}
