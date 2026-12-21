// Yönetim işlemleri: her biri yetkiyi çağıran rota kontrol eder; burada iş kuralı, sürüm kontrolü, geçmiş ve denetim.
import { type DB, all, get, run, tx } from '../db.ts';
import { ApiError, conflict, invalid, notFound } from '../errors.ts';
import { audit, type Actor } from '../audit.ts';
import { bumpCatalog, type DealRow, type FactRow, type StoreRow, dealRuleInput } from './catalog.ts';
import { validateDealTarget, validateSearchTemplate, validateStoreUrl, validateSourceUrl, sameSite } from '../../shared/urls.ts';
import { factValueSchemas, type DealInput, type StoreInput, catalogImportSchema } from '../../shared/schemas.ts';
import { slugify } from '../../shared/text.ts';
import { addDays, endExclusiveFromLastDay, istanbulDate, istanbulStartOfDay, lastDayFromEndExclusive } from '../../shared/time.ts';
import { canTransition, dealAvailability, needsAttention, type DealStatus } from '../../shared/deals.ts';
import { FACT_FIELDS, type FactField } from '../../shared/facts.ts';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';

// ---------------- Mağazalar ----------------

function storeSnapshot(db: DB, id: string) {
  const s = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', id);
  if (!s) return null;
  const cats = all<{ category_id: string; is_primary: number }>(db, 'SELECT category_id, is_primary FROM store_categories WHERE store_id = ? ORDER BY is_primary DESC, category_id', id);
  return { ...s, categories: cats.map((c) => c.category_id) };
}

function saveRevision(db: DB, type: 'store' | 'deal' | 'category', id: string, version: number, snapshot: unknown, actor: Actor, nowIso: string, note?: string) {
  run(db, 'INSERT OR REPLACE INTO revisions (entity_type, entity_id, version, snapshot, actor_id, note, created_at) VALUES (?,?,?,?,?,?,?)',
    type, id, version, JSON.stringify(snapshot), actor.id, note ?? null, nowIso);
}

export function adminListStores(db: DB, nowIso: string, opts: { status?: string; q?: string; queue?: string } = {}) {
  const rows = all<StoreRow & { verified: number; unverified: number; stale: number; cats: string | null }>(db, `
    SELECT s.*,
      (SELECT COUNT(*) FROM store_facts f WHERE f.store_id = s.id AND f.superseded_at IS NULL AND f.status = 'verified' AND f.recheck_due > ?) AS verified,
      (SELECT COUNT(*) FROM store_facts f WHERE f.store_id = s.id AND f.superseded_at IS NULL AND f.status <> 'verified') AS unverified,
      (SELECT COUNT(*) FROM store_facts f WHERE f.store_id = s.id AND f.superseded_at IS NULL AND f.status = 'verified' AND f.recheck_due <= ?) AS stale,
      (SELECT group_concat(category_id) FROM store_categories c WHERE c.store_id = s.id) AS cats
    FROM stores s ORDER BY s.name COLLATE NOCASE`, nowIso, nowIso);
  return rows
    .filter((r) => !opts.status || r.status === opts.status)
    .filter((r) => !opts.q || r.name.toLowerCase().includes(opts.q.toLowerCase()) || r.id.includes(opts.q.toLowerCase()))
    .filter((r) => opts.queue !== 'stale' || r.stale > 0)
    .map((r) => ({
      id: r.id, name: r.name, domain: r.official_domain, status: r.status, featured: r.featured, version: r.version, updatedAt: r.updated_at,
      categories: r.cats ? r.cats.split(',') : [], facts: { verified: r.verified, unverified: r.unverified, stale: r.stale }, isDemo: !!r.is_demo,
    }));
}

export function adminGetStore(db: DB, id: string) {
  const s = storeSnapshot(db, id);
  if (!s) throw notFound('Mağaza');
  const facts = all<FactRow>(db, 'SELECT * FROM store_facts WHERE store_id = ? AND superseded_at IS NULL ORDER BY field', id).map(factOut);
  const history = all<FactRow>(db, 'SELECT * FROM store_facts WHERE store_id = ? AND superseded_at IS NOT NULL ORDER BY id DESC LIMIT 50', id).map(factOut);
  const revisions = all<{ version: number; actor_id: string | null; note: string | null; created_at: string }>(db,
    "SELECT version, actor_id, note, created_at FROM revisions WHERE entity_type = 'store' AND entity_id = ? ORDER BY version DESC LIMIT 30", id);
  const deals = all<{ id: string; title_tr: string; status: string; ends_at: string | null; kind: string }>(db, 'SELECT id, title_tr, status, ends_at, kind FROM deals WHERE store_id = ? ORDER BY updated_at DESC', id);
  return {
    store: {
      id: s.id, name: s.name, url: s.url, domain: s.official_domain, searchTemplate: s.search_template, brandColor: s.brand_color,
      descTr: s.desc_tr, descEn: s.desc_en, tags: JSON.parse(s.tags), categories: s.categories, featured: s.featured, status: s.status, version: s.version, isDemo: !!s.is_demo,
    },
    facts, history, revisions, deals,
  };
}

