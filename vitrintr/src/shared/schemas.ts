// API giriş şemaları (zod). Sunucu doğrular; istemci aynı şemalarla form ön kontrolü yapabilir.
import { z } from 'zod';
import { PAYMENT_CODES } from './facts.ts';
import { DEAL_KINDS, DEAL_STATUSES } from './deals.ts';

const kurus = z.number().int().min(0).max(1_000_000_00);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const httpsUrl = z.string().trim().max(2000).url().refine((u) => u.startsWith('https://'), 'https_required');
const slugId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,79}$/);

export const exceptionSchema = z.object({
  type: z.enum(['category', 'bank', 'membership', 'city', 'marketplace_seller', 'other']),
  tr: z.string().trim().min(1).max(300),
  en: z.string().trim().max(300).default(''),
});

export const factValueSchemas = {
  official_url: z.object({ url: httpsUrl }),
  shipping: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('free_always') }),
    z.object({ mode: z.literal('free_over'), thresholdKurus: kurus.min(1), basis: z.enum(['before_discount', 'after_discount', 'unknown']) }),
    z.object({ mode: z.literal('paid'), feeKurus: kurus.nullable() }),
    z.object({ mode: z.literal('varies') }),
  ]),
  delivery: z.object({ minDays: z.number().int().min(0).max(120), maxDays: z.number().int().min(0).max(120), unit: z.enum(['business', 'calendar']), sameDay: z.boolean() })
    .refine((d) => d.maxDays >= d.minDays, 'max_lt_min'),
  returns: z.object({ days: z.number().int().min(0).max(365), unit: z.enum(['business', 'calendar']) }),
  installments: z.object({ maxCount: z.number().int().min(1).max(36) }),
  payment_methods: z.object({ codes: z.array(z.enum(PAYMENT_CODES)).min(1).max(PAYMENT_CODES.length) }),
} as const;

export const factUpdateSchema = z.object({
  field: z.enum(['official_url', 'shipping', 'delivery', 'returns', 'installments', 'payment_methods']),
  value: z.unknown().nullable(),
  status: z.enum(['unverified', 'verified', 'rejected']),
  sourceUrl: httpsUrl.nullable().optional(),
  sourceNote: z.string().max(500).nullable().optional(),
  exceptions: z.array(exceptionSchema).max(10).default([]),
  recheckDays: z.number().int().min(1).max(365).default(90),
});

export const storeInputSchema = z.object({
  id: slugId.optional(),
  name: z.string().trim().min(1).max(80),
  url: httpsUrl,
  searchTemplate: z.string().trim().max(500).nullable().optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  descTr: z.string().trim().max(500).default(''),
  descEn: z.string().trim().max(500).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  categories: z.array(slugId).min(1).max(5),
  featured: z.enum(['none', 'editor_pick', 'sponsored']).default('none'),
  version: z.number().int().min(1).optional(),
});

export const storeStatusSchema = z.object({ status: z.enum(['draft', 'review', 'published', 'paused', 'archived']), version: z.number().int().min(1) });

export const conditionsSchema = z.object({
  newMembersOnly: z.boolean().nullable().default(null),
  bank: z.string().trim().max(120).nullable().default(null),
  appOnly: z.boolean().nullable().default(null),
  brandsOrCategories: z.string().trim().max(300).nullable().default(null),
  sellerScope: z.enum(['store_only', 'all_sellers', 'some_sellers']).nullable().default(null),
  stackable: z.boolean().nullable().default(null),
});

