import { Hono } from "hono";
import { requireOwnerAccess } from "./access";
import { rebuildVaultIndexes } from "./indexing";
import type { NoteRow, WorkerEnvironment } from "./types";

const vault = new Hono<{ Bindings: WorkerEnvironment }>();

vault.use("*", async (context, next) => {
  const access = await requireOwnerAccess(context.req.raw, context.env);
  if (!access.ok) {
    return context.json({ error: access.code, message: access.message }, access.status);
  }
  await next();
});

vault.post("/reindex", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  await rebuildVaultIndexes(database);
  return context.json({ ok: true });
});

vault.get("/search", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const rawQuery = (context.req.query("q") ?? "").trim();
  const tag = (context.req.query("tag") ?? "").trim().toLocaleLowerCase();
  if (rawQuery.length > 160) return context.json({ error: "QUERY_TOO_LONG" }, 400);
  const tokens = rawQuery.match(/[\p{L}\p{N}_-]+/gu) ?? [];
  if (tokens.length === 0 && !tag) return context.json({ results: [] });

  const statements = tokens.map((token) => `"${token.replace(/"/g, '""')}"*`);
  const match = statements.join(" AND ");
  let sql = "SELECT n.id, n.title, n.folder_path, n.content, n.revision, n.created_at, n.updated_at, n.deleted_at FROM notes n";
  const binds: (string | number | null)[] = [];
  if (match) {
    sql += " INNER JOIN note_search ON note_search.note_id = n.id";
  }
  if (tag) {
    sql += " INNER JOIN note_tags nt ON nt.note_id = n.id";
  }
  sql += " WHERE n.deleted_at IS NULL";
  if (match) {
    sql += " AND note_search MATCH ?";
    binds.push(match);
  }
  if (tag) {
    sql += " AND nt.tag = ?";
    binds.push(tag);
  }
  sql += match ? " ORDER BY bm25(note_search), n.updated_at DESC LIMIT 50" : " ORDER BY n.updated_at DESC LIMIT 50";

  const result = await database.prepare(sql).bind(...binds).all<NoteRow>();
  return context.json({
    results: (result.results ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      folderPath: row.folder_path,
      excerpt: row.content.replace(/\s+/g, " ").slice(0, 190),
      updatedAt: row.updated_at,
    })),
  });
});

vault.get("/tags", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const result = await database.prepare(
    "SELECT t.tag, t.display_name, COUNT(nt.note_id) AS note_count FROM tags t INNER JOIN note_tags nt ON nt.tag = t.tag INNER JOIN notes n ON n.id = nt.note_id WHERE n.deleted_at IS NULL GROUP BY t.tag, t.display_name ORDER BY t.display_name COLLATE NOCASE",
  ).all<{ tag: string; display_name: string; note_count: number }>();
  return context.json({
    tags: (result.results ?? []).map((row) => ({ tag: row.tag, displayName: row.display_name, noteCount: row.note_count })),
  });
});

vault.get("/notes/:id/links", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const id = context.req.param("id");
  const current = await database.prepare("SELECT id, title, folder_path FROM notes WHERE id = ? AND deleted_at IS NULL")
    .bind(id).first<{ id: string; title: string; folder_path: string }>();
  if (!current) return context.json({ error: "NOTE_NOT_FOUND" }, 404);

  const titleKey = current.title.replace(/\.md$/i, "").toLocaleLowerCase();
  const pathKey = `${current.folder_path}/${current.title.replace(/\.md$/i, "")}`.toLocaleLowerCase();

  const [outgoingResult, incomingResult] = await Promise.all([
    database.prepare(
      "SELECT l.target_note_id AS id, l.target_key AS targetKey, l.link_text AS linkText, l.occurrences, n.title, n.folder_path AS folderPath FROM note_links l LEFT JOIN notes n ON n.id = l.target_note_id AND n.deleted_at IS NULL WHERE l.source_note_id = ? ORDER BY COALESCE(n.title, l.link_text) COLLATE NOCASE",
    ).bind(id).all(),
    database.prepare(
      "SELECT l.source_note_id AS id, l.link_text AS linkText, l.occurrences, n.title, n.folder_path AS folderPath FROM note_links l INNER JOIN notes n ON n.id = l.source_note_id AND n.deleted_at IS NULL WHERE (l.target_note_id = ? OR (l.target_note_id IS NULL AND l.target_key IN (?, ?))) ORDER BY n.title COLLATE NOCASE",
    ).bind(id, titleKey, pathKey).all(),
  ]);

  return context.json({
    outgoing: outgoingResult.results ?? [],
    backlinks: incomingResult.results ?? [],
  });
});

vault.get("/graph", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const [nodesResult, edgesResult] = await Promise.all([
    database.prepare(
      "SELECT id, title, folder_path AS folderPath FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 300",
    ).all<{ id: string; title: string; folderPath: string }>(),
    database.prepare(
      "SELECT l.source_note_id AS source, l.target_note_id AS target, l.link_text AS label, l.occurrences FROM note_links l INNER JOIN notes s ON s.id = l.source_note_id AND s.deleted_at IS NULL INNER JOIN notes t ON t.id = l.target_note_id AND t.deleted_at IS NULL ORDER BY s.title COLLATE NOCASE LIMIT 1000",
    ).all<{ source: string; target: string; label: string; occurrences: number }>(),
  ]);
  const nodes = nodesResult.results ?? [];
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = (edgesResult.results ?? []).filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target));
  return context.json({ nodes, edges });
});

export default vault;
