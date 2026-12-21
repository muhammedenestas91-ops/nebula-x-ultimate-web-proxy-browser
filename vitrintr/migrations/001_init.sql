-- VitrinTR v4 ilk şema. Zamanlar UTC ISO-8601 metin (ör. 2026-12-21T10:00:00.000Z).
-- Para: tam sayı kuruş. Yüzde: baz puan (%1 = 100).

CREATE TABLE categories (
  id          TEXT PRIMARY KEY CHECK (id GLOB '[a-z0-9]*' AND length(id) BETWEEN 2 AND 60),
  name_tr     TEXT NOT NULL CHECK (length(name_tr) BETWEEN 1 AND 80),
  name_en     TEXT NOT NULL CHECK (length(name_en) BETWEEN 1 AND 80),
  keywords    TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden')),
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE users (
  id                TEXT PRIMARY KEY,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(email) BETWEEN 3 AND 254),
  email_verified_at TEXT,
  password_hash     TEXT NOT NULL,
  display_name      TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 60),
  role              TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','editor','moderator','admin')),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  mfa_secret        TEXT,
  mfa_enabled       INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0,1)),
  history_enabled   INTEGER NOT NULL DEFAULT 1 CHECK (history_enabled IN (0,1)),
  marketing_opt_in  INTEGER NOT NULL DEFAULT 0 CHECK (marketing_opt_in IN (0,1)),
  notify_opt_in     INTEGER NOT NULL DEFAULT 0 CHECK (notify_opt_in IN (0,1)),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE sessions (
  id_hash     TEXT PRIMARY KEY,            -- çerezdeki rastgele değerin SHA-256 özeti
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token  TEXT NOT NULL,
  mfa_passed  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE email_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify_email','password_reset')),
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE stores (
  id               TEXT PRIMARY KEY CHECK (id GLOB '[a-z0-9]*' AND length(id) BETWEEN 2 AND 80),
  name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  official_domain  TEXT NOT NULL,
  url              TEXT NOT NULL CHECK (url LIKE 'https://%'),
  search_template  TEXT CHECK (search_template IS NULL OR search_template LIKE 'https://%{q}%'),
  brand_color      TEXT CHECK (brand_color IS NULL OR (length(brand_color) = 7 AND brand_color LIKE '#%')),
  desc_tr          TEXT NOT NULL DEFAULT '',
  desc_en          TEXT NOT NULL DEFAULT '',
  tags             TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  status           TEXT NOT NULL DEFAULT 'review' CHECK (status IN ('draft','review','published','paused','archived')),
  featured         TEXT NOT NULL DEFAULT 'none' CHECK (featured IN ('none','editor_pick','sponsored')),
  legacy_id        TEXT UNIQUE,
  is_demo          INTEGER NOT NULL DEFAULT 0,
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  published_at     TEXT
);
CREATE INDEX stores_status ON stores(status);
CREATE UNIQUE INDEX stores_domain ON stores(official_domain);

CREATE TABLE store_categories (
  store_id    TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  is_primary  INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  PRIMARY KEY (store_id, category_id)
);
CREATE INDEX store_categories_cat ON store_categories(category_id);

-- Koşul ve kaynak geçmişi: her değişiklik yeni satır; geçerli olan superseded_at IS NULL.
CREATE TABLE store_facts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id      TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  field         TEXT NOT NULL CHECK (field IN ('official_url','shipping','delivery','returns','installments','payment_methods')),
  value_json    TEXT CHECK (value_json IS NULL OR json_valid(value_json)),
  raw_text      TEXT,                       -- içe aktarılan özgün metin (yorumlanmadan)
  exceptions    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(exceptions)),
  status        TEXT NOT NULL CHECK (status IN ('unverified','verified','rejected')),
  source_url    TEXT,
  source_note   TEXT,
  checked_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  checked_at    TEXT,
  recheck_due   TEXT,
  created_at    TEXT NOT NULL,
  superseded_at TEXT,
  CHECK (status <> 'verified' OR (source_url IS NOT NULL AND checked_at IS NOT NULL AND recheck_due IS NOT NULL))
);
CREATE UNIQUE INDEX store_facts_current ON store_facts(store_id, field) WHERE superseded_at IS NULL;
CREATE INDEX store_facts_recheck ON store_facts(recheck_due) WHERE superseded_at IS NULL AND status = 'verified';

