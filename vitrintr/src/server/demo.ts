import type { Db } from './db.ts';
import type { Auth } from './auth.ts';
import { Catalog } from './catalog.ts';
import { Content } from './content.ts';
import { importLegacy, legacyContent, suggestTerms, type LegacyFile } from './legacy.ts';
import type { DealContent, Role, Terms } from '../shared/types.ts';
import { addDays, DAY, dayStart, istanbulDate, lastDayToEnd } from '../shared/time.ts';

export const DEMO_PASSWORD = 'demo-parola-2026';
export async function createUser(db: Db, auth: Auth, u: { id: string; name: string; email: string; role: Role; password: string }, now: number) {
  const iso = new Date(now).toISOString();
  db.run('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, role, suspended) VALUES (?,?,?,1,?,?,?,0)', u.id, u.name, u.email.toLowerCase(), iso, iso, u.role);
  db.run('INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?)', `acc-${u.id}`, u.id, 'credential', u.id, await auth.hash(u.password), iso, iso);
}

export async function seedDemo(db: Db, auth: Auth, file: LegacyFile, now: number) {
  importLegacy(db, file, now);
  const cat = new Catalog(db, () => now), content = new Content(db, cat);
  for (const [id, name, role] of [['demo-uye', 'Demo Üye', 'member'], ['demo-uye2', 'Demo Üye İki', 'member'], ['demo-editor', 'Demo Editör', 'editor'], ['demo-moderator', 'Demo Moderatör', 'moderator'], ['demo-yonetici', 'Demo Yönetici', 'admin']] as const) {
    await createUser(db, auth, { id, name, email: `${id}@example.com`, role, password: DEMO_PASSWORD }, now);
  }
  file.stores.forEach((s, i) => {
    const terms: Record<string, unknown> = {};
    const meta = { sourceUrl: s.url, checkedAt: now - 3 * DAY, checkedBy: 'Demo Editör', recheckAt: now + 60 * DAY, note: { tr: '', en: '' } };
    for (const [f, value] of Object.entries({ address: { official: true }, ...suggestTerms(s) })) {
      if (f !== 'address' && i % 9 === 8) continue; // Bazı mağazalar bilerek "bilinmiyor" kalır.
      if (f === 'delivery') (value as { unit: string }).unit = 'business';
      if (f === 'payments') (value as { notAccepted: string[] }).notAccepted = ['card', 'troy', 'cod', 'wallet', 'bank'].filter((p) => !s.paymentMethods!.includes(p));
      terms[f] = { ...meta, value, ...(f === 'returns' && i % 11 === 10 ? { checkedAt: now - 200 * DAY, recheckAt: now - DAY } : {}) };
    }
    content.saveStore(s.id, { ...legacyContent(s), terms: terms as Terms }, 1, 'demo');
    content.publishStore(s.id, 2, 'demo');
  });

  const today = istanbulDate(now), bi = (tr = '', en = '') => ({ tr, en });
  const base = (storeId: string): DealContent => ({
    storeId, type: 'coupon', title: bi(), summary: bi(), code: '', sourceUrl: cat.store(storeId)!.url, targetUrl: cat.store(storeId)!.url,
    startsAt: dayStart(addDays(today, -5)), endsAt: lastDayToEnd(addDays(today, 20)), openEnded: false, reviewAt: null, checkedAt: now - DAY, checkedBy: 'Demo Editör', method: 'source_page', currency: 'TRY',
    discountKind: 'none', discountValue: null, minBasketState: 'none', minBasket: null, capState: 'none', cap: null, stackable: 'no', newMember: 'no', appOnly: 'no', bank: '', membership: '', scope: bi(), exclusions: bi(),
  });
  const deals: DealContent[] = [
    { ...base('hepsiburada'), title: bi('Teknolojide %20 indirim', '20% off tech'), summary: bi('1.000 TL ve üzeri teknoloji alışverişlerinde sepette %20, en çok 150 TL.', '20% off tech orders from 1,000 TL, up to 150 TL.'), code: 'DemoTekno20', discountKind: 'percent', discountValue: 2000, minBasketState: 'amount', minBasket: 100_000, capState: 'amount', cap: 15_000, exclusions: bi('Altın, hediye kartı ve pazaryeri satıcılarının ürünlerinde geçmez.', 'Not valid on gold, gift cards or marketplace sellers.') },
    { ...base('trendyol'), title: bi('Modada 100 TL indirim', '100 TL off fashion'), summary: bi('750 TL ve üzeri moda alışverişlerinde.', 'On fashion orders from 750 TL.'), code: 'DEMO100', endsAt: lastDayToEnd(today), discountKind: 'fixed', discountValue: 10_000, minBasketState: 'amount', minBasket: 75_000, scope: bi('Yalnızca moda kategorisi', 'Fashion category only') },
    { ...base('trendyol'), type: 'shipping', title: bi('Ücretsiz kargo', 'Free shipping'), summary: bi('Seçili satıcılarda ücretsiz kargo.', 'Free shipping from selected sellers.'), minBasketState: 'unknown', stackable: 'unknown' },
    { ...base('teknosa'), type: 'auto', title: bi('Sepette 300 TL indirim', '300 TL off at checkout'), summary: bi('3.000 TL üzeri sepette kendiliğinden uygulanır.', 'Applied automatically from 3,000 TL.'), discountKind: 'fixed', discountValue: 30_000, minBasketState: 'amount', minBasket: 300_000 },
    { ...base('gratis'), title: bi('Karta özel %10', '10% with card'), summary: bi('Üst sınırı kaynakta belirtilmemiş.', 'Cap is not stated at the source.'), code: 'DEMO10', discountKind: 'percent', discountValue: 1000, minBasketState: 'amount', minBasket: 50_000, capState: 'unknown', membership: 'Gratis Kart' },
    { ...base('decathlon'), type: 'general', title: bi('Outdoor ürünlerinde kampanya', 'Outdoor campaign'), summary: bi('Kampanya sayfasındaki ürünlerde geçerli.', 'Valid on campaign page products.'), endsAt: null, openEnded: true, reviewAt: now + 30 * DAY, discountKind: 'unknown', stackable: 'unknown', newMember: 'unknown', appOnly: 'unknown' },
  ];
  for (const d of deals) { const id = content.createDeal(d, 'demo'); content.transitionDeal(id, 'in_review', 1, 'demo'); content.transitionDeal(id, 'approved', 2, 'demo'); }
  const expired = content.createDeal({ ...base('flo'), title: bi('Süresi dolmuş örnek', 'Expired sample'), code: 'ESKI30', discountKind: 'percent', discountValue: 3000 }, 'demo');
  db.run("UPDATE deal SET status = 'approved', ends_at = ? WHERE id = ?", dayStart(today), expired);
  for (const [store, user, rating, body] of [['hepsiburada', 'demo-uye', 5, 'Örnek yorum: paket sağlam geldi, iade süreci açıktı.'], ['hepsiburada', 'demo-uye2', 3, 'Örnek yorum: teslimat söylenenden bir gün geç oldu.']] as const) {
    db.run("INSERT INTO review (id, store_id, user_id, rating, body, status, created_at, updated_at) VALUES (?,?,?,?,?,'published',?,?)", `demo-${store}-${user}`, store, user, rating, body, now - DAY, now - DAY);
  }
  return { magaza: file.stores.length, kampanya: deals.length + 1, hesaplar: 'demo-uye / demo-editor / demo-moderator / demo-yonetici @example.com', parola: DEMO_PASSWORD };
}
