-- Single-owner note store. There are intentionally no user, team, organization,
-- membership, or tenant tables in this application.
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 240),
  folder_path TEXT NOT NULL CHECK (length(folder_path) BETWEEN 1 AND 500),
  content TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (length(content) <= 1500000)
);

CREATE INDEX IF NOT EXISTS idx_notes_active_folder_title
  ON notes (deleted_at, folder_path COLLATE NOCASE, title COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_notes_active_updated
  ON notes (deleted_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS note_revisions (
  id TEXT PRIMARY KEY NOT NULL,
  note_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  title TEXT NOT NULL,
  folder_path TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (note_id, revision),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_note_revisions_note_revision
  ON note_revisions (note_id, revision DESC);
