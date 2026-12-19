-- Store compressed wash photos (<=300 KB) directly in D1 so no R2 billing setup is required.
CREATE TABLE IF NOT EXISTS photos (
  file_id TEXT PRIMARY KEY,
  owner_slug TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'image/jpeg',
  data_b64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_slug ON photos(owner_slug);
