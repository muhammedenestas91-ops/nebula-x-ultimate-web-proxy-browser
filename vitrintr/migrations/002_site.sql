-- Özgün ön yüzün yönetilebilir alanları: duyuru, karşılama metni, fotoğraflar, "faydalı" oyu.
ALTER TABLE store ADD COLUMN photo TEXT NOT NULL DEFAULT '' CHECK (photo = '' OR photo LIKE 'https://images.unsplash.com/%');
ALTER TABLE category ADD COLUMN photo TEXT NOT NULL DEFAULT '' CHECK (photo = '' OR photo LIKE 'https://images.unsplash.com/%');
-- Daha önce aktarılmış mağazaların fotoğrafı, saklanan v3.2 kaydından doldurulur.
UPDATE store SET photo = json_extract(legacy, '$.photo') WHERE legacy IS NOT NULL AND json_extract(legacy, '$.photo') LIKE 'https://images.unsplash.com/%';
CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE review_helpful (
  review_id TEXT NOT NULL REFERENCES review (id) ON DELETE CASCADE, voter TEXT NOT NULL, PRIMARY KEY (review_id, voter)
) STRICT, WITHOUT ROWID;
