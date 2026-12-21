// DEMO/TEST verisi. Üretimde çalışmaz. Tüm kayıtlar is_demo=1 olarak işaretlenir ve sayfada "DEMO ORTAMI" bandı görünür.
// Kaynak: v3.2 metinlerinden türetilmiş ÖRNEK koşullar + örnek kampanyalar. Gerçek doğrulama yerine geçmez.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { loadConfig, loadDotEnv } from '../src/server/config.ts';
import { openDb, migrate, all, get, run, tx, type DB } from '../src/server/db.ts';
import { importLegacy } from '../src/server/legacy-import.ts';
import { hashPassword } from '../src/server/auth.ts';
import { addDays, endExclusiveFromLastDay, istanbulDate, istanbulStartOfDay } from '../src/shared/time.ts';

export async function seedDemo(db: DB, nowIso: string, staffPassword: string) {
  migrate(db);
  importLegacy(db, readFileSync(new URL('../legacy/v3.2/data.js', import.meta.url), 'utf8'), nowIso);
  const checked = addDays(nowIso, -5);
  const due = addDays(nowIso, 85);
  const staleDue = addDays(nowIso, -2);
  const pw = await hashPassword(staffPassword);
  tx(db, () => {
    const users = [
      { email: 'admin@demo.invalid', name: 'Demo Yönetici', role: 'admin' },
      { email: 'editor@demo.invalid', name: 'Demo Editör', role: 'editor' },
      { email: 'moderator@demo.invalid', name: 'Demo Moderatör', role: 'moderator' },
      { email: 'uye@demo.invalid', name: 'Demo Üye', role: 'member' },
      { email: 'uye2@demo.invalid', name: 'Ayşe (demo)', role: 'member' },
    ];
    for (const u of users) {
      if (get(db, 'SELECT 1 FROM users WHERE email = ?', u.email)) continue;
      run(db, 'INSERT INTO users (id, email, email_verified_at, password_hash, display_name, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', randomUUID(), u.email, nowIso, pw, u.name, u.role, nowIso, nowIso);
    }
    const editorId = get<{ id: string }>(db, "SELECT id FROM users WHERE email = 'editor@demo.invalid'")!.id;

    const stores = all<{ id: string; url: string }>(db, 'SELECT id, url FROM stores ORDER BY id');
    stores.forEach((s, i) => {
      const facts = all<{ id: number; field: string; value_json: string | null; raw_text: string | null }>(db, 'SELECT id, field, value_json, raw_text FROM store_facts WHERE store_id = ? AND superseded_at IS NULL', s.id);
      for (const f of facts) {
        let value: unknown = f.value_json ? JSON.parse(f.value_json) : null;
        const raw = f.raw_text ?? '';
        if (f.field === 'delivery') {
          const m = raw.match(/(\d+)\s*-\s*(\d+)/) ?? raw.match(/(\d+)\s*Gün/);
          const same = /Aynı Gün/i.test(raw);
          value = m ? { minDays: Number(m[1]), maxDays: Number(m[2] ?? m[1]), unit: 'business', sameDay: same } : same ? { minDays: 0, maxDays: 0, unit: 'calendar', sameDay: true } : null;
        }
        if (f.field === 'returns') { const m = raw.match(/(\d+)/); value = m ? { days: Number(m[1]), unit: 'calendar' } : null; }
        if (f.field === 'installments') { const m = raw.match(/(\d+)/); value = /Tek/i.test(raw) ? { maxCount: 1 } : m ? { maxCount: Number(m[1]) } : null; }
        if (value == null) continue;
        // Gerçekçilik için: bazı alanlar doğrulanmamış veya eskimiş kalır
        let status = 'verified', recheck = due;
        if (f.field === 'returns' && i % 9 === 4) status = 'unverified';
        if (f.field === 'shipping' && i % 11 === 3) recheck = staleDue;
        run(db, 'UPDATE store_facts SET superseded_at = ? WHERE id = ?', nowIso, f.id);
        const exceptions = f.field === 'shipping' && i % 5 === 0 ? [{ type: 'marketplace_seller', tr: 'Pazaryeri satıcılarının ürünlerinde kargo koşulu satıcıya göre değişebilir.', en: 'For marketplace sellers, shipping terms may vary by seller.' }] : [];
        run(db, `INSERT INTO store_facts (store_id, field, value_json, raw_text, exceptions, status, source_url, source_note, checked_by, checked_at, recheck_due, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          s.id, f.field, JSON.stringify(value), f.raw_text, JSON.stringify(exceptions), status, status === 'verified' ? s.url : null, 'DEMO — örnek veri, gerçek kontrol değildir',
          status === 'verified' ? editorId : null, status === 'verified' ? checked : null, status === 'verified' ? recheck : null, nowIso);
      }
      run(db, "UPDATE stores SET status = 'published', is_demo = 1, published_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, s.id);
    });
    // Birkaç mağaza farklı durumda: yayından kaldırılmış (410) ve inceleme kuyruğunda
    run(db, "UPDATE stores SET status = 'paused' WHERE id = 'sinerji'");
    run(db, "UPDATE stores SET status = 'review' WHERE id = 'gaming-gen'");

    // Kampanyalar: eski taslaklar demo olarak yapılandırılır ve yayınlanır (eski tarihliler süresi dolmuş kalır)
    const cond = (o: Record<string, unknown> = {}) => JSON.stringify({ newMembersOnly: false, bank: null, appOnly: false, brandsOrCategories: null, sellerScope: 'all_sellers', stackable: false, ...o });
    const legacyShape: Record<string, Partial<{ min: number; max: number; scope: string; bank: string; type: string; value: number; kind: string }>> = {
      'deal-1': { min: 75000, max: 15000, scope: 'Moda ve giyim' },
      'deal-2': { scope: 'Seçili elektronik ürünler' },
      'deal-3': { kind: 'general', type: 'other' },
      'deal-4': { scope: 'Mutfak ve sofra' },
      'deal-5': { min: 50000, bank: 'Gratis Kart sahipleri' },
      'deal-6': { min: 150000 },
      'deal-8': { min: 100000 },
      'deal-9': { min: 500000 },
    };
    for (const d of all<{ id: string; legacy_id: string; store_id: string; discount_type: string; discount_value: number | null }>(db, 'SELECT id, legacy_id, store_id, discount_type, discount_value FROM deals WHERE legacy_id IS NOT NULL')) {
      const sh = legacyShape[d.legacy_id] ?? {};
      run(db, `UPDATE deals SET status = 'published', is_demo = 1, source_url = target_url, verification_method = 'DEMO — örnek', last_checked_at = ?, min_cart_kurus = ?, max_discount_kurus = ?, conditions = ?,
        kind = CASE WHEN ? = 'general' THEN 'general' ELSE kind END, code = CASE WHEN ? = 'general' THEN NULL ELSE code END WHERE id = ?`,
        checked, sh.min ?? null, sh.max ?? null, cond({ brandsOrCategories: sh.scope ?? null, bank: sh.bank ?? null }), sh.kind ?? '', sh.kind ?? '', d.id);
    }
    const today = istanbulDate(new Date(nowIso));
    const later = istanbulDate(new Date(addDays(nowIso, 20)));
    const extra = [
      { store: 'vatan', kind: 'code', code: 'VtnKulak150', title: 'Kulaklık ve aksesuarda %20 indirim', terms: '1.000 TL ve üzeri kulaklık ve ses ürünlerinde geçerlidir. İndirim en fazla 150 TL. Outlet ürünleri hariç.', min: 100000, max: 15000, type: 'percent', value: 2000, last: later, c: { brandsOrCategories: 'Kulaklık ve ses ürünleri (outlet hariç)' } },
      { store: 'teknosa', kind: 'code', code: 'TEKNO-SES', title: 'Kablosuz kulaklıkta 250 TL indirim', terms: '2.500 TL ve üzeri kablosuz kulaklık alışverişlerinde. Yalnızca teknosa.com satıcılı ürünlerde.', min: 250000, max: null, type: 'fixed', value: 25000, last: later, c: { sellerScope: 'store_only', bank: null } },
      { store: 'mediamarkt', kind: 'auto_cart', code: null, title: 'Seçili kulaklıklarda sepette %10', terms: 'Kod gerekmez; indirim sepette otomatik uygulanır. Belirli bankaların kredi kartlarıyla ek taksit seçenekleri ayrıca değişebilir.', min: null, max: 30000, type: 'percent', value: 1000, last: today, c: { brandsOrCategories: 'Seçili kulaklık modelleri' } },
      { store: 'samsung-tr', kind: 'free_shipping', code: null, title: 'Tüm siparişlerde ücretsiz kargo', terms: 'Kampanya süresince alt limit olmadan ücretsiz kargo.', min: null, max: null, type: 'free_shipping', value: null, last: later, c: {} },
      { store: 'trendyol', kind: 'code', code: 'YENIUYE100', title: 'Yeni üyelere 100 TL', terms: 'İlk siparişte 500 TL ve üzeri alışverişte geçerlidir. Mobil uygulamada kullanılabilir.', min: 50000, max: null, type: 'fixed', value: 10000, last: later, c: { newMembersOnly: true, appOnly: true, sellerScope: 'some_sellers' } },
      { store: 'apple-tr', kind: 'general', code: null, title: 'Eğitim indirimi', terms: 'Öğrenci ve eğitimcilere yönelik; uygunluk mağaza tarafından doğrulanır.', min: null, max: null, type: 'other', value: null, last: null, open: true, c: {} },
    ];
    for (const e of extra) {
      if (get(db, 'SELECT 1 FROM deals WHERE slug = ?', `${e.store}-demo-${e.code ?? e.kind}`.toLowerCase())) continue;
      const st = get<{ url: string }>(db, 'SELECT url FROM stores WHERE id = ?', e.store)!;
      run(db, `INSERT INTO deals (id, slug, store_id, kind, code, title_tr, title_en, terms_tr, terms_en, source_url, target_url, starts_at, ends_at, open_ended, review_due, last_checked_at, verification_method,
          min_cart_kurus, max_discount_kurus, discount_type, discount_value, conditions, status, is_demo, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'published', 1, ?, ?)`,
        randomUUID(), `${e.store}-demo-${e.code ?? e.kind}`.toLowerCase(), e.store, e.kind, e.code, e.title, '', e.terms, '', st.url, st.url, istanbulStartOfDay(istanbulDate(new Date(addDays(nowIso, -3)))),
        e.last ? endExclusiveFromLastDay(e.last) : null, (e as any).open ? 1 : 0, (e as any).open ? endExclusiveFromLastDay(later) : null, checked, 'DEMO — örnek',
        e.min, e.max, e.type, e.value, cond(e.c), nowIso, nowIso);
    }
    // Örnek oylar ve değerlendirmeler (demo)
    const members = all<{ id: string }>(db, "SELECT id FROM users WHERE role = 'member'");
    const someDeal = get<{ id: string }>(db, "SELECT id FROM deals WHERE code = 'VtnKulak150'");
    if (someDeal) members.forEach((m, i) => run(db, 'INSERT OR IGNORE INTO deal_votes (deal_id, voter_key, worked, created_at, updated_at) VALUES (?,?,?,?,?)', someDeal.id, `u:${m.id}`, i % 2 === 0 ? 1 : 0, nowIso, nowIso));
    const rev = [['vatan', 5, 'Kulaklık siparişim iki iş gününde geldi, paketleme özenliydi.'], ['teknosa', 4, 'Mağazadan teslim seçeneği işime yaradı; iade süreci de sorunsuzdu.']] as const;
    rev.forEach(([store, rating, body], i) => run(db, "INSERT OR IGNORE INTO reviews (id, store_id, user_id, rating, body, status, is_demo, created_at, updated_at) VALUES (?,?,?,?,?, 'published', 1, ?, ?)",
      randomUUID(), store, members[i % members.length].id, rating, body, addDays(nowIso, -10 + i), addDays(nowIso, -10 + i)));
    run(db, "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('demo', 'true', ?)", nowIso);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadDotEnv();
  const cfg = loadConfig();
  if (cfg.mode === 'production') { console.error('seed-demo üretimde çalıştırılamaz (APP_MODE=production).'); process.exit(1); }
  const pw = process.env.DEMO_STAFF_PASSWORD;
  if (!pw || pw.length < 10) { console.error('DEMO_STAFF_PASSWORD ortam değişkeni (en az 10 karakter) gerekli. Demo hesapları: admin@demo.invalid, editor@demo.invalid, moderator@demo.invalid, uye@demo.invalid'); process.exit(2); }
  const db = openDb(cfg.databasePath);
  await seedDemo(db, new Date().toISOString(), pw);
  console.log('Demo verisi yüklendi (is_demo=1). Bu veritabanını üretimde kullanmayın; sunucu üretim modunda reddeder.');
  db.close();
}
