import type { Deal, DealStatus, StoreStatus, VoteSummary } from './types.ts';
import { DAY, istanbulDate } from './time.ts';

export type DealPhase = 'draft' | 'in_review' | 'rejected' | 'paused' | 'scheduled' | 'live' | 'expired' | 'needs_review' | 'store_inactive';

/**
 * Kampanyanın o andaki durumu. Liste, filtre, detay, sayaç, sepet ve kopyalama yalnızca bu kuralı kullanır.
 * Aralık [startsAt, endsAt): başlangıç dahil, bitiş hariç.
 */
export function dealPhase(d: Pick<Deal, 'status' | 'startsAt' | 'endsAt' | 'openEnded' | 'reviewAt'>, storeStatus: StoreStatus | undefined, now: number): DealPhase {
  if (d.status !== 'approved') return d.status;
  if (d.endsAt != null && now >= d.endsAt) return 'expired';
  if (storeStatus !== 'published') return 'store_inactive';
  if (d.endsAt == null && (!d.openEnded || d.reviewAt == null || now >= d.reviewAt)) return 'needs_review';
  if (d.startsAt != null && now < d.startsAt) return 'scheduled';
  return 'live';
}
export const isLive = (d: Parameters<typeof dealPhase>[0], s: StoreStatus | undefined, now: number) => dealPhase(d, s, now) === 'live';
/** Kaydın geçerliliğinin biteceği an: istemcideki zamanlayıcı bunu kullanır. */
export const validUntil = (d: Pick<Deal, 'endsAt' | 'reviewAt'>) => d.endsAt ?? d.reviewAt;
export const endsToday = (d: Pick<Deal, 'endsAt'>, now: number) => d.endsAt != null && now < d.endsAt && istanbulDate(d.endsAt - 1) === istanbulDate(now);

export const DEAL_TRANSITIONS: Record<DealStatus, DealStatus[]> = {
  draft: ['in_review'],
  in_review: ['approved', 'rejected', 'draft'],
  approved: ['paused'],
  paused: ['approved', 'draft'],
  rejected: ['draft'],
};
export const canTransition = (from: DealStatus, to: DealStatus) => DEAL_TRANSITIONS[from].includes(to);

/** Yayına engel eksikler (kullanıcıya gösterilecek Türkçe mesajlar). */
export function publishProblems(d: Deal, storeStatus: StoreStatus | undefined, now: number): string[] {
  const p: string[] = [];
  if (!storeStatus) p.push('Mağaza bulunamadı.');
  else if (storeStatus !== 'published') p.push('Mağaza yayında değil.');
  if (!d.title.tr) p.push('Türkçe başlık gerekli.');
  if (!d.sourceUrl) p.push('Kaynak bağlantısı gerekli.');
  if (d.checkedAt == null) p.push('Kontrol zamanı gerekli.');
  if (d.type === 'coupon' && !d.code) p.push('Kodlu kuponda kod gerekli.');
  if (d.endsAt == null && !d.openEnded) p.push('Son gün girin veya kampanyayı açık uçlu işaretleyin.');
  if (d.openEnded && d.reviewAt == null) p.push('Açık uçlu kampanyada yeniden inceleme tarihi gerekli.');
  if (d.openEnded && d.reviewAt != null && d.reviewAt <= now) p.push('Yeniden inceleme tarihi geçmiş.');
  if (d.endsAt != null && d.endsAt <= now) p.push('Kampanyanın süresi dolmuş.');
  return p;
}

export const MIN_VOTES_FOR_RATE = 20;
/** Düşük örneklemde yüzde üretilmez. */
export const successRate = (v: VoteSummary) => (v.worked + v.failed >= MIN_VOTES_FOR_RATE ? Math.round((v.worked * 100) / (v.worked + v.failed)) : null);
export const needsAttention = (recent: { worked: number; failed: number }) => recent.failed >= 3 && recent.failed > recent.worked;
export const RECENT_VOTE_WINDOW = 14 * DAY;
