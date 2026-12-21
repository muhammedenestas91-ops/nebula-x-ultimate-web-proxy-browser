// Yönetim formu, JSON içe aktarma ve API aynı şemaları kullanır.
import { z } from 'zod';
import { DEAL_TYPES, PAYMENT_CODES, PLACEMENTS } from './types.ts';
import { MAX_KURUS } from './money.ts';
import { httpsUrl, onDomain, validSearchTemplate } from './urls.ts';

const text = (max: number) => z.string().trim().max(max);
const url = z.string().trim().max(600).refine((s) => httpsUrl(s) !== null, 'Geçerli bir https adresi girin.');
const urlOrEmpty = z.union([z.literal(''), url]);
const ms = z.number().int().positive();
const kurus = z.number().int().positive().max(MAX_KURUS);
const bi = (max: number) => z.strictObject({ tr: text(max), en: text(max) });
export const slugSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Yalnızca küçük harf, rakam ve tire kullanın.').max(80);

export const photoSchema = z.union([z.literal(''), url.refine((s) => new URL(s).hostname === 'images.unsplash.com', 'Fotoğraf images.unsplash.com adresinde olmalı.')]);

const termOf = <T extends z.ZodType>(value: T) => z.strictObject({
  value, sourceUrl: url, checkedAt: ms, checkedBy: text(120).min(1), recheckAt: ms, note: bi(400),
}).refine((t) => t.recheckAt > t.checkedAt, 'Yeniden kontrol tarihi kontrol tarihinden sonra olmalı.');

const days = z.number().int().min(0).max(365);
export const termSchemas = {
  address: termOf(z.strictObject({ official: z.literal(true) })),
  delivery: termOf(z.strictObject({ min: days.nullable(), max: days.nullable(), unit: z.enum(['business', 'calendar', 'unknown']), sameDay: z.enum(['yes', 'no', 'unknown']) })
    .refine((d) => d.max != null || d.sameDay !== 'unknown', 'En çok gün veya aynı gün bilgisi gerekli.')
    .refine((d) => d.min == null || (d.max != null && d.min <= d.max), 'En az gün, en çok günden büyük olamaz.')),
  shipping: termOf(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('free') }), z.strictObject({ kind: z.literal('paid') }), z.strictObject({ kind: z.literal('varies') }),
    z.strictObject({ kind: z.literal('threshold'), amount: kurus, basis: z.enum(['before_discount', 'after_discount', 'unknown']) }),
  ])),
  returns: termOf(z.strictObject({ days })),
  installments: termOf(z.strictObject({ max: z.number().int().min(1).max(36) })),
  payments: termOf(z.strictObject({ accepted: z.array(z.enum(PAYMENT_CODES)), notAccepted: z.array(z.enum(PAYMENT_CODES)) })
    .refine((p) => p.accepted.length + p.notAccepted.length > 0, 'En az bir ödeme yöntemi işaretleyin.')
    .refine((p) => !p.accepted.some((a) => p.notAccepted.includes(a)), 'Bir yöntem hem var hem yok olamaz.')),
};
export const storeSchema = z.strictObject({
  name: text(80).min(1, 'Ad gerekli.'), url, searchUrl: z.string().trim().max(600), categories: z.array(z.string().max(80)).min(1, 'En az bir kategori seçin.').max(4),
  desc: bi(600), tags: z.array(text(40).min(1)).max(30), brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/), placement: z.enum(PLACEMENTS), photo: photoSchema.default(''),
  terms: z.strictObject(Object.fromEntries(Object.entries(termSchemas).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof termSchemas]: z.ZodOptional<(typeof termSchemas)[K]> }),
}).refine((s) => !s.searchUrl || validSearchTemplate(s.searchUrl, s.url), { path: ['searchUrl'], message: 'Arama şablonu {q} içermeli ve mağazanın alan adında olmalı.' });

const tri = z.enum(['yes', 'no', 'unknown']);
export const dealSchema = z.strictObject({
  storeId: z.string().min(1, 'Mağaza seçin.').max(80), type: z.enum(DEAL_TYPES), title: bi(140), summary: bi(800), code: z.string().trim().max(60),
  sourceUrl: urlOrEmpty, targetUrl: url, startsAt: ms.nullable(), endsAt: ms.nullable(), openEnded: z.boolean(), reviewAt: ms.nullable(),
  checkedAt: ms.nullable(), checkedBy: text(120), method: z.enum(['source_page', 'checkout', 'partner', 'unknown']), currency: z.literal('TRY'),
  discountKind: z.enum(['percent', 'fixed', 'none', 'unknown']), discountValue: z.number().int().positive().max(MAX_KURUS).nullable(),
  minBasketState: z.enum(['none', 'amount', 'unknown']), minBasket: kurus.nullable(), capState: z.enum(['none', 'amount', 'unknown']), cap: kurus.nullable(),
  stackable: tri, newMember: tri, appOnly: tri, bank: text(120), membership: text(120), scope: bi(600), exclusions: bi(600),
}).superRefine((d, c) => {
  const bad = (path: string, message: string) => c.addIssue({ code: 'custom', path: [path], message });
  if (!d.title.tr) bad('title', 'Türkçe başlık gerekli.');
  if (d.type !== 'coupon' && d.code) bad('code', 'Yalnızca kodlu kuponda kod olur.');
  if (d.startsAt != null && d.endsAt != null && d.startsAt >= d.endsAt) bad('endsAt', 'Son gün başlangıçtan önce olamaz.');
  if (d.openEnded && d.endsAt != null) bad('openEnded', 'Açık uçlu kampanyada son gün olmaz.');
  if ((d.discountKind === 'percent' || d.discountKind === 'fixed') !== (d.discountValue != null)) bad('discountValue', 'İndirim türü ile değeri uyuşmuyor.');
  if (d.discountKind === 'percent' && (d.discountValue ?? 0) > 10_000) bad('discountValue', 'Yüzde 100’ü aşamaz.');
  if ((d.minBasketState === 'amount') !== (d.minBasket != null)) bad('minBasket', 'Alt limit durumu ile tutarı uyuşmuyor.');
  if ((d.capState === 'amount') !== (d.cap != null)) bad('cap', 'Üst sınır durumu ile tutarı uyuşmuyor.');
});
export const targetOk = (target: string, storeUrl: string) => onDomain(target, storeUrl);

export const TICKET_TYPES = ['contact', 'suggest_store', 'wrong_info', 'broken_link', 'review_report', 'review_appeal', 'privacy'] as const;
export const ticketSchema = z.strictObject({
  key: z.uuid(), type: z.enum(TICKET_TYPES), name: text(80).default(''), email: z.union([z.literal(''), z.email()]).default(''),
  message: z.string().trim().min(10, 'En az 10 karakter yazın.').max(4000), url: urlOrEmpty.default(''),
  storeId: z.string().max(80).default(''), dealId: z.string().max(80).default(''), reviewId: z.string().max(80).default(''),
});
export const reviewSchema = z.strictObject({ storeId: z.string().max(80), rating: z.number().int().min(1).max(5), body: z.string().trim().min(10).max(2000) });
export const problems = (e: z.ZodError) => e.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
