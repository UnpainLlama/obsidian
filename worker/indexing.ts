import type { D1Database, D1PreparedStatement } from "./types";

type IndexedNote = {
  id: string;
  title: string;
  folder_path: string;
  content: string;
};

type ParsedLink = {
  target: string;
  alias: string;
  key: string;
  occurrences: number;
};

function stripMarkdownCode(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ");
}

function extractTags(content: string): Map<string, string> {
  const plain = stripMarkdownCode(content);
  const tags = new Map<string, string>();
  const pattern = /(?:^|[\s(])#([\p{L}][\p{L}\p{N}_/-]{0,63})/gu;
  for (const match of plain.matchAll(pattern)) {
    const display = match[1].replace(/\/+$/g, "");
    const key = display.toLocaleLowerCase();
    if (key) tags.set(key, display);
  }
  return tags;
}

function normalizeLinkTarget(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\.md$/i, "").replace(/^\/+|\/+$/g, "").toLocaleLowerCase();
}

function extractLinks(content: string): ParsedLink[] {
  const plain = stripMarkdownCode(content);
  const links = new Map<string, ParsedLink>();
  const pattern = /\[\[([^\]]+)\]\]/g;
  for (const match of plain.matchAll(pattern)) {
    const [targetPart, aliasPart] = match[1].split("|", 2);
    const target = targetPart.trim();
    const key = normalizeLinkTarget(target);
    if (!key) continue;
    const current = links.get(key);
    if (current) {
      current.occurrences += 1;
    } else {
      links.set(key, {
        target,
        alias: aliasPart?.trim() || target,
        key,
        occurrences: 1,
      });
    }
  }
  return [...links.values()];
}

function splitFolderPath(path: string): string[] {
  let normalized = path.split(String.fromCharCode(92)).join("/");
  while (normalized.startsWith("/")) normalized = normalized.slice(1);
  while (normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return normalized ? normalized.split("/").map((part) => part.trim()) : [];
}

export async function ensureFolderPath(database: D1Database, folderPath: string): Promise<void> {
  const parts = splitFolderPath(folderPath);
  if (parts.length === 0) return;
  if (folderPath.length > 500 || parts.length > 20 || parts.some((part) => !part)) {
    throw new Error("Folder paths are limited to 500 characters and 20 non-empty levels.");
  }
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  let path = "";
  for (const part of parts) {
    if (part.length > 120 || part === "." || part === ".." ||
        part.split("").some((character) => {
          const code = character.charCodeAt(0);
          return code < 32 || code === 127;
        })) {
      throw new Error("Folder names must be between 1 and 120 safe characters and cannot be dot segments.");
    }
    const parentPath = path;
    path = path ? `${path}/${part}` : part;
    statements.push(
      database.prepare(
        "INSERT INTO folders (path, name, parent_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET updated_at = excluded.updated_at",
      ).bind(path, part, parentPath, now, now),
    );
  }
  // Folder creation is bounded to 20 path segments, so keep it in one
  // transaction rather than leaving half a hierarchy on a later batch error.
  await database.batch(statements);
}

export async function rebuildVaultIndexes(database: D1Database): Promise<void> {
  const result = await database
    .prepare("SELECT id, title, folder_path, content FROM notes WHERE deleted_at IS NULL")
    .all<IndexedNote>();
  const notes = result.results ?? [];

  const titleIndex = new Map<string, IndexedNote>();
  const pathIndex = new Map<string, IndexedNote>();
  for (const note of notes) {
    const titleKey = normalizeLinkTarget(note.title);
    const fullPathKey = normalizeLinkTarget(`${note.folder_path}/${note.title}`);
    if (!titleIndex.has(titleKey)) titleIndex.set(titleKey, note);
    pathIndex.set(fullPathKey, note);
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    database.prepare("DELETE FROM note_search"),
    database.prepare("DELETE FROM note_tags"),
    database.prepare("DELETE FROM note_links"),
  ];
  let totalBindings = 0;

  for (const note of notes) {
    statements.push(
      database.prepare("INSERT INTO note_search (note_id, title, folder_path, content) VALUES (?, ?, ?, ?)")
        .bind(note.id, note.title, note.folder_path, note.content),
    );
    totalBindings += 4;

    for (const [tag, displayName] of extractTags(note.content)) {
      statements.push(
        database.prepare("INSERT INTO tags (tag, display_name, created_at) VALUES (?, ?, ?) ON CONFLICT(tag) DO UPDATE SET display_name = excluded.display_name")
          .bind(tag, displayName, now),
        database.prepare("INSERT OR IGNORE INTO note_tags (note_id, tag) VALUES (?, ?)")
          .bind(note.id, tag),
      );
      totalBindings += 5;
    }

    for (const link of extractLinks(note.content)) {
      const pathTarget = pathIndex.get(link.key);
      const titleTarget = titleIndex.get(link.key);
      const target = link.key.includes("/") ? (pathTarget ?? titleTarget) : titleTarget;
      statements.push(
        database.prepare(
          "INSERT INTO note_links (source_note_id, target_note_id, target_key, link_text, occurrences, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(note.id, target?.id ?? null, link.key, link.target, link.occurrences, now),
      );
      totalBindings += 6;
    }
  }

  statements.push(database.prepare("DELETE FROM tags WHERE tag NOT IN (SELECT DISTINCT tag FROM note_tags)"));

  // A reindex must be all-or-nothing. D1 documents an approximately 5,000
  // binding budget and an example 2,000-statement batch. Reject oversized
  // rebuilds before deleting the currently usable indexes.
  if (totalBindings > 4500 || statements.length > 2000) {
    throw new Error("INDEX_REBUILD_TOO_LARGE: the current index exceeds one safe atomic D1 batch; existing indexes were left unchanged.");
  }
  await database.batch(statements);
}