export const dealInputSchema = z.object({
  storeId: slugId,
  kind: z.enum(DEAL_KINDS),
  code: z.string().trim().min(1).max(64).nullable().optional(),
  titleTr: z.string().trim().min(3).max(140),
  titleEn: z.string().trim().max(140).default(''),
  termsTr: z.string().trim().max(2000).default(''),
  termsEn: z.string().trim().max(2000).default(''),
  sourceUrl: httpsUrl.nullable().optional(),
  targetUrl: httpsUrl.nullable().optional(),
  startDate: isoDate.nullable().optional(),
  lastDay: isoDate.nullable().optional(),
  openEnded: z.boolean().default(false),
  reviewDate: isoDate.nullable().optional(),
  verificationMethod: z.string().trim().max(300).nullable().optional(),
  minCartKurus: kurus.nullable().optional(),
  maxDiscountKurus: kurus.nullable().optional(),
  discountType: z.enum(['percent', 'fixed', 'free_shipping', 'other']),
  discountValue: z.number().int().min(0).max(1_000_000_00).nullable().optional(),
  conditions: conditionsSchema.default({ newMembersOnly: null, bank: null, appOnly: null, brandsOrCategories: null, sellerScope: null, stackable: null }),
  version: z.number().int().min(1).optional(),
}).superRefine((d, ctx) => {
  if (d.kind === 'code' && !d.code) ctx.addIssue({ code: 'custom', path: ['code'], message: 'code_required' });
  if (d.kind !== 'code' && d.code) ctx.addIssue({ code: 'custom', path: ['code'], message: 'code_only_for_code_kind' });
  if (d.discountType === 'percent' && d.discountValue != null && d.discountValue > 10000) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'percent_over_100' });
  if (!d.openEnded && !d.lastDay) ctx.addIssue({ code: 'custom', path: ['lastDay'], message: 'last_day_or_open_ended_required' });
  if (d.openEnded && d.lastDay) ctx.addIssue({ code: 'custom', path: ['lastDay'], message: 'open_ended_has_no_last_day' });
  if (d.openEnded && !d.reviewDate) ctx.addIssue({ code: 'custom', path: ['reviewDate'], message: 'review_date_required' });
  if (d.startDate && d.lastDay && d.lastDay < d.startDate) ctx.addIssue({ code: 'custom', path: ['lastDay'], message: 'ends_before_start' });
});

export const dealStatusSchema = z.object({ status: z.enum(DEAL_STATUSES), version: z.number().int().min(1), note: z.string().max(300).optional() });

export const categoryInputSchema = z.object({
  id: slugId.optional(),
  nameTr: z.string().trim().min(1).max(80),
  nameEn: z.string().trim().min(1).max(80),
  keywords: z.string().trim().max(500).default(''),
  sort: z.number().int().min(0).max(9999).default(0),
  status: z.enum(['published', 'hidden']).default('published'),
  version: z.number().int().min(1).optional(),
});

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
  displayName: z.string().trim().min(1).max(60),
  acceptPrivacy: z.literal(true),
  marketingOptIn: z.boolean().default(false),
});
export const loginSchema = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200), totp: z.string().max(10).optional() });

export const reviewSchema = z.object({ rating: z.number().int().min(1).max(5), body: z.string().trim().min(10).max(2000) });

export const submissionSchema = z.object({
  kind: z.enum(['contact', 'store_suggestion', 'wrong_info', 'review_report', 'appeal']),
  body: z.string().trim().min(5).max(4000),
  replyEmail: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
  storeId: slugId.nullable().optional(),
  dealId: z.string().max(80).nullable().optional(),
  reviewId: z.string().max(80).nullable().optional(),
  suggestedUrl: httpsUrl.nullable().optional(),
  consent: z.literal(true),
});

export const voteSchema = z.object({ worked: z.boolean() });
export const cartSchema = z.object({ amountKurus: kurus, dealIds: z.array(z.string().max(80)).min(1).max(20) });
export const favoritesMergeSchema = z.object({ storeIds: z.array(slugId).max(500) });

export const catalogImportSchema = z.object({
  schemaVersion: z.literal(1),
  categories: z.array(z.object({ id: slugId, nameTr: z.string().max(80), nameEn: z.string().max(80), keywords: z.string().max(500).default(''), sort: z.number().int().default(0) })).max(500),
  stores: z.array(z.object({
    id: slugId, name: z.string().max(80), url: httpsUrl, searchTemplate: z.string().max(500).nullable(), brandColor: z.string().nullable(),
    descTr: z.string().max(500), descEn: z.string().max(500), tags: z.array(z.string().max(40)).max(20), categories: z.array(slugId).min(1).max(5),
  })).max(20000),
});

export type StoreInput = z.infer<typeof storeInputSchema>;
export type DealInput = z.infer<typeof dealInputSchema>;