CREATE TABLE deals (
  id                  TEXT PRIMARY KEY,
  slug                TEXT NOT NULL UNIQUE,
  store_id            TEXT NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
  kind                TEXT NOT NULL CHECK (kind IN ('code','auto_cart','free_shipping','general')),
  code                TEXT CHECK (code IS NULL OR length(code) BETWEEN 1 AND 64),
  title_tr            TEXT NOT NULL CHECK (length(title_tr) BETWEEN 1 AND 140),
  title_en            TEXT NOT NULL DEFAULT '',
  terms_tr            TEXT NOT NULL DEFAULT '',
  terms_en            TEXT NOT NULL DEFAULT '',
  source_url          TEXT,
  target_url          TEXT NOT NULL CHECK (target_url LIKE 'https://%'),
  starts_at           TEXT,
  ends_at             TEXT,                 -- hariç
  open_ended          INTEGER NOT NULL DEFAULT 0 CHECK (open_ended IN (0,1)),
  review_due          TEXT,
  last_checked_at     TEXT,
  verification_method TEXT,
  min_cart_kurus      INTEGER CHECK (min_cart_kurus IS NULL OR min_cart_kurus >= 0),
  max_discount_kurus  INTEGER CHECK (max_discount_kurus IS NULL OR max_discount_kurus >= 0),
  currency            TEXT NOT NULL DEFAULT 'TRY' CHECK (currency = 'TRY'),
  discount_type       TEXT NOT NULL CHECK (discount_type IN ('percent','fixed','free_shipping','other')),
  discount_value      INTEGER CHECK (discount_value IS NULL OR discount_value >= 0),
  conditions          TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(conditions)),
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','scheduled','published','paused','expired','rejected')),
  legacy_id           TEXT UNIQUE,
  is_demo             INTEGER NOT NULL DEFAULT 0,
  version             INTEGER NOT NULL DEFAULT 1,
  created_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  CHECK (kind <> 'code' OR code IS NOT NULL),
  CHECK (kind = 'code' OR code IS NULL),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at),
  CHECK (discount_type <> 'percent' OR discount_value IS NULL OR discount_value <= 10000)
);
CREATE INDEX deals_store ON deals(store_id, status);
CREATE INDEX deals_live ON deals(status, ends_at);

CREATE TABLE deal_votes (
  deal_id    TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  voter_key  TEXT NOT NULL,          -- üye kimliği veya anonim çerezin özeti
  worked     INTEGER NOT NULL CHECK (worked IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (deal_id, voter_key)
);

CREATE TABLE favorites (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id   TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, store_id)
);

CREATE TABLE reviews (
  id         TEXT PRIMARY KEY,
  store_id   TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 10 AND 2000),
  status     TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','pending')),
  moderation_reason TEXT,
  is_demo    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (store_id, user_id)
);
CREATE INDEX reviews_store ON reviews(store_id, status);

-- İletişim, mağaza önerisi, yanlış bilgi, yorum şikâyeti, itiraz → tek yönetim kuyruğu
CREATE TABLE submissions (
  id              TEXT PRIMARY KEY,
  tracking_no     TEXT NOT NULL UNIQUE,
  kind            TEXT NOT NULL CHECK (kind IN ('contact','store_suggestion','wrong_info','review_report','appeal')),
  store_id        TEXT REFERENCES stores(id) ON DELETE SET NULL,
  deal_id         TEXT REFERENCES deals(id) ON DELETE SET NULL,
  review_id       TEXT REFERENCES reviews(id) ON DELETE SET NULL,
  user_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
  reply_email     TEXT,
  body            TEXT NOT NULL CHECK (length(body) BETWEEN 5 AND 4000),
  suggested_url   TEXT,
  status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved','rejected')),
  priority        INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL UNIQUE,
  handled_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  is_demo         INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX submissions_status ON submissions(status, created_at);

-- Yayın öncesi/sonrası anlık görüntüler: geri alma ve değişiklik geçmişi
CREATE TABLE revisions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('store','deal','category','settings')),
  entity_id   TEXT NOT NULL,
  version     INTEGER NOT NULL,
  snapshot    TEXT NOT NULL CHECK (json_valid(snapshot)),
  actor_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  note        TEXT,
  created_at  TEXT NOT NULL,
  UNIQUE (entity_type, entity_id, version)
);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  actor_id    TEXT,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  result      TEXT NOT NULL CHECK (result IN ('ok','denied','error')),
  detail      TEXT CHECK (detail IS NULL OR json_valid(detail))
);
CREATE INDEX audit_at ON audit_log(at);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL
);

-- Kişisel veri içermeyen günlük olay sayaçları
CREATE TABLE analytics_daily (
  day    TEXT NOT NULL,
  event  TEXT NOT NULL CHECK (event IN ('search','search_no_result','compare_add','compare_view','code_copy','outbound_store','outbound_search','deal_view','store_view')),
  dim    TEXT NOT NULL DEFAULT '',   -- yalnızca herkese açık kimlik (mağaza/kategori), asla sorgu metni veya kullanıcı
  count  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, dim)
);

CREATE TABLE idempotency (
  key        TEXT PRIMARY KEY,
  scope      TEXT NOT NULL,
  status     INTEGER NOT NULL,
  response   TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE mail_outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at    TEXT
);

CREATE TABLE import_runs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT NOT NULL,
  source_sha TEXT NOT NULL,
  report     TEXT NOT NULL CHECK (json_valid(report)),
  created_at TEXT NOT NULL
);
