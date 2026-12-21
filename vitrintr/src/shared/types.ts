export type Lang = 'tr' | 'en';
export interface Text { tr: string; en: string }

export const TERM_FIELDS = ['address', 'delivery', 'shipping', 'returns', 'installments', 'payments'] as const;
export type TermField = (typeof TERM_FIELDS)[number];

export const PAYMENT_CODES = ['card', 'troy', 'cod', 'wallet', 'bank'] as const;
export type PaymentCode = (typeof PAYMENT_CODES)[number];

export interface DeliveryValue { min: number | null; max: number | null; unit: 'business' | 'calendar' | 'unknown'; sameDay: 'yes' | 'no' | 'unknown' }
export type ShippingValue =
  | { kind: 'free' } | { kind: 'threshold'; amount: number; basis: 'before_discount' | 'after_discount' | 'unknown' }
  | { kind: 'paid' } | { kind: 'varies' };
export interface ReturnsValue { days: number }
export interface InstallmentsValue { max: number }
export interface PaymentsValue { accepted: PaymentCode[]; notAccepted: PaymentCode[] }
export interface AddressValue { official: true }

export interface TermValues {
  address: AddressValue; delivery: DeliveryValue; shipping: ShippingValue;
  returns: ReturnsValue; installments: InstallmentsValue; payments: PaymentsValue;
}
/** Bir koşul ancak kaynağı, kontrol edeni ve tarihiyle birlikte vardır. Yoksa bilgi "bilinmiyor" demektir. */
export interface Term<F extends TermField = TermField> {
  value: TermValues[F];
  sourceUrl: string;
  checkedAt: number;
  checkedBy: string;
  recheckAt: number;
  /** Kategori, banka, üyelik, şehir veya pazaryeri satıcısı istisnaları. */
  note: Text;
}
export type Terms = { [F in TermField]?: Term<F> };

export interface Category { id: string; slug: string; name: Text; keywords: string; visible: boolean; sort: number; photo: string }
export const PLACEMENTS = ['none', 'editor', 'sponsored'] as const;
export type Placement = (typeof PLACEMENTS)[number];
export type StoreStatus = 'review' | 'published' | 'archived';

export interface StoreContent {
  name: string; url: string; searchUrl: string; categories: string[];
  desc: Text; tags: string[]; brandColor: string; photo: string; placement: Placement; terms: Terms;
}
/** complaintSlug: Şikayetvar sayfasının adı; boşsa bağlantı gösterilmez. */
export interface Store extends StoreContent { id: string; complaintSlug: string; slug: string; domain: string; status: StoreStatus; version: number; updatedAt: number }

export const DEAL_TYPES = ['coupon', 'auto', 'shipping', 'general'] as const;
export type DealType = (typeof DEAL_TYPES)[number];
/** Editörün verdiği durum. "Planlandı" ve "süresi doldu" saatten türetilir (deals.ts). */
export const DEAL_STATUSES = ['draft', 'in_review', 'approved', 'paused', 'rejected'] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
export type Tri = 'yes' | 'no' | 'unknown';

export interface DealContent {
  storeId: string; type: DealType; title: Text; summary: Text; code: string;
  sourceUrl: string; targetUrl: string;
  startsAt: number | null; endsAt: number | null; openEnded: boolean; reviewAt: number | null;
  checkedAt: number | null; checkedBy: string; method: 'source_page' | 'checkout' | 'partner' | 'unknown';
  currency: 'TRY';
  discountKind: 'percent' | 'fixed' | 'none' | 'unknown';
  /** percent: yüzde × 100 (20 % = 2000). fixed: kuruş. */
  discountValue: number | null;
  minBasketState: 'none' | 'amount' | 'unknown'; minBasket: number | null;
  capState: 'none' | 'amount' | 'unknown'; cap: number | null;
  stackable: Tri; newMember: Tri; appOnly: Tri;
  bank: string; membership: string; scope: Text; exclusions: Text;
}
export interface Deal extends DealContent { id: string; slug: string; status: DealStatus; version: number; updatedAt: number }

export interface Rating { count: number; average: number | null; dist: [number, number, number, number, number] }
export interface VoteSummary { worked: number; failed: number; lastAt: number | null }

export interface SiteSettings {
  showAnnouncement: boolean; maintenanceMode: boolean; photos: boolean; contactEmail: string;
  announcementTr: string; announcementEn: string; heroTitleTr: string; heroTitleEn: string; heroSubTr: string; heroSubEn: string;
}
/** Tarayıcıya giden herkese açık kayıtlar. */
export type PublicDeal = Omit<Deal, 'status' | 'version'> & { votes: VoteSummary; validUntil: number | null; expired: boolean };
export type PublicStore = Omit<Store, 'status' | 'version'> & { rating: Rating };
export interface CatalogPayload { now: number; version: string; env: string; site: SiteSettings; categories: Category[]; stores: PublicStore[]; deals: PublicDeal[] }

export const ROLES = ['member', 'editor', 'moderator', 'admin'] as const;
export type Role = (typeof ROLES)[number];
