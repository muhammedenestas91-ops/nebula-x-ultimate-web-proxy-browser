-- Kimlik tabloları ("user", session, account, verification, twoFactor) Better Auth tarafından önceden oluşturulur.
CREATE TABLE category (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name_tr TEXT NOT NULL CHECK (name_tr <> ''), name_en TEXT NOT NULL CHECK (name_en <> ''),
  keywords TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1)), sort INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE store (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL CHECK (name <> ''),
  url TEXT NOT NULL CHECK (url LIKE 'https://%'), search_url TEXT NOT NULL DEFAULT '' CHECK (search_url = '' OR search_url LIKE 'https://%{q}%'),
  desc_tr TEXT NOT NULL DEFAULT '', desc_en TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  brand_color TEXT NOT NULL DEFAULT '#4B5563', placement TEXT NOT NULL DEFAULT 'none' CHECK (placement IN ('none','editor','sponsored')),
  status TEXT NOT NULL DEFAULT 'review' CHECK (status IN ('review','published','archived')),
  version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
  legacy TEXT CHECK (legacy IS NULL OR json_valid(legacy)) -- v3.2'nin doğrulanmamış iddiaları; yalnızca editör görür
) STRICT;
CREATE INDEX store_status ON store (status);

CREATE TABLE store_category (
  store_id TEXT NOT NULL REFERENCES store (id) ON DELETE CASCADE, category_id TEXT NOT NULL REFERENCES category (id) ON DELETE RESTRICT,
  sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (store_id, category_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX store_category_cat ON store_category (category_id);

-- Her satır tek bir alanın kaynaklı doğrulamasıdır. Satır yoksa bilgi "bilinmiyor"dur.
CREATE TABLE store_term (
  store_id TEXT NOT NULL REFERENCES store (id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('address','delivery','shipping','returns','installments','payments')),
  value TEXT NOT NULL CHECK (json_valid(value)), source_url TEXT NOT NULL CHECK (source_url LIKE 'https://%'),
  checked_by TEXT NOT NULL, checked_at INTEGER NOT NULL, recheck_at INTEGER NOT NULL CHECK (recheck_at > checked_at),
  note_tr TEXT NOT NULL DEFAULT '', note_en TEXT NOT NULL DEFAULT '', PRIMARY KEY (store_id, field)
) STRICT, WITHOUT ROWID;
CREATE INDEX store_term_recheck ON store_term (recheck_at);

CREATE TABLE deal (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, store_id TEXT NOT NULL REFERENCES store (id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('coupon','auto','shipping','general')),
  title_tr TEXT NOT NULL, title_en TEXT NOT NULL DEFAULT '', summary_tr TEXT NOT NULL DEFAULT '', summary_en TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', target_url TEXT NOT NULL,
  starts_at INTEGER, ends_at INTEGER, open_ended INTEGER NOT NULL DEFAULT 0 CHECK (open_ended IN (0,1)), review_at INTEGER,
  checked_at INTEGER, checked_by TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT 'unknown' CHECK (method IN ('source_page','checkout','partner','unknown')),
  currency TEXT NOT NULL DEFAULT 'TRY' CHECK (currency = 'TRY'),
  discount_kind TEXT NOT NULL CHECK (discount_kind IN ('percent','fixed','none','unknown')), discount_value INTEGER CHECK (discount_value > 0),
  min_basket_state TEXT NOT NULL CHECK (min_basket_state IN ('none','amount','unknown')), min_basket INTEGER CHECK (min_basket > 0),
  cap_state TEXT NOT NULL CHECK (cap_state IN ('none','amount','unknown')), cap INTEGER CHECK (cap > 0),
  stackable TEXT NOT NULL CHECK (stackable IN ('yes','no','unknown')), new_member TEXT NOT NULL CHECK (new_member IN ('yes','no','unknown')),
  app_only TEXT NOT NULL CHECK (app_only IN ('yes','no','unknown')), bank TEXT NOT NULL DEFAULT '', membership TEXT NOT NULL DEFAULT '',
  scope_tr TEXT NOT NULL DEFAULT '', scope_en TEXT NOT NULL DEFAULT '', exclusions_tr TEXT NOT NULL DEFAULT '', exclusions_en TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved','paused','rejected')),
  version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
  CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at),
  CHECK (NOT (open_ended = 1 AND ends_at IS NOT NULL)),
  CHECK (type <> 'coupon' OR code <> '' OR status IN ('draft','rejected')),
  CHECK (type = 'coupon' OR code = ''),
  CHECK ((discount_kind IN ('percent','fixed')) = (discount_value IS NOT NULL)),
  CHECK (discount_kind <> 'percent' OR discount_value <= 10000),
  CHECK ((min_basket_state = 'amount') = (min_basket IS NOT NULL)), CHECK ((cap_state = 'amount') = (cap IS NOT NULL))
) STRICT;
CREATE INDEX deal_store ON deal (store_id);
CREATE INDEX deal_window ON deal (status, ends_at);

CREATE TABLE deal_vote (
  deal_id TEXT NOT NULL REFERENCES deal (id) ON DELETE CASCADE, voter TEXT NOT NULL, worked INTEGER NOT NULL CHECK (worked IN (0,1)),
  at INTEGER NOT NULL, PRIMARY KEY (deal_id, voter)
) STRICT, WITHOUT ROWID;

CREATE TABLE favorite (
  user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE, store_id TEXT NOT NULL REFERENCES store (id) ON DELETE CASCADE,
  at INTEGER NOT NULL, PRIMARY KEY (user_id, store_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE review (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES store (id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), body TEXT NOT NULL CHECK (length(body) BETWEEN 10 AND 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','hidden')), reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (store_id, user_id)
) STRICT;
CREATE INDEX review_status ON review (status, store_id);
CREATE INDEX review_user ON review (user_id);

CREATE TABLE ticket (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, idempotency_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('contact','suggest_store','wrong_info','broken_link','review_report','review_appeal','privacy')),
  name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', message TEXT NOT NULL,
  store_id TEXT REFERENCES store (id) ON DELETE SET NULL, deal_id TEXT REFERENCES deal (id) ON DELETE SET NULL, review_id TEXT REFERENCES review (id) ON DELETE SET NULL,
  user_id TEXT REFERENCES "user" (id) ON DELETE SET NULL, url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved','rejected')), outcome TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX ticket_status ON ticket (status, created_at);

CREATE TABLE content_draft (
  entity TEXT NOT NULL CHECK (entity IN ('store','deal')), entity_id TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)),
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (entity, entity_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE content_revision (
  id INTEGER PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)),
  status TEXT NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX content_revision_entity ON content_revision (entity, entity_id, id);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('ok','denied','failed')), detail TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX audit_at ON audit_log (at);

-- Yalnızca günlük toplamlar: kişi, IP, sorgu veya oturum bilgisi tutulmaz.
CREATE TABLE event_daily (
  day TEXT NOT NULL, name TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name, target)
) STRICT, WITHOUT ROWID;
CREATE TABLE import_issue (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, source TEXT NOT NULL, record TEXT NOT NULL, problem TEXT NOT NULL, UNIQUE (source, record, problem)
) STRICT;
