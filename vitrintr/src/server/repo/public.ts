// Kullanıcı tarafı yazma işlemleri: oy, yorum, favori, bildirim/iletişim, anonim analitik.
import { randomBytes, randomUUID } from 'node:crypto';
import { type DB, all, get, run, tx } from '../db.ts';
import { ApiError, invalid, notFound } from '../errors.ts';
import { bumpCatalog, dealRuleInput, storeIsPublished, type DealRow } from './catalog.ts';
import { isDealActive } from '../../shared/deals.ts';
import { istanbulDate } from '../../shared/time.ts';

/** Oy: aynı kişi (üye kimliği veya anonim anahtar) tek kayıt; değiştirirse güncellenir, sayaç şişmez. */
export function castVote(db: DB, nowIso: string, dealId: string, voterKey: string, worked: boolean) {
  const d = get<DealRow>(db, 'SELECT * FROM deals WHERE id = ?', dealId);
  if (!d) throw notFound('Kampanya');
  if (!isDealActive(dealRuleInput(d, storeIsPublished(db, d.store_id)), nowIso)) throw new ApiError(409, 'deal_not_active', 'Bu kampanya artık geçerli değil.');
  run(db, `INSERT INTO deal_votes (deal_id, voter_key, worked, created_at, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(deal_id, voter_key) DO UPDATE SET worked = excluded.worked, updated_at = excluded.updated_at`, dealId, voterKey, worked ? 1 : 0, nowIso, nowIso);
  bumpCatalog(db);
  const s = get<{ w: number; f: number; last: string }>(db, 'SELECT SUM(worked) w, SUM(1-worked) f, MAX(updated_at) last FROM deal_votes WHERE deal_id = ?', dealId)!;
  return { worked: s.w, failed: s.f, lastAt: s.last, mine: worked };
}

export function myVote(db: DB, dealId: string, voterKey: string): boolean | null {
  const r = get<{ worked: number }>(db, 'SELECT worked FROM deal_votes WHERE deal_id = ? AND voter_key = ?', dealId, voterKey);
  return r ? !!r.worked : null;
}

// ---- Favoriler
export function listFavorites(db: DB, userId: string): string[] {
  return all<{ store_id: string }>(db, 'SELECT store_id FROM favorites WHERE user_id = ? ORDER BY created_at', userId).map((r) => r.store_id);
}
export function setFavorite(db: DB, nowIso: string, userId: string, storeId: string, on: boolean) {
  if (on) {
    if (!storeIsPublished(db, storeId)) throw notFound('Mağaza');
    run(db, 'INSERT OR IGNORE INTO favorites (user_id, store_id, created_at) VALUES (?,?,?)', userId, storeId, nowIso);
  } else run(db, 'DELETE FROM favorites WHERE user_id = ? AND store_id = ?', userId, storeId);
  return listFavorites(db, userId);
}
/** Misafir favorilerini hesapla birleştir; yinelenenler ve yayında olmayanlar atlanır. */
export function mergeFavorites(db: DB, nowIso: string, userId: string, ids: string[]) {
  let added = 0, skipped = 0;
  tx(db, () => {
    for (const id of new Set(ids)) {
      if (!storeIsPublished(db, id)) { skipped++; continue; }
      const r = run(db, 'INSERT OR IGNORE INTO favorites (user_id, store_id, created_at) VALUES (?,?,?)', userId, id, nowIso);
      if (Number(r.changes)) added++; else skipped++;
    }
  });
  return { added, skipped, favorites: listFavorites(db, userId) };
}

// ---- Yorumlar
export function listStoreReviews(db: DB, storeId: string) {
  return all<any>(db, `SELECT r.id, r.rating, r.body, r.created_at, r.updated_at, r.user_id, r.is_demo, u.display_name FROM reviews r JOIN users u ON u.id = r.user_id
    WHERE r.store_id = ? AND r.status = 'published' ORDER BY r.created_at DESC LIMIT 100`, storeId)
    .map((r) => ({ id: r.id, rating: r.rating, body: r.body, author: r.display_name, createdAt: r.created_at, edited: r.updated_at !== r.created_at, userId: r.user_id, isDemo: !!r.is_demo }));
}

