import { Hono } from "hono";
import { requireOwnerAccess } from "./access";
import { rebuildVaultIndexes } from "./indexing";
import type { D1PreparedStatement, SqlValue, NoteRow, WorkerEnvironment } from "./types";

const vault = new Hono<{ Bindings: WorkerEnvironment }>();

vault.use("*", async (context, next) => {
  const access = await requireOwnerAccess(context.req.raw, context.env);
  if (!access.ok) {
    return context.json({ error: access.code, message: access.message }, access.status);
  }
  await next();
});


type BackupSpec = {
  key: string;
  table: string;
  columns: string[];
  nullable?: string[];
  numeric?: string[];
};
const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
const MAX_IMPORT_BINDINGS = 4500;

const backupSpecs: BackupSpec[] = [
  { key: "folders", table: "folders", columns: ["path","name","parent_path","created_at","updated_at"] },
  { key: "notes", table: "notes", columns: ["id","title","folder_path","content","revision","created_at","updated_at","deleted_at"], nullable: ["deleted_at"], numeric: ["revision"] },
  { key: "noteRevisions", table: "note_revisions", columns: ["id","note_id","revision","title","folder_path","content","created_at"], numeric: ["revision"] },
  { key: "engagements", table: "engagements", columns: ["id","name","scope_summary","status","start_date","end_date","created_at","updated_at","deleted_at"], nullable: ["start_date","end_date","deleted_at"] },
  { key: "findings", table: "findings", columns: ["id","engagement_id","note_id","title","severity","status","target","summary","impact","remediation","created_at","updated_at","deleted_at"], nullable: ["engagement_id","note_id","deleted_at"] },
  { key: "assets", table: "assets", columns: ["id","engagement_id","kind","identifier","normalized_key","scope_status","criticality","description","created_at","updated_at","deleted_at"], nullable: ["engagement_id","deleted_at"] },
  { key: "findingAssets", table: "finding_assets", columns: ["finding_id","asset_id","created_at"] },
  { key: "observations", table: "observations", columns: ["id","engagement_id","asset_id","note_id","title","details","observation_type","status","observed_at","created_at","updated_at","deleted_at"], nullable: ["engagement_id","asset_id","note_id","observed_at","deleted_at"] },
  { key: "evidenceRecords", table: "evidence_records", columns: ["id","finding_id","note_id","title","description","evidence_type","captured_at","created_at","updated_at","deleted_at"], nullable: ["finding_id","note_id","captured_at","deleted_at"] },
  { key: "attachments", table: "attachments", columns: ["id","evidence_id","original_filename","content_type","size_bytes","sha256","object_key","created_at","deleted_at"], nullable: ["deleted_at"], numeric: ["size_bytes"] },
  { key: "remediationActions", table: "remediation_actions", columns: ["id","finding_id","title","owner_label","due_date","status","verification_note","created_at","updated_at","deleted_at"], nullable: ["due_date","deleted_at"] },
  { key: "testCases", table: "test_cases", columns: ["id","name","category","objective","prerequisites","procedure","expected_result","safety_notes","created_at","updated_at","deleted_at"], nullable: ["deleted_at"] },
  { key: "testCaseRuns", table: "test_case_runs", columns: ["id","test_case_id","engagement_id","asset_id","status","notes","run_at","created_at"], nullable: ["engagement_id","asset_id"] },
  { key: "basesViews", table: "bases_views", columns: ["id","name","resource_type","description","filters_json","sort_json","created_at","updated_at","deleted_at"], nullable: ["deleted_at"] },
  { key: "canvases", table: "canvases", columns: ["id","title","note_id","viewport_json","created_at","updated_at","deleted_at"], nullable: ["note_id","deleted_at"] },
  { key: "canvasNodes", table: "canvas_nodes", columns: ["id","canvas_id","node_type","reference_id","content","x","y","width","height","color","created_at","updated_at"], nullable: ["reference_id"], numeric: ["x","y","width","height"] },
  { key: "canvasEdges", table: "canvas_edges", columns: ["id","canvas_id","from_node","to_node","label","created_at"] },
];

vault.get("/export", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const data: Record<string, unknown[]> = {};
  for (const spec of backupSpecs) {
    const result = await database.prepare("SELECT " + spec.columns.join(", ") + " FROM " + spec.table).all();
    data[spec.key] = result.results ?? [];
  }
  const backup = {
    format: "pentest-vault-backup",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    productMode: "single-owner",
    evidenceBinaryFilesIncluded: false,
    evidenceAttachmentMetadataIncluded: true,
    data,
  };
  const serialized = JSON.stringify(backup);
  if (new TextEncoder().encode(serialized).byteLength > MAX_BACKUP_BYTES) {
    return context.json({ error: "BACKUP_TOO_LARGE", message: "Vault JSON backups are limited to 32 MiB. Back up R2 objects separately." }, 413);
  }
  context.header("Cache-Control", "private, no-store");
  context.header("Content-Disposition", 'attachment; filename="pentest-vault-backup.json"');
  context.header("Content-Type", "application/json; charset=utf-8");
  return context.body(serialized, 200);
});