function factOut(f: FactRow) {
  return {
    id: f.id, field: f.field, value: f.value_json ? JSON.parse(f.value_json) : null, rawText: f.raw_text, exceptions: JSON.parse(f.exceptions || '[]'),
    status: f.status, sourceUrl: f.source_url, sourceNote: f.source_note, checkedBy: f.checked_by, checkedAt: f.checked_at, recheckDue: f.recheck_due, createdAt: f.created_at,
  };
}

function checkCategories(db: DB, ids: string[]) {
  const missing = ids.filter((c) => !get(db, 'SELECT 1 FROM categories WHERE id = ?', c));
  if (missing.length) throw invalid({ categories: `unknown:${missing.join(',')}` });
}

export function saveStore(db: DB, actor: Actor, nowIso: string, input: StoreInput, existingId?: string) {
  const u = validateStoreUrl(input.url);
  if (!u.ok) throw invalid({ url: u.error });
  let template: string | null = null;
  if (input.searchTemplate) {
    const t = validateSearchTemplate(input.searchTemplate, u.domain);
    if (!t.ok) throw invalid({ searchTemplate: t.error });
    template = t.template;
  }
  checkCategories(db, input.categories);
  return tx(db, () => {
    if (existingId) {
      const cur = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', existingId);
      if (!cur) throw notFound('Mağaza');
      if (input.version !== cur.version) throw conflict({ version: cur.version });
      const dup = get(db, 'SELECT 1 FROM stores WHERE official_domain = ? AND id <> ?', u.domain, existingId);
      if (dup) throw invalid({ url: 'domain_already_used' });
      const urlChanged = cur.url !== u.url;
      run(db, `UPDATE stores SET name=?, official_domain=?, url=?, search_template=?, brand_color=?, desc_tr=?, desc_en=?, tags=?, featured=?, version=version+1, updated_at=? WHERE id=? AND version=?`,
        input.name, u.domain, u.url, template, input.brandColor ?? null, input.descTr, input.descEn, JSON.stringify(input.tags), input.featured, nowIso, existingId, cur.version);
      run(db, 'DELETE FROM store_categories WHERE store_id = ?', existingId);
      input.categories.forEach((c, i) => run(db, 'INSERT INTO store_categories (store_id, category_id, is_primary) VALUES (?,?,?)', existingId, c, i === 0 ? 1 : 0));
      if (urlChanged) {
        // Resmî adres değişti: eski doğrulama geçersiz; yayındaysa resmî adres yeniden doğrulanmalı
        supersedeFact(db, existingId, 'official_url', nowIso);
        run(db, `INSERT INTO store_facts (store_id, field, value_json, status, source_note, created_at) VALUES (?, 'official_url', ?, 'unverified', 'adres değişti', ?)`, existingId, JSON.stringify({ url: u.url }), nowIso);
      }
      saveRevision(db, 'store', existingId, cur.version + 1, storeSnapshot(db, existingId), actor, nowIso, 'düzenleme');
      audit(db, nowIso, actor, 'store.update', { type: 'store', id: existingId }, 'ok', { version: cur.version + 1, urlChanged });
      bumpCatalog(db);
      return adminGetStore(db, existingId);
    }
    const id = input.id ?? slugify(input.name);
    if (!/^[a-z0-9][a-z0-9-]{1,79}$/.test(id)) throw invalid({ id: 'invalid_id' });
    if (get(db, 'SELECT 1 FROM stores WHERE id = ?', id)) throw invalid({ id: 'id_taken' });
    if (get(db, 'SELECT 1 FROM stores WHERE official_domain = ?', u.domain)) throw invalid({ url: 'domain_already_used' });
    run(db, `INSERT INTO stores (id, name, official_domain, url, search_template, brand_color, desc_tr, desc_en, tags, status, featured, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?, 'draft', ?, ?, ?)`, id, input.name, u.domain, u.url, template, input.brandColor ?? null, input.descTr, input.descEn, JSON.stringify(input.tags), input.featured, nowIso, nowIso);
    input.categories.forEach((c, i) => run(db, 'INSERT INTO store_categories (store_id, category_id, is_primary) VALUES (?,?,?)', id, c, i === 0 ? 1 : 0));
    for (const f of FACT_FIELDS) {
      run(db, 'INSERT INTO store_facts (store_id, field, value_json, status, created_at) VALUES (?,?,?,?,?)', id, f, f === 'official_url' ? JSON.stringify({ url: u.url }) : null, 'unverified', nowIso);
    }
    saveRevision(db, 'store', id, 1, storeSnapshot(db, id), actor, nowIso, 'oluşturma');
    audit(db, nowIso, actor, 'store.create', { type: 'store', id }, 'ok');
    return adminGetStore(db, id);
  });
}

function supersedeFact(db: DB, storeId: string, field: FactField, nowIso: string) {
  run(db, 'UPDATE store_facts SET superseded_at = ? WHERE store_id = ? AND field = ? AND superseded_at IS NULL', nowIso, storeId, field);
}