export function upsertReview(db: DB, nowIso: string, userId: string, storeId: string, rating: number, body: string) {
  if (!storeIsPublished(db, storeId)) throw notFound('Mağaza');
  const existing = get<{ id: string; status: string }>(db, 'SELECT id, status FROM reviews WHERE store_id = ? AND user_id = ?', storeId, userId);
  if (existing?.status === 'hidden') throw new ApiError(409, 'review_hidden', 'Yorumunuz moderasyon nedeniyle gizlendi. İtiraz formunu kullanabilirsiniz.');
  if (existing) run(db, 'UPDATE reviews SET rating = ?, body = ?, updated_at = ? WHERE id = ?', rating, body, nowIso, existing.id);
  else run(db, "INSERT INTO reviews (id, store_id, user_id, rating, body, status, created_at, updated_at) VALUES (?,?,?,?,?, 'published', ?, ?)", randomUUID(), storeId, userId, rating, body, nowIso, nowIso);
  bumpCatalog(db);
  return get<any>(db, 'SELECT id, rating, body, status FROM reviews WHERE store_id = ? AND user_id = ?', storeId, userId);
}

export function deleteOwnReview(db: DB, userId: string, reviewId: string) {
  const r = run(db, 'DELETE FROM reviews WHERE id = ? AND user_id = ?', reviewId, userId);
  if (!Number(r.changes)) throw notFound('Yorum');
  bumpCatalog(db);
}

// ---- Bildirim / iletişim (idempotent)
function trackingNo(nowIso: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = randomBytes(6);
  let s = '';
  for (const x of b) s += alphabet[x % alphabet.length];
  return `VT-${istanbulDate(new Date(nowIso)).replace(/-/g, '')}-${s}`;
}

export function createSubmission(db: DB, nowIso: string, input: {
  kind: string; body: string; replyEmail?: string | null; storeId?: string | null; dealId?: string | null; reviewId?: string | null; suggestedUrl?: string | null;
}, userId: string | null, idemKey: string) {
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(idemKey)) throw invalid({ idempotencyKey: 'required' });
  const prior = get<{ tracking_no: string; status: string }>(db, 'SELECT tracking_no, status FROM submissions WHERE idempotency_key = ?', idemKey);
  if (prior) return { trackingNo: prior.tracking_no, status: prior.status, duplicate: true };
  if (input.storeId && !get(db, 'SELECT 1 FROM stores WHERE id = ?', input.storeId)) throw invalid({ storeId: 'unknown' });
  if (input.dealId && !get(db, 'SELECT 1 FROM deals WHERE id = ?', input.dealId)) throw invalid({ dealId: 'unknown' });
  if (input.reviewId && !get(db, 'SELECT 1 FROM reviews WHERE id = ?', input.reviewId)) throw invalid({ reviewId: 'unknown' });
  if (input.kind === 'review_report' && !input.reviewId) throw invalid({ reviewId: 'required' });
  const no = trackingNo(nowIso);
  const priority = input.kind === 'wrong_info' || input.kind === 'review_report' ? 1 : 0;
  run(db, `INSERT INTO submissions (id, tracking_no, kind, store_id, deal_id, review_id, user_id, reply_email, body, suggested_url, status, priority, idempotency_key, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?, 'new', ?, ?, ?, ?)`, randomUUID(), no, input.kind, input.storeId ?? null, input.dealId ?? null, input.reviewId ?? null, userId,
    input.replyEmail ?? null, input.body, input.suggestedUrl ?? null, priority, idemKey, nowIso, nowIso);
  return { trackingNo: no, status: 'new', duplicate: false };
}

export function submissionStatus(db: DB, trackingNo: string) {
  const r = get<{ status: string; kind: string; created_at: string; updated_at: string }>(db, 'SELECT status, kind, created_at, updated_at FROM submissions WHERE tracking_no = ?', trackingNo);
  if (!r) throw notFound('Kayıt');
  return { trackingNo, status: r.status, kind: r.kind, createdAt: r.created_at, updatedAt: r.updated_at };
}

// ---- Anonim analitik: yalnızca olay adı + herkese açık kimlik, gün bazında sayaç
const EVENTS = new Set(['search', 'search_no_result', 'compare_add', 'compare_view', 'code_copy', 'outbound_store', 'outbound_search', 'deal_view', 'store_view']);
export function recordEvent(db: DB, nowIso: string, event: string, dim: string) {
  if (!EVENTS.has(event)) return false;
  const cleanDim = /^[a-z0-9-]{0,80}$/.test(dim) ? dim : '';
  run(db, `INSERT INTO analytics_daily (day, event, dim, count) VALUES (?,?,?,1) ON CONFLICT(day, event, dim) DO UPDATE SET count = count + 1`, istanbulDate(new Date(nowIso)), event, cleanDim);
  return true;
}
