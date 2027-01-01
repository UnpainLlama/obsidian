-- First-class vault structure and derived Markdown indexes.
-- The application remains a single-owner vault; these tables have no user/tenant keys.

CREATE TABLE IF NOT EXISTS folders (
  path TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  parent_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

WITH RECURSIVE folder_parts(path, parent_path, name, remaining) AS (
  SELECT '', '', '', folder_path
  FROM notes
  WHERE deleted_at IS NULL AND folder_path <> ''
  UNION ALL
  SELECT
    CASE WHEN path = '' THEN
      substr(remaining, 1, CASE WHEN instr(remaining, '/') = 0 THEN length(remaining) ELSE instr(remaining, '/') - 1 END)
    ELSE path || '/' || substr(remaining, 1, CASE WHEN instr(remaining, '/') = 0 THEN length(remaining) ELSE instr(remaining, '/') - 1 END)
    END,
    path,
    substr(remaining, 1, CASE WHEN instr(remaining, '/') = 0 THEN length(remaining) ELSE instr(remaining, '/') - 1 END),
    CASE WHEN instr(remaining, '/') = 0 THEN '' ELSE substr(remaining, instr(remaining, '/') + 1) END
  FROM folder_parts
  WHERE remaining <> ''
)
INSERT OR IGNORE INTO folders (path, name, parent_path, created_at, updated_at)
SELECT DISTINCT path, name, parent_path, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM folder_parts
WHERE path <> '';

CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_path, name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS tags (
  tag TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS note_tags (
  note_id TEXT NOT NULL,
  tag TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (note_id, tag),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
  FOREIGN KEY (tag) REFERENCES tags(tag) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag, note_id);

CREATE TABLE IF NOT EXISTS note_links (
  source_note_id TEXT NOT NULL,
  target_note_id TEXT,
  target_key TEXT NOT NULL,
  link_text TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1 CHECK (occurrences > 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (source_note_id, target_key, link_text),
  FOREIGN KEY (source_note_id) REFERENCES notes(id) ON DELETE CASCADE,
  FOREIGN KEY (target_note_id) REFERENCES notes(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_note_links_target ON note_links(target_note_id, source_note_id);
CREATE INDEX IF NOT EXISTS idx_note_links_target_key ON note_links(target_key);

CREATE VIRTUAL TABLE IF NOT EXISTS note_search USING fts5(
  note_id UNINDEXED,
  title,
  folder_path,
  content,
  tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO note_search (note_id, title, folder_path, content)
SELECT id, title, folder_path, content
FROM notes
WHERE deleted_at IS NULL;