export function updateFact(db: DB, actor: Actor, nowIso: string, storeId: string, input: {
  field: FactField; value: unknown; status: 'unverified' | 'verified' | 'rejected'; sourceUrl?: string | null; sourceNote?: string | null;
  exceptions: { type: string; tr: string; en: string }[]; recheckDays: number;
}) {
  const store = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', storeId);
  if (!store) throw notFound('Mağaza');
  let value: unknown = null;
  if (input.value != null) {
    const parsed = (factValueSchemas[input.field] as z.ZodType).safeParse(input.value);
    if (!parsed.success) throw invalid({ value: parsed.error.issues.map((i) => `${i.path.join('.')}:${i.message}`) });
    value = parsed.data;
  }
  if (input.status === 'verified') {
    if (value == null) throw invalid({ value: 'value_required_for_verified' });
    if (!input.sourceUrl) throw invalid({ sourceUrl: 'source_required_for_verified' });
    const src = validateSourceUrl(input.sourceUrl);
    if (!src.ok) throw invalid({ sourceUrl: src.error });
    if (input.field === 'official_url') {
      const h = new URL((value as { url: string }).url).hostname;
      if (!sameSite(h, store.official_domain)) throw invalid({ value: 'official_url_domain_mismatch' });
    }
  }
  const prev = get<FactRow>(db, 'SELECT * FROM store_facts WHERE store_id = ? AND field = ? AND superseded_at IS NULL', storeId, input.field);
  return tx(db, () => {
    supersedeFact(db, storeId, input.field, nowIso);
    const verified = input.status === 'verified';
    run(db, `INSERT INTO store_facts (store_id, field, value_json, raw_text, exceptions, status, source_url, source_note, checked_by, checked_at, recheck_due, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      storeId, input.field, value == null ? null : JSON.stringify(value), prev?.raw_text ?? null, JSON.stringify(input.exceptions ?? []), input.status,
      input.sourceUrl ?? null, input.sourceNote ?? null, verified ? actor.id : null, verified ? nowIso : null, verified ? addDays(nowIso, input.recheckDays) : null, nowIso);
    run(db, 'UPDATE stores SET updated_at = ? WHERE id = ?', nowIso, storeId);
    audit(db, nowIso, actor, 'fact.update', { type: 'store', id: storeId }, 'ok', { field: input.field, status: input.status });
    bumpCatalog(db);
    return adminGetStore(db, storeId);
  });
}

export function setStoreStatus(db: DB, actor: Actor, nowIso: string, id: string, status: 'draft' | 'review' | 'published' | 'paused' | 'archived', version: number) {
  return tx(db, () => {
    const cur = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', id);
    if (!cur) throw notFound('Mağaza');
    if (cur.version !== version) throw conflict({ version: cur.version });
    if (status === 'published') {
      const off = get<FactRow>(db, "SELECT * FROM store_facts WHERE store_id = ? AND field = 'official_url' AND superseded_at IS NULL", id);
      if (!off || off.status !== 'verified' || (off.recheck_due && off.recheck_due <= nowIso)) throw new ApiError(422, 'official_url_not_verified', 'Yayından önce resmî mağaza adresi kaynağıyla doğrulanmalı.');
      if (!get(db, 'SELECT 1 FROM store_categories WHERE store_id = ?', id)) throw new ApiError(422, 'category_required', 'En az bir kategori gerekli.');
    }
    run(db, `UPDATE stores SET status = ?, version = version + 1, updated_at = ?, published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END WHERE id = ?`, status, nowIso, status, nowIso, id);
    saveRevision(db, 'store', id, cur.version + 1, storeSnapshot(db, id), actor, nowIso, `durum: ${cur.status} → ${status}`);
    audit(db, nowIso, actor, 'store.status', { type: 'store', id }, 'ok', { from: cur.status, to: status });
    bumpCatalog(db);
    return adminGetStore(db, id);
  });
}

/** Önceki sürüme dön: mağaza alanları ve kategoriler geri yüklenir (koşulların kendi geçmişi ayrıdır). Durum korunur. */
export function rollbackStore(db: DB, actor: Actor, nowIso: string, id: string, toVersion: number, currentVersion: number) {
  return tx(db, () => {
    const cur = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', id);
    if (!cur) throw notFound('Mağaza');
    if (cur.version !== currentVersion) throw conflict({ version: cur.version });
    const rev = get<{ snapshot: string }>(db, "SELECT snapshot FROM revisions WHERE entity_type='store' AND entity_id = ? AND version = ?", id, toVersion);
    if (!rev) throw notFound('Sürüm');
    const s = JSON.parse(rev.snapshot);
    if (!s.official_domain) throw new ApiError(422, 'revision_not_restorable', 'Bu sürüm (içe aktarım anlık görüntüsü) geri yüklenemez.');
    run(db, `UPDATE stores SET name=?, official_domain=?, url=?, search_template=?, brand_color=?, desc_tr=?, desc_en=?, tags=?, featured=?, version=version+1, updated_at=? WHERE id=?`,
      s.name, s.official_domain, s.url, s.search_template, s.brand_color, s.desc_tr, s.desc_en, s.tags, s.featured, nowIso, id);
    if (Array.isArray(s.categories) && s.categories.length) {
      run(db, 'DELETE FROM store_categories WHERE store_id = ?', id);
      s.categories.forEach((c: string, i: number) => { if (get(db, 'SELECT 1 FROM categories WHERE id = ?', c)) run(db, 'INSERT INTO store_categories (store_id, category_id, is_primary) VALUES (?,?,?)', id, c, i === 0 ? 1 : 0); });
    }
    saveRevision(db, 'store', id, cur.version + 1, storeSnapshot(db, id), actor, nowIso, `geri alma → v${toVersion}`);
    audit(db, nowIso, actor, 'store.rollback', { type: 'store', id }, 'ok', { toVersion });
    bumpCatalog(db);
    return adminGetStore(db, id);
  });
}

// ---------------- Kategoriler ----------------

export function adminListCategories(db: DB) {
  return all<any>(db, `SELECT c.*, (SELECT COUNT(*) FROM store_categories sc JOIN stores s ON s.id = sc.store_id WHERE sc.category_id = c.id AND s.status = 'published') AS published_stores,
    (SELECT COUNT(*) FROM store_categories sc WHERE sc.category_id = c.id) AS all_stores FROM categories c ORDER BY sort, name_tr`)
    .map((c) => ({ id: c.id, nameTr: c.name_tr, nameEn: c.name_en, keywords: c.keywords, sort: c.sort, status: c.status, version: c.version, publishedStores: c.published_stores, allStores: c.all_stores }));
}

export function saveCategory(db: DB, actor: Actor, nowIso: string, input: { id?: string; nameTr: string; nameEn: string; keywords: string; sort: number; status: 'published' | 'hidden'; version?: number }, existingId?: string) {
  return tx(db, () => {
    if (existingId) {
      const cur = get<{ version: number }>(db, 'SELECT version FROM categories WHERE id = ?', existingId);
      if (!cur) throw notFound('Kategori');
      if (cur.version !== input.version) throw conflict({ version: cur.version });
      run(db, 'UPDATE categories SET name_tr=?, name_en=?, keywords=?, sort=?, status=?, version=version+1, updated_at=? WHERE id=?', input.nameTr, input.nameEn, input.keywords, input.sort, input.status, nowIso, existingId);
      audit(db, nowIso, actor, 'category.update', { type: 'category', id: existingId }, 'ok');
    } else {
      const id = input.id ?? slugify(input.nameTr);
      if (get(db, 'SELECT 1 FROM categories WHERE id = ?', id)) throw invalid({ id: 'id_taken' });
      run(db, 'INSERT INTO categories (id, name_tr, name_en, keywords, sort, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, input.nameTr, input.nameEn, input.keywords, input.sort, input.status, nowIso, nowIso);
      audit(db, nowIso, actor, 'category.create', { type: 'category', id }, 'ok');
    }
    bumpCatalog(db);
    return adminListCategories(db);
  });
}

// ---------------- Kampanyalar ----------------

function dealOut(db: DB, d: DealRow, nowIso: string) {
  const store = get<{ status: string; name: string }>(db, 'SELECT status, name FROM stores WHERE id = ?', d.store_id);
  const fb = get<{ w: number | null; f: number | null }>(db, 'SELECT SUM(worked) w, SUM(1-worked) f FROM deal_votes WHERE deal_id = ?', d.id) ?? { w: 0, f: 0 };
  return {
    id: d.id, slug: d.slug, storeId: d.store_id, storeName: store?.name ?? '?', kind: d.kind, code: d.code, titleTr: d.title_tr, titleEn: d.title_en, termsTr: d.terms_tr, termsEn: d.terms_en,
    sourceUrl: d.source_url, targetUrl: d.target_url, startDate: d.starts_at ? istanbulDate(new Date(d.starts_at)) : null,
    lastDay: d.ends_at ? lastDayFromEndExclusive(d.ends_at) : null, startsAt: d.starts_at, endsAt: d.ends_at, openEnded: !!d.open_ended,
    reviewDate: d.review_due ? lastDayFromEndExclusive(d.review_due) : null,
    lastCheckedAt: d.last_checked_at, verificationMethod: d.verification_method, minCartKurus: d.min_cart_kurus, maxDiscountKurus: d.max_discount_kurus,
    discountType: d.discount_type, discountValue: d.discount_value, conditions: JSON.parse(d.conditions), status: d.status, version: d.version, isDemo: !!d.is_demo,
    availability: dealAvailability(dealRuleInput(d, store?.status === 'published'), nowIso),
    feedback: { worked: fb.w ?? 0, failed: fb.f ?? 0, attention: needsAttention(fb.w ?? 0, fb.f ?? 0) },
    allowedTransitions: (['draft', 'review', 'scheduled', 'published', 'paused', 'expired', 'rejected'] as DealStatus[]).filter((s) => canTransition(d.status, s)),
  };
}

export function adminListDeals(db: DB, nowIso: string, opts: { status?: string; storeId?: string; queue?: string } = {}) {
  return all<DealRow>(db, 'SELECT * FROM deals ORDER BY updated_at DESC').map((d) => dealOut(db, d, nowIso))
    .filter((d) => !opts.status || d.status === opts.status)
    .filter((d) => !opts.storeId || d.storeId === opts.storeId)
    .filter((d) => opts.queue !== 'attention' || d.feedback.attention || d.availability === 'needs_review');
}

export function adminGetDeal(db: DB, nowIso: string, id: string) {
  const d = get<DealRow>(db, 'SELECT * FROM deals WHERE id = ?', id);
  if (!d) throw notFound('Kampanya');
  return dealOut(db, d, nowIso);
}

function dealColumns(db: DB, input: DealInput, approvedPartners: string[]) {
  const store = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', input.storeId);
  if (!store) throw invalid({ storeId: 'store_not_found' });
  let target = store.url;
  if (input.targetUrl) {
    const t = validateDealTarget(input.targetUrl, store.official_domain, approvedPartners);
    if (!t.ok) throw invalid({ targetUrl: t.error });
    target = t.url;
  }
  return {
    store_id: store.id, kind: input.kind, code: input.kind === 'code' ? input.code!.trim() : null, title_tr: input.titleTr, title_en: input.titleEn, terms_tr: input.termsTr, terms_en: input.termsEn,
    source_url: input.sourceUrl ?? null, target_url: target,
    starts_at: input.startDate ? istanbulStartOfDay(input.startDate) : null,
    ends_at: input.lastDay ? endExclusiveFromLastDay(input.lastDay) : null,
    open_ended: input.openEnded ? 1 : 0,
    review_due: input.reviewDate ? endExclusiveFromLastDay(input.reviewDate) : null,
    verification_method: input.verificationMethod ?? null,
    min_cart_kurus: input.minCartKurus ?? null, max_discount_kurus: input.maxDiscountKurus ?? null,
    discount_type: input.discountType, discount_value: input.discountValue ?? null, conditions: JSON.stringify(input.conditions),
  };
}

export function saveDeal(db: DB, actor: Actor, nowIso: string, input: DealInput, approvedPartners: string[], existingId?: string) {
  const cols = dealColumns(db, input, approvedPartners);
  return tx(db, () => {
    if (existingId) {
      const cur = get<DealRow>(db, 'SELECT * FROM deals WHERE id = ?', existingId);
      if (!cur) throw notFound('Kampanya');
      if (cur.version !== input.version) throw conflict({ version: cur.version });
      const keys = Object.keys(cols);
      run(db, `UPDATE deals SET ${keys.map((k) => `${k} = ?`).join(', ')}, version = version + 1, updated_at = ? WHERE id = ?`, ...keys.map((k) => (cols as any)[k]), nowIso, existingId);
      // Yayındaki kampanyada koşul değişirse son kontrol tarihi yenilenmeli: yayından çekilip incelemeye alınır
      if (cur.status === 'published' || cur.status === 'scheduled') run(db, "UPDATE deals SET status = 'review' WHERE id = ?", existingId);
      saveRevision(db, 'deal', existingId, cur.version + 1, get(db, 'SELECT * FROM deals WHERE id = ?', existingId), actor, nowIso, 'düzenleme');
      audit(db, nowIso, actor, 'deal.update', { type: 'deal', id: existingId }, 'ok');
      bumpCatalog(db);
      return adminGetDeal(db, nowIso, existingId);
    }
    const id = randomUUID();
    const slug = `${cols.store_id}-${slugify(input.titleTr).slice(0, 50)}-${id.slice(0, 6)}`;
    const keys = Object.keys(cols);
    run(db, `INSERT INTO deals (id, slug, ${keys.join(', ')}, status, created_by, created_at, updated_at) VALUES (?, ?, ${keys.map(() => '?').join(', ')}, 'draft', ?, ?, ?)`,
      id, slug, ...keys.map((k) => (cols as any)[k]), actor.id, nowIso, nowIso);
    saveRevision(db, 'deal', id, 1, get(db, 'SELECT * FROM deals WHERE id = ?', id), actor, nowIso, 'oluşturma');
    audit(db, nowIso, actor, 'deal.create', { type: 'deal', id }, 'ok');
    return adminGetDeal(db, nowIso, id);
  });
}

export function setDealStatus(db: DB, actor: Actor, nowIso: string, id: string, to: DealStatus, version: number) {
  return tx(db, () => {
    const d = get<DealRow>(db, 'SELECT * FROM deals WHERE id = ?', id);
    if (!d) throw notFound('Kampanya');
    if (d.version !== version) throw conflict({ version: d.version });
    if (!canTransition(d.status, to)) throw new ApiError(422, 'invalid_transition', `${d.status} → ${to} geçişine izin verilmez.`);
    let finalStatus: DealStatus = to;
    let lastChecked = d.last_checked_at;
    if (to === 'published' || to === 'scheduled') {
      const store = get<{ status: string }>(db, 'SELECT status FROM stores WHERE id = ?', d.store_id);
      const problems: string[] = [];
      if (!store || store.status !== 'published') problems.push('store_not_published');
      if (!d.source_url) problems.push('source_required');
      if (!d.verification_method) problems.push('verification_method_required');
      if (!d.ends_at && !(d.open_ended && d.review_due)) problems.push('end_date_or_review_date_required');
      if (d.ends_at && d.ends_at <= nowIso) problems.push('already_expired');
      if (d.open_ended && d.review_due && d.review_due <= nowIso) problems.push('review_date_passed');
      if (d.kind === 'code' && !d.code) problems.push('code_required');
      if (problems.length) throw new ApiError(422, 'not_publishable', 'Kampanya yayın koşullarını sağlamıyor.', { problems });
      finalStatus = d.starts_at && d.starts_at > nowIso ? 'scheduled' : 'published';
      lastChecked = nowIso; // yayınlayan editör kontrol etmiş sayılır; yöntem zorunlu alan
    }
    run(db, 'UPDATE deals SET status = ?, last_checked_at = ?, version = version + 1, updated_at = ? WHERE id = ?', finalStatus, lastChecked, nowIso, id);
    saveRevision(db, 'deal', id, d.version + 1, get(db, 'SELECT * FROM deals WHERE id = ?', id), actor, nowIso, `durum: ${d.status} → ${finalStatus}`);
    audit(db, nowIso, actor, 'deal.status', { type: 'deal', id }, 'ok', { from: d.status, to: finalStatus });
    bumpCatalog(db);
    return adminGetDeal(db, nowIso, id);
  });
}

/** Süresi dolan yayındaki kampanyaları "expired" durumuna çeker (sunucu zamanlayıcısı). Görünürlük zaten zaman kuralıyla kapanır. */
export function expireDeals(db: DB, nowIso: string): number {
  const r = run(db, "UPDATE deals SET status = 'expired', version = version + 1, updated_at = ? WHERE status IN ('published','scheduled','paused') AND ends_at IS NOT NULL AND ends_at <= ?", nowIso, nowIso);
  run(db, "UPDATE deals SET status = 'published', version = version + 1, updated_at = ? WHERE status = 'scheduled' AND (starts_at IS NULL OR starts_at <= ?)", nowIso, nowIso);
  if (Number(r.changes) > 0) bumpCatalog(db);
  return Number(r.changes);
}

// ---------------- Yorum moderasyonu ----------------

export function adminListReviews(db: DB, status?: string) {
  return all<any>(db, `SELECT r.id, r.store_id, r.rating, r.body, r.status, r.moderation_reason, r.created_at, r.updated_at, r.is_demo, u.display_name,
      (SELECT COUNT(*) FROM submissions s WHERE s.review_id = r.id AND s.kind = 'review_report' AND s.status IN ('new','in_progress')) AS open_reports
    FROM reviews r JOIN users u ON u.id = r.user_id ORDER BY open_reports DESC, r.created_at DESC`)
    .filter((r) => !status || r.status === status)
    .map((r) => ({ id: r.id, storeId: r.store_id, rating: r.rating, body: r.body, status: r.status, reason: r.moderation_reason, author: r.display_name, createdAt: r.created_at, openReports: r.open_reports, isDemo: !!r.is_demo }));
}

export function moderateReview(db: DB, actor: Actor, nowIso: string, id: string, status: 'published' | 'hidden', reason: string) {
  return tx(db, () => {
    const r = get<{ status: string; store_id: string }>(db, 'SELECT status, store_id FROM reviews WHERE id = ?', id);
    if (!r) throw notFound('Yorum');
    if (status === 'hidden' && !reason.trim()) throw invalid({ reason: 'reason_required' });
    run(db, 'UPDATE reviews SET status = ?, moderation_reason = ?, updated_at = ? WHERE id = ?', status, reason.trim() || null, nowIso, id);
    // İlgili açık şikâyetleri kapat
    run(db, "UPDATE submissions SET status = 'resolved', handled_by = ?, resolution_note = ?, updated_at = ? WHERE review_id = ? AND kind = 'review_report' AND status IN ('new','in_progress')",
      actor.id, `yorum ${status === 'hidden' ? 'gizlendi' : 'yayında bırakıldı'}: ${reason}`, nowIso, id);
    audit(db, nowIso, actor, 'review.moderate', { type: 'review', id }, 'ok', { from: r.status, to: status });
    bumpCatalog(db); // puan özeti güncellenir
    return { id, status };
  });
}

// ---------------- Gelen kutusu ----------------

export function adminListSubmissions(db: DB, status?: string) {
  return all<any>(db, 'SELECT * FROM submissions ORDER BY CASE status WHEN \'new\' THEN 0 WHEN \'in_progress\' THEN 1 ELSE 2 END, priority DESC, created_at DESC LIMIT 500')
    .filter((s) => !status || s.status === status)
    .map((s) => ({ id: s.id, trackingNo: s.tracking_no, kind: s.kind, storeId: s.store_id, dealId: s.deal_id, reviewId: s.review_id, replyEmail: s.reply_email, body: s.body,
      suggestedUrl: s.suggested_url, status: s.status, priority: s.priority, resolutionNote: s.resolution_note, createdAt: s.created_at, updatedAt: s.updated_at, isDemo: !!s.is_demo }));
}

export function updateSubmission(db: DB, actor: Actor, nowIso: string, id: string, status: 'new' | 'in_progress' | 'resolved' | 'rejected', note: string) {
  const s = get(db, 'SELECT 1 FROM submissions WHERE id = ?', id);
  if (!s) throw notFound('Kayıt');
  run(db, 'UPDATE submissions SET status = ?, resolution_note = ?, handled_by = ?, updated_at = ? WHERE id = ?', status, note || null, actor.id, nowIso, id);
  audit(db, nowIso, actor, 'submission.update', { type: 'submission', id }, 'ok', { status });
  return { id, status };
}

// ---------------- Kullanıcılar ----------------

export function adminListUsers(db: DB) {
  return all<any>(db, 'SELECT id, email, display_name, role, status, email_verified_at, mfa_enabled, created_at FROM users ORDER BY created_at DESC LIMIT 1000')
    .map((u) => ({ id: u.id, email: u.email, displayName: u.display_name, role: u.role, status: u.status, emailVerified: !!u.email_verified_at, mfaEnabled: !!u.mfa_enabled, createdAt: u.created_at }));
}

export function setUserRole(db: DB, actor: Actor, nowIso: string, id: string, role: string, status: string) {
  if (!['member', 'editor', 'moderator', 'admin'].includes(role) || !['active', 'suspended'].includes(status)) throw invalid({ role, status });
  if (id === actor.id && (role !== 'admin' || status !== 'active')) throw new ApiError(422, 'cannot_demote_self', 'Kendi yönetici yetkinizi kaldıramazsınız.');
  return tx(db, () => {
    const u = get<{ role: string }>(db, 'SELECT role FROM users WHERE id = ?', id);
    if (!u) throw notFound('Kullanıcı');
    run(db, 'UPDATE users SET role = ?, status = ?, updated_at = ? WHERE id = ?', role, status, nowIso, id);
    if (status !== 'active' || role !== u.role) run(db, 'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, id);
    audit(db, nowIso, actor, 'user.role', { type: 'user', id }, 'ok', { from: u.role, to: role, status });
    return { id, role, status };
  });
}

// ---------------- Katalog dışa/içe aktarım ----------------

/** Yalnızca katalog alanları: kullanıcı, oturum, mesaj, yorum, oy yok. */
export function exportCatalog(db: DB, nowIso: string) {
  return {
    schemaVersion: 1 as const,
    exportedAt: nowIso,
    categories: all<any>(db, 'SELECT id, name_tr, name_en, keywords, sort FROM categories ORDER BY sort').map((c) => ({ id: c.id, nameTr: c.name_tr, nameEn: c.name_en, keywords: c.keywords, sort: c.sort })),
    stores: all<any>(db, 'SELECT id, name, url, search_template, brand_color, desc_tr, desc_en, tags FROM stores ORDER BY id').map((s) => ({
      id: s.id, name: s.name, url: s.url, searchTemplate: s.search_template, brandColor: s.brand_color, descTr: s.desc_tr, descEn: s.desc_en, tags: JSON.parse(s.tags),
      categories: all<{ category_id: string }>(db, 'SELECT category_id FROM store_categories WHERE store_id = ? ORDER BY is_primary DESC', s.id).map((c) => c.category_id),
    })),
  };
}

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/** Önizleme: değişiklik listesi döner, yazmaz. apply=true ise tek işlemde uygular; yeni mağazalar "review" durumunda girer. */
export function importCatalog(db: DB, actor: Actor, nowIso: string, raw: unknown, apply: boolean) {
  const parsed = catalogImportSchema.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.')}:${i.message}`));
  const data = parsed.data;
  const plan = { categories: { create: [] as string[], update: [] as string[] }, stores: { create: [] as string[], update: [] as string[] }, errors: [] as string[] };
  const catIds = new Set([...all<{ id: string }>(db, 'SELECT id FROM categories').map((c) => c.id), ...data.categories.map((c) => c.id)]);
  for (const c of data.categories) (get(db, 'SELECT 1 FROM categories WHERE id = ?', c.id) ? plan.categories.update : plan.categories.create).push(c.id);
  const seen = new Set<string>();
  for (const s of data.stores) {
    if (seen.has(s.id)) { plan.errors.push(`${s.id}:duplicate_id`); continue; }
    seen.add(s.id);
    const u = validateStoreUrl(s.url);
    if (!u.ok) { plan.errors.push(`${s.id}:url:${u.error}`); continue; }
    if (s.searchTemplate && !validateSearchTemplate(s.searchTemplate, u.domain).ok) { plan.errors.push(`${s.id}:searchTemplate`); continue; }
    const missing = s.categories.filter((c) => !catIds.has(c));
    if (missing.length) { plan.errors.push(`${s.id}:broken_category:${missing.join(',')}`); continue; }
    const other = get<{ id: string }>(db, 'SELECT id FROM stores WHERE official_domain = ? AND id <> ?', u.domain, s.id);
    if (other) { plan.errors.push(`${s.id}:domain_used_by:${other.id}`); continue; }
    (get(db, 'SELECT 1 FROM stores WHERE id = ?', s.id) ? plan.stores.update : plan.stores.create).push(s.id);
  }
  if (!apply) return { applied: false, plan };
  if (plan.errors.length) throw new ApiError(422, 'import_has_errors', 'İçe aktarımda hatalar var; hiçbir değişiklik uygulanmadı.', plan);
  tx(db, () => {
    for (const c of data.categories) {
      run(db, `INSERT INTO categories (id, name_tr, name_en, keywords, sort, created_at, updated_at) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name_tr=excluded.name_tr, name_en=excluded.name_en, keywords=excluded.keywords, sort=excluded.sort, version=version+1, updated_at=excluded.updated_at`,
        c.id, c.nameTr, c.nameEn, c.keywords, c.sort, nowIso, nowIso);
    }
    for (const s of data.stores) {
      const u = validateStoreUrl(s.url) as { ok: true; url: string; domain: string };
      const exists = get<StoreRow>(db, 'SELECT * FROM stores WHERE id = ?', s.id);
      if (exists) {
        run(db, 'UPDATE stores SET name=?, desc_tr=?, desc_en=?, tags=?, search_template=?, brand_color=?, version=version+1, updated_at=? WHERE id=?',
          s.name, s.descTr, s.descEn, JSON.stringify(s.tags), s.searchTemplate, s.brandColor && /^#[0-9a-fA-F]{6}$/.test(s.brandColor) ? s.brandColor : null, nowIso, s.id);
        if (exists.url !== u.url) {
          // Adres değişikliği içe aktarımla yayına çıkmaz: koşul doğrulanmamış olarak eklenir
          supersedeFact(db, s.id, 'official_url', nowIso);
          run(db, `INSERT INTO store_facts (store_id, field, value_json, status, source_note, created_at) VALUES (?, 'official_url', ?, 'unverified', 'içe aktarım: adres değişikliği önerisi', ?)`, s.id, JSON.stringify({ url: u.url }), nowIso);
        }
        saveRevision(db, 'store', s.id, exists.version + 1, storeSnapshot(db, s.id), actor, nowIso, 'içe aktarım');
      } else {
        run(db, `INSERT INTO stores (id, name, official_domain, url, search_template, brand_color, desc_tr, desc_en, tags, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?, 'review', ?, ?)`,
          s.id, s.name, u.domain, u.url, s.searchTemplate, s.brandColor && /^#[0-9a-fA-F]{6}$/.test(s.brandColor) ? s.brandColor : null, s.descTr, s.descEn, JSON.stringify(s.tags), nowIso, nowIso);
        for (const f of FACT_FIELDS) run(db, 'INSERT INTO store_facts (store_id, field, value_json, status, created_at) VALUES (?,?,?,?,?)', s.id, f, f === 'official_url' ? JSON.stringify({ url: u.url }) : null, 'unverified', nowIso);
      }
      run(db, 'DELETE FROM store_categories WHERE store_id = ?', s.id);
      s.categories.forEach((c, i) => run(db, 'INSERT INTO store_categories (store_id, category_id, is_primary) VALUES (?,?,?)', s.id, c, i === 0 ? 1 : 0));
    }
    audit(db, nowIso, actor, 'catalog.import', { type: 'catalog' }, 'ok', { categories: data.categories.length, stores: data.stores.length });
  });
  bumpCatalog(db);
  return { applied: true, plan };
}

// ---------------- Genel bakış / kuyruk ----------------

export function adminOverview(db: DB, nowIso: string) {
  const n = (sql: string, ...p: any[]) => (get<{ n: number }>(db, sql, ...p)?.n ?? 0);
  const since = addDays(nowIso, -30).slice(0, 10);
  const funnel = all<{ event: string; total: number }>(db, 'SELECT event, SUM(count) total FROM analytics_daily WHERE day >= ? GROUP BY event', since);
  return {
    stores: {
      published: n("SELECT COUNT(*) n FROM stores WHERE status = 'published'"),
      review: n("SELECT COUNT(*) n FROM stores WHERE status IN ('review','draft')"),
      paused: n("SELECT COUNT(*) n FROM stores WHERE status IN ('paused','archived')"),
    },
    facts: {
      stale: n("SELECT COUNT(*) n FROM store_facts f JOIN stores s ON s.id = f.store_id WHERE f.superseded_at IS NULL AND f.status = 'verified' AND f.recheck_due <= ?", nowIso),
      dueIn14: n("SELECT COUNT(*) n FROM store_facts WHERE superseded_at IS NULL AND status = 'verified' AND recheck_due > ? AND recheck_due <= ?", nowIso, addDays(nowIso, 14)),
      unverifiedOnPublished: n("SELECT COUNT(*) n FROM store_facts f JOIN stores s ON s.id = f.store_id WHERE s.status = 'published' AND f.superseded_at IS NULL AND f.status <> 'verified'"),
    },
    deals: {
      live: n("SELECT COUNT(*) n FROM deals WHERE status = 'published' AND (ends_at IS NULL OR ends_at > ?)", nowIso),
      inReview: n("SELECT COUNT(*) n FROM deals WHERE status IN ('draft','review')"),
      attention: adminListDeals(db, nowIso, { queue: 'attention' }).length,
    },
    inbox: { open: n("SELECT COUNT(*) n FROM submissions WHERE status IN ('new','in_progress')") },
    reviews: { reported: n("SELECT COUNT(DISTINCT review_id) n FROM submissions WHERE kind = 'review_report' AND status IN ('new','in_progress')") },
    daily7: Array.from({ length: 7 }, (_, i) => {
      const day = istanbulDate(new Date(addDays(nowIso, i - 6)));
      const sum = (ev: string) => n('SELECT COALESCE(SUM(count),0) n FROM analytics_daily WHERE day = ? AND event = ?', day, ev);
      return { day, storeViews: sum('store_view'), outbound: sum('outbound_store') };
    }),
    funnel30d: Object.fromEntries(funnel.map((f) => [f.event, f.total])),
    noResultSearches30d: n("SELECT COALESCE(SUM(count),0) n FROM analytics_daily WHERE event = 'search_no_result' AND day >= ?", since),
  };
}

export function auditList(db: DB, limit = 200) {
  return all<any>(db, 'SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', limit).map((a) => ({ ...a, detail: a.detail ? JSON.parse(a.detail) : null }));
}
