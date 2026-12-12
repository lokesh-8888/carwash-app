-- Google Drive photo storage: cache of folder IDs (path like "CarWash Photos/<slug>/<YYYY-MM>").
CREATE TABLE IF NOT EXISTS drive_folders (
  path TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL
);