vault.post("/import", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const declaredLength = Number(context.req.header("content-length") ?? "0");
  if (declaredLength > MAX_BACKUP_BYTES) return context.json({ error: "BACKUP_TOO_LARGE", message: "Vault JSON backups are limited to 32 MiB." }, 413);
  const rawText = await context.req.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BACKUP_BYTES) {
    return context.json({ error: "BACKUP_TOO_LARGE", message: "Vault JSON backups are limited to 32 MiB." }, 413);
  }
  let raw: unknown;
  try { raw = JSON.parse(rawText); } catch { return context.json({ error: "INVALID_BACKUP", message: "Backup must be valid JSON." }, 400); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return context.json({ error: "INVALID_BACKUP" }, 400);
  const record = raw as Record<string, unknown>;
  const data = record.data;
  if (record.format !== "pentest-vault-backup" || record.schemaVersion !== 1 || !data || typeof data !== "object" || Array.isArray(data)) {
    return context.json({ error: "UNSUPPORTED_BACKUP", message: "Expected a Pentest Vault backup with schema version 1." }, 400);
  }
  const source = data as Record<string, unknown>;
  const normalized = new Map<string, Array<Record<string, unknown>>>();
  let totalRows = 0;
  let totalBindings = 0;
  for (const spec of backupSpecs) {
    const value = source[spec.key] ?? [];
    if (!Array.isArray(value) || value.length > 5000) return context.json({ error: "INVALID_BACKUP_TABLE", message: "Backup table " + spec.key + " must be an array of at most 5,000 rows." }, 400);
    const rows: Array<Record<string, unknown>> = [];
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return context.json({ error: "INVALID_BACKUP_ROW", message: "Invalid row in " + spec.key + "." }, 400);
      const row = item as Record<string, unknown>;
      for (const column of spec.columns) {
        const valueForColumn = row[column];
        if (valueForColumn === undefined) {
          if (!spec.nullable?.includes(column)) return context.json({ error: "INVALID_BACKUP_ROW", message: "Missing " + column + " in " + spec.key + "." }, 400);
        } else if (valueForColumn !== null && typeof valueForColumn !== "string" && typeof valueForColumn !== "number") {
          return context.json({ error: "INVALID_BACKUP_ROW", message: "Unsupported value for " + column + " in " + spec.key + "." }, 400);
        } else if (typeof valueForColumn === "number" && (!Number.isFinite(valueForColumn) || (spec.numeric?.includes(column) && !Number.isInteger(valueForColumn) && !["x","y","width","height"].includes(column)))) {
          return context.json({ error: "INVALID_BACKUP_ROW", message: "Invalid numeric value in " + spec.key + "." }, 400);
        }
      }
      rows.push(row);
      totalBindings += spec.columns.length;
    }
    totalRows += rows.length;
    normalized.set(spec.key, rows);
  }
  if (totalRows > 5000) return context.json({ error: "BACKUP_TOO_MANY_ROWS", message: "A backup may contain at most 5,000 records per import." }, 413);
  if (totalBindings > MAX_IMPORT_BINDINGS) return context.json({ error: "BACKUP_TOO_MANY_BINDINGS", message: "This backup exceeds the safe D1 binding budget for one atomic restore. Split it into smaller exports." }, 413);

  const imported: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  const statements: D1PreparedStatement[] = [];
  const statementOwners: string[] = [];
  for (const spec of backupSpecs) {
    const rows = normalized.get(spec.key) ?? [];
    const placeholders = spec.columns.map(() => "?").join(", ");
    const statementSql = "INSERT INTO " + spec.table + " (" + spec.columns.join(", ") + ") VALUES (" + placeholders + ") ON CONFLICT DO NOTHING";
    imported[spec.key] = 0;
    skipped[spec.key] = 0;
    for (const row of rows) {
      const values: SqlValue[] = spec.columns.map((column) => {
        const item = row[column];
        return item === undefined ? null : item as SqlValue;
      });
      statements.push(database.prepare(statementSql).bind(...values));
      statementOwners.push(spec.key);
    }
  }

  try {
    if (statements.length > 0) {
      const result = await database.batch(statements);
      result.forEach((item, index) => {
        const owner = statementOwners[index];
        imported[owner] += item.meta.changes;
        skipped[owner] += 1 - item.meta.changes;
      });
    }
  } catch (error) {
    console.error("Vault restore transaction rolled back", error);
    return context.json({ error: "BACKUP_RESTORE_FAILED", message: "No records were imported. The restore transaction was rolled back; validate linked IDs and retry." }, 400);
  }

  let indexesRebuilt = true;
  try {
    await rebuildVaultIndexes(database);
  } catch (error) {
    indexesRebuilt = false;
    console.error("Vault restore committed, but derived indexes need a reindex.", error);
  }
  context.header("Cache-Control", "private, no-store");
  return context.json({ ok: true, strategy: "atomic-additive-no-overwrite", imported, skipped, indexesRebuilt,
    evidenceAttachmentMetadataRestored: imported.attachments, evidenceBinaryFilesRestored: 0 });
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
