import { Hono } from "hono";
import { requireOwnerAccess } from "./access";
import type { WorkerEnvironment } from "./types";

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".xml": "application/xml",
  ".har": "application/json",
  ".pcap": "application/vnd.tcpdump.pcap",
  ".pcapng": "application/octet-stream",
  ".zip": "application/zip",
};

type EngagementRow = {
  id: string;
  name: string;
  scope_summary: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
  finding_count?: number;
};

type FindingRow = {
  id: string;
  engagement_id: string | null;
  note_id: string | null;
  title: string;
  severity: string;
  status: string;
  target: string;
  summary: string;
  impact: string;
  remediation: string;
  created_at: string;
  updated_at: string;
  evidence_count?: number;
  asset_ids?: string | null;
};

type EvidenceRow = {
  id: string;
  finding_id: string | null;
  note_id: string | null;
  title: string;
  description: string;
  evidence_type: string;
  captured_at: string | null;
  created_at: string;
  updated_at: string;
  attachment_id: string | null;
  original_filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
  sha256: string | null;
  attachment_created_at: string | null;
};

type AttachmentRow = {
  id: string;
  evidence_id: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  object_key: string;
  created_at: string;
};

const evidence = new Hono<{ Bindings: WorkerEnvironment }>();

evidence.use("*", async (context, next) => {
  const access = await requireOwnerAccess(context.req.raw, context.env);
  if (!access.ok) {
    return context.json({ error: access.code, message: access.message }, access.status);
  }
  await next();
});

function invalid(message: string) {
  return Response.json({ error: "INVALID_EVIDENCE_REQUEST", message }, { status: 400 });
}

function textField(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result.length <= max ? result : null;
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

function validDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

function mapEngagement(row: EngagementRow) {
  return {
    id: row.id,
    name: row.name,
    scopeSummary: row.scope_summary,
    status: row.status,
    startDate: row.start_date,
    endDate: row.end_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    findingCount: row.finding_count ?? 0,
  };
}

function mapFinding(row: FindingRow) {
  return {
    id: row.id,
    engagementId: row.engagement_id,
    noteId: row.note_id,
    title: row.title,
    severity: row.severity,
    status: row.status,
    target: row.target,
    summary: row.summary,
    impact: row.impact,
    remediation: row.remediation,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    evidenceCount: row.evidence_count ?? 0,
    assetIds: row.asset_ids ? row.asset_ids.split(",").filter(Boolean) : [],
  };
}

function mapAttachment(row: {
  id: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  created_at: string;
}) {
  return {
    id: row.id,
    filename: row.original_filename,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    createdAt: row.created_at,
  };
}

function safeFilename(input: string): string {
  const leaf = input.replace(/\\/g, "/").split("/").pop() ?? "";
  const clean = leaf.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180);
  return clean || "evidence-file";
}

function contentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function matchesMagic(extension: string, bytes: Uint8Array): boolean {
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (extension === ".png") return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (extension === ".jpg" || extension === ".jpeg") return starts(0xff, 0xd8, 0xff);
  if (extension === ".gif") return starts(0x47, 0x49, 0x46, 0x38);
  if (extension === ".webp") return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  if (extension === ".pdf") return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
  if (extension === ".zip") return starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06);
  return true;
}

function compatibleBrowserType(extension: string, browserType: string): boolean {
  if (!browserType || browserType === "application/octet-stream") return true;
  const accepted: Record<string, string[]> = {
    ".md": ["text/markdown", "text/plain"],
    ".csv": ["text/csv", "text/plain", "application/vnd.ms-excel"],
    ".xml": ["application/xml", "text/xml", "text/plain"],
    ".har": ["application/json", "application/har+json", "text/plain"],
    ".pcap": ["application/vnd.tcpdump.pcap", "application/x-pcap", "application/octet-stream"],
    ".pcapng": ["application/octet-stream", "application/x-pcapng"],
  };
  return (accepted[extension] ?? [MIME_BY_EXTENSION[extension]]).includes(browserType);
}

async function requireParents(
  database: NonNullable<WorkerEnvironment["DB"]>,
  noteId: string | null,
  findingId: string | null,
) {
  if (noteId) {
    const note = await database.prepare("SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL").bind(noteId).first<{ id: string }>();
    if (!note) return "NOTE_NOT_FOUND";
  }
  if (findingId) {
    const finding = await database.prepare("SELECT id FROM findings WHERE id = ? AND deleted_at IS NULL").bind(findingId).first<{ id: string }>();
    if (!finding) return "FINDING_NOT_FOUND";
  }
  return null;
}

evidence.get("/engagements", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const result = await database.prepare(
    "SELECT e.id, e.name, e.scope_summary, e.status, e.start_date, e.end_date, e.created_at, e.updated_at, COUNT(f.id) AS finding_count FROM engagements e LEFT JOIN findings f ON f.engagement_id = e.id AND f.deleted_at IS NULL WHERE e.deleted_at IS NULL GROUP BY e.id ORDER BY e.updated_at DESC",
  ).all<EngagementRow>();
  return context.json({ engagements: (result.results ?? []).map(mapEngagement) });
});

evidence.post("/engagements", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  let payload: unknown;
  try { payload = await context.req.json(); } catch { return invalid("Request body must be valid JSON."); }
  const record = payload as Record<string, unknown> | null;
  const name = textField(record?.name, 180);
  const scopeSummary = textField(record?.scopeSummary ?? "", 4000);
  const status = record?.status ?? "active";
  const startDate = validDate(record?.startDate);
  const endDate = validDate(record?.endDate);
  if (!name || !name.length || scopeSummary === null || !["planning", "active", "completed", "archived"].includes(String(status))) {
    return invalid("Provide a name, scope summary and valid engagement status.");
  }
  if ((record?.startDate && !startDate) || (record?.endDate && !endDate) || (startDate && endDate && endDate < startDate)) {
    return invalid("Engagement dates must be valid, and the end date cannot precede the start date.");
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await database.prepare(
    "INSERT INTO engagements (id, name, scope_summary, status, start_date, end_date, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
  ).bind(id, name, scopeSummary, String(status), startDate, endDate, now, now).run();
  const saved = await database.prepare(
    "SELECT id, name, scope_summary, status, start_date, end_date, created_at, updated_at, 0 AS finding_count FROM engagements WHERE id = ?",
  ).bind(id).first<EngagementRow>();
  return context.json({ engagement: saved ? mapEngagement(saved) : null }, 201);
});

evidence.get("/findings", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const noteId = context.req.query("noteId");
  const engagementId = context.req.query("engagementId");
  if ((noteId && !validId(noteId)) || (engagementId && !validId(engagementId))) return invalid("Invalid finding filter.");
  let sql = "SELECT f.id, f.engagement_id, f.note_id, f.title, f.severity, f.status, f.target, f.summary, f.impact, f.remediation, f.created_at, f.updated_at, COUNT(DISTINCT e.id) AS evidence_count, GROUP_CONCAT(DISTINCT fa.asset_id) AS asset_ids FROM findings f LEFT JOIN evidence_records e ON e.finding_id = f.id AND e.deleted_at IS NULL LEFT JOIN finding_assets fa ON fa.finding_id = f.id WHERE f.deleted_at IS NULL";
  const binds: string[] = [];
  if (noteId) { sql += " AND f.note_id = ?"; binds.push(noteId); }
  if (engagementId) { sql += " AND f.engagement_id = ?"; binds.push(engagementId); }
  sql += " GROUP BY f.id ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, f.updated_at DESC LIMIT 200";
  const result = await database.prepare(sql).bind(...binds).all<FindingRow>();
  return context.json({ findings: (result.results ?? []).map(mapFinding) });
});

evidence.post("/findings", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  let payload: unknown;
  try { payload = await context.req.json(); } catch { return invalid("Request body must be valid JSON."); }
  const record = payload as Record<string, unknown> | null;
  const title = textField(record?.title, 240);
  const target = textField(record?.target ?? "", 1000);
  const summary = textField(record?.summary ?? "", 8000);
  const impact = textField(record?.impact ?? "", 8000);
  const remediation = textField(record?.remediation ?? "", 8000);
  const severity = String(record?.severity ?? "medium");
  const noteId = record?.noteId === null || record?.noteId === undefined || record.noteId === "" ? null : record.noteId;
  const engagementId = record?.engagementId === null || record?.engagementId === undefined || record.engagementId === "" ? null : record.engagementId;
  const assetIdsValue = record?.assetIds === undefined ? [] : record.assetIds;
  if (!Array.isArray(assetIdsValue) || assetIdsValue.length > 50 || !assetIdsValue.every(validId) || new Set(assetIdsValue).size !== assetIdsValue.length) return invalid("Asset links must be a unique list of up to 50 valid asset IDs.");
  const assetIds = assetIdsValue as string[];
  if (!title || !title.length || target === null || summary === null || impact === null || remediation === null) return invalid("Provide a title and valid finding fields.");
  if (!["info", "low", "medium", "high", "critical"].includes(severity)) return invalid("Invalid finding severity.");
  if ((noteId !== null && !validId(noteId)) || (engagementId !== null && !validId(engagementId))) return invalid("Invalid note or engagement reference.");
  const parentError = await requireParents(database, noteId as string | null, null);
  if (parentError) return context.json({ error: parentError }, parentError === "NOTE_NOT_FOUND" ? 404 : 400);
  if (engagementId) {
    const engagement = await database.prepare("SELECT id FROM engagements WHERE id = ? AND deleted_at IS NULL").bind(engagementId).first<{ id: string }>();
    if (!engagement) return context.json({ error: "ENGAGEMENT_NOT_FOUND" }, 404);
  }
  if (assetIds.length) {
    const placeholders = assetIds.map(() => "?").join(", ");
    const linkedAssets = await database.prepare("SELECT id, engagement_id FROM assets WHERE deleted_at IS NULL AND id IN (" + placeholders + ")").bind(...assetIds).all<{ id: string; engagement_id: string | null }>();
    if ((linkedAssets.results ?? []).length !== assetIds.length) return context.json({ error: "ASSET_NOT_FOUND" }, 404);
    if (engagementId && (linkedAssets.results ?? []).some((asset) => asset.engagement_id && asset.engagement_id !== engagementId)) return invalid("A finding can only link assets in its engagement or unassigned assets.");
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [
    database.prepare("INSERT INTO findings (id, engagement_id, note_id, title, severity, status, target, summary, impact, remediation, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, NULL)")
      .bind(id, engagementId as string | null, noteId as string | null, title, severity, target, summary, impact, remediation, now, now),
    ...assetIds.map((assetId) => database.prepare("INSERT INTO finding_assets (finding_id, asset_id, created_at) VALUES (?, ?, ?)").bind(id, assetId, now)),
  ];
  await database.batch(statements);
  return context.json({ finding: {
    id, engagementId, noteId, title, severity, status: "open", target, summary, impact, remediation, assetIds,
    createdAt: now, updatedAt: now, evidenceCount: 0,
  } }, 201);
});

evidence.patch("/findings/:id", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const id = context.req.param("id");
  let payload: unknown;
  try { payload = await context.req.json(); } catch { return invalid("Request body must be valid JSON."); }
  const record = payload as Record<string, unknown> | null;
  const status = record?.status;
  const severity = record?.severity;
  const target = record?.target === undefined ? undefined : textField(record.target, 1000);
  const summary = record?.summary === undefined ? undefined : textField(record.summary, 8000);
  const impact = record?.impact === undefined ? undefined : textField(record.impact, 8000);
  const remediation = record?.remediation === undefined ? undefined : textField(record.remediation, 8000);
  const assetIdsProvided = record?.assetIds !== undefined;
  const assetIdsValue = assetIdsProvided ? record.assetIds : [];
  if ((status !== undefined && !["open", "confirmed", "remediation", "resolved", "false_positive"].includes(String(status))) ||
      (severity !== undefined && !["info", "low", "medium", "high", "critical"].includes(String(severity))) ||
      target === null || summary === null || impact === null || remediation === null ||
      (assetIdsProvided && (!Array.isArray(assetIdsValue) || assetIdsValue.length > 50 || !assetIdsValue.every(validId) || new Set(assetIdsValue).size !== assetIdsValue.length)) ||
      (status === undefined && severity === undefined && target === undefined && summary === undefined && impact === undefined && remediation === undefined && !assetIdsProvided)) {
    return invalid("Provide valid finding fields and asset links.");
  }
  const current = await database.prepare("SELECT engagement_id FROM findings WHERE id = ? AND deleted_at IS NULL").bind(id).first<{ engagement_id: string | null }>();
  if (!current) return context.json({ error: "FINDING_NOT_FOUND" }, 404);
  const assetIds = assetIdsValue as string[];
  if (assetIdsProvided && assetIds.length) {
    const placeholders = assetIds.map(() => "?").join(", ");
    const linkedAssets = await database.prepare("SELECT id, engagement_id FROM assets WHERE deleted_at IS NULL AND id IN (" + placeholders + ")").bind(...assetIds).all<{ id: string; engagement_id: string | null }>();
    if ((linkedAssets.results ?? []).length !== assetIds.length) return context.json({ error: "ASSET_NOT_FOUND" }, 404);
    if (current.engagement_id && (linkedAssets.results ?? []).some((asset) => asset.engagement_id && asset.engagement_id !== current.engagement_id)) return invalid("A finding can only link assets in its engagement or unassigned assets.");
  }
  const now = new Date().toISOString();
  const statements = [
    database.prepare("UPDATE findings SET status = COALESCE(?, status), severity = COALESCE(?, severity), target = COALESCE(?, target), summary = COALESCE(?, summary), impact = COALESCE(?, impact), remediation = COALESCE(?, remediation), updated_at = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(
        status === undefined ? null : String(status),
        severity === undefined ? null : String(severity),
        target === undefined ? null : target,
        summary === undefined ? null : summary,
        impact === undefined ? null : impact,
        remediation === undefined ? null : remediation,
        now,
        id,
      ),
  ];
  if (assetIdsProvided) {
    statements.push(database.prepare("DELETE FROM finding_assets WHERE finding_id = ?").bind(id));
    for (const assetId of assetIds) statements.push(database.prepare("INSERT INTO finding_assets (finding_id, asset_id, created_at) VALUES (?, ?, ?)").bind(id, assetId, now));
  }
  await database.batch(statements);
  return context.json({ ok: true, id });
});

evidence.get("/records", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const noteId = context.req.query("noteId");
  const findingId = context.req.query("findingId");
  if ((noteId && !validId(noteId)) || (findingId && !validId(findingId))) return invalid("Invalid evidence filter.");
  if (!noteId && !findingId) return invalid("Provide noteId or findingId to list evidence.");
  let sql = "SELECT e.id, e.finding_id, e.note_id, e.title, e.description, e.evidence_type, e.captured_at, e.created_at, e.updated_at, a.id AS attachment_id, a.original_filename, a.content_type, a.size_bytes, a.sha256, a.created_at AS attachment_created_at FROM evidence_records e LEFT JOIN attachments a ON a.evidence_id = e.id AND a.deleted_at IS NULL WHERE e.deleted_at IS NULL";
  const binds: string[] = [];
  if (noteId) { sql += " AND (e.note_id = ? OR e.finding_id IN (SELECT id FROM findings WHERE note_id = ? AND deleted_at IS NULL))"; binds.push(noteId, noteId); }
  if (findingId) { sql += " AND e.finding_id = ?"; binds.push(findingId); }
  sql += " ORDER BY e.created_at DESC, a.created_at DESC LIMIT 500";
  const result = await database.prepare(sql).bind(...binds).all<EvidenceRow>();
  const records = new Map<string, {
    id: string; findingId: string | null; noteId: string | null; title: string; description: string;
    evidenceType: string; capturedAt: string | null; createdAt: string; updatedAt: string;
    attachments: ReturnType<typeof mapAttachment>[];
  }>();
  for (const row of result.results ?? []) {
    let item = records.get(row.id);
    if (!item) {
      item = {
        id: row.id, findingId: row.finding_id, noteId: row.note_id, title: row.title,
        description: row.description, evidenceType: row.evidence_type, capturedAt: row.captured_at,
        createdAt: row.created_at, updatedAt: row.updated_at, attachments: [],
      };
      records.set(row.id, item);
    }
    if (row.attachment_id && row.original_filename && row.content_type && row.size_bytes !== null && row.sha256) {
      item.attachments.push(mapAttachment({
        id: row.attachment_id,
        original_filename: row.original_filename,
        content_type: row.content_type,
        size_bytes: row.size_bytes,
        sha256: row.sha256,
        created_at: row.attachment_created_at ?? row.created_at,
      }));
    }
  }
  return context.json({ records: [...records.values()] });
});

evidence.post("/records", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  let payload: unknown;
  try { payload = await context.req.json(); } catch { return invalid("Request body must be valid JSON."); }
  const record = payload as Record<string, unknown> | null;
  const title = textField(record?.title, 240);
  const description = textField(record?.description ?? "", 8000);
  const evidenceType = String(record?.evidenceType ?? "file");
  const noteId = record?.noteId === null || record?.noteId === undefined || record.noteId === "" ? null : record.noteId;
  const findingId = record?.findingId === null || record?.findingId === undefined || record.findingId === "" ? null : record.findingId;
  if (!title || !title.length || description === null || !["screenshot", "request-response", "command-output", "log", "document", "file", "other"].includes(evidenceType)) {
    return invalid("Provide a title, description and valid evidence type.");
  }
  if ((noteId !== null && !validId(noteId)) || (findingId !== null && !validId(findingId)) || (noteId === null && findingId === null)) {
    return invalid("Evidence must be linked to a valid note, finding, or both.");
  }
  const parentError = await requireParents(database, noteId as string | null, findingId as string | null);
  if (parentError) return context.json({ error: parentError }, 404);
  const capturedAt = validDate(record?.capturedAt);
  if (record?.capturedAt && !capturedAt) return invalid("capturedAt must use YYYY-MM-DD.");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await database.prepare(
    "INSERT INTO evidence_records (id, finding_id, note_id, title, description, evidence_type, captured_at, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
  ).bind(id, findingId as string | null, noteId as string | null, title, description, evidenceType, capturedAt, now, now).run();
  return context.json({
    record: { id, findingId, noteId, title, description, evidenceType, capturedAt, createdAt: now, updatedAt: now, attachments: [] },
  }, 201);
});

evidence.post("/records/:id/attachments", async (context) => {
  const database = context.env.DB;
  const bucket = context.env.EVIDENCE_BUCKET;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  if (!bucket) return context.json({ error: "R2_NOT_CONFIGURED", message: "The private evidence bucket is not bound to this Worker." }, 503);

  const recordId = context.req.param("id");
  const record = await database.prepare("SELECT id FROM evidence_records WHERE id = ? AND deleted_at IS NULL")
    .bind(recordId).first<{ id: string }>();
  if (!record) return context.json({ error: "EVIDENCE_RECORD_NOT_FOUND" }, 404);

  const declaredLength = Number(context.req.header("content-length") ?? "0");
  if (declaredLength > MAX_FILE_SIZE + 1024 * 1024) {
    return context.json({ error: "FILE_TOO_LARGE", message: "Files are limited to 25 MiB." }, 413);
  }

  let form: FormData;
  try { form = await context.req.raw.formData(); } catch { return invalid("Upload must use multipart/form-data."); }
  const value = form.get("file");
  if (!(value instanceof File)) return invalid("A file field is required.");
  if (value.size < 1) return invalid("Empty files cannot be attached.");
  if (value.size > MAX_FILE_SIZE) return context.json({ error: "FILE_TOO_LARGE", message: "Files are limited to 25 MiB." }, 413);

  const filename = safeFilename(value.name);
  const extension = filename.includes(".") ? `.${filename.split(".").pop()!.toLowerCase()}` : "";
  const contentType = MIME_BY_EXTENSION[extension];
  if (!contentType || !compatibleBrowserType(extension, value.type)) {
    return context.json({ error: "FILE_TYPE_NOT_ALLOWED", message: "Allowed files: PNG, JPEG, WebP, GIF, PDF, TXT, LOG, Markdown, CSV, JSON, XML, HAR, PCAP, PCAPNG and ZIP." }, 415);
  }

  const bytes = await value.arrayBuffer();
  if (!matchesMagic(extension, new Uint8Array(bytes))) {
    return context.json({ error: "FILE_CONTENT_MISMATCH", message: "The file contents do not match the filename extension." }, 415);
  }

  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const attachmentId = crypto.randomUUID();
  const objectKey = `evidence/${attachmentId.slice(0, 2)}/${attachmentId}/${encodeURIComponent(filename)}`;
  const now = new Date().toISOString();

  let uploaded: { key: string; size: number } | null = null;
  try {
    uploaded = await bucket.put(objectKey, bytes, {
      httpMetadata: {
        contentType,
        contentDisposition: contentDisposition(filename),
        cacheControl: "private, no-store",
      },
    });
    if (!uploaded) return context.json({ error: "R2_UPLOAD_FAILED" }, 502);
    const attached = await database.prepare(
      "INSERT INTO attachments (id, evidence_id, original_filename, content_type, size_bytes, sha256, object_key, created_at, deleted_at) SELECT ?, id, ?, ?, ?, ?, ?, ?, NULL FROM evidence_records WHERE id = ? AND deleted_at IS NULL",
    ).bind(attachmentId, filename, contentType, value.size, sha256, objectKey, now, recordId).run();
    if (attached.meta.changes !== 1) throw new Error("EVIDENCE_RECORD_DELETED");
  } catch (error) {
    if (uploaded) {
      try { await bucket.delete(objectKey); } catch (cleanupError) { console.error("Orphaned R2 object cleanup failed", cleanupError); }
    }
    if (error instanceof Error && error.message === "EVIDENCE_RECORD_DELETED") {
      return context.json({ error: "EVIDENCE_RECORD_NOT_FOUND" }, 404);
    }
    console.error("Evidence attachment upload failed", error);
    return context.json({ error: "ATTACHMENT_UPLOAD_FAILED", message: "The attachment could not be stored." }, 502);
  }

  return context.json({
    attachment: {
      id: attachmentId,
      filename,
      contentType,
      sizeBytes: value.size,
      sha256,
      createdAt: now,
    },
  }, 201);
});

evidence.get("/attachments/:id/download", async (context) => {
  const database = context.env.DB;
  const bucket = context.env.EVIDENCE_BUCKET;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  if (!bucket) return context.json({ error: "R2_NOT_CONFIGURED" }, 503);
  const attachment = await database.prepare(
    "SELECT a.id, a.original_filename, a.content_type, a.size_bytes, a.sha256, a.object_key, a.created_at FROM attachments a INNER JOIN evidence_records e ON e.id = a.evidence_id AND e.deleted_at IS NULL WHERE a.id = ? AND a.deleted_at IS NULL",
  ).bind(context.req.param("id")).first<AttachmentRow>();
  if (!attachment) return context.json({ error: "ATTACHMENT_NOT_FOUND" }, 404);
  const object = await bucket.get(attachment.object_key);
  if (!object) return context.json({ error: "ATTACHMENT_OBJECT_MISSING" }, 410);

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", attachment.content_type);
  headers.set("Content-Length", String(attachment.size_bytes));
  headers.set("Content-Disposition", contentDisposition(attachment.original_filename));
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-SHA256", attachment.sha256);
  headers.set("ETag", object.httpEtag);
  return new Response(object.body, { headers });
});

evidence.delete("/attachments/:id", async (context) => {
  const database = context.env.DB;
  const bucket = context.env.EVIDENCE_BUCKET;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  if (!bucket) return context.json({ error: "R2_NOT_CONFIGURED" }, 503);
  const id = context.req.param("id");
  const attachment = await database.prepare(
    "SELECT id, object_key FROM attachments WHERE id = ? AND deleted_at IS NULL",
  ).bind(id).first<{ id: string; object_key: string }>();
  if (!attachment) return context.json({ error: "ATTACHMENT_NOT_FOUND" }, 404);
  try { await bucket.delete(attachment.object_key); } catch (error) {
    console.error("R2 attachment deletion failed", error);
    return context.json({ error: "ATTACHMENT_DELETE_FAILED" }, 502);
  }
  await database.prepare("UPDATE attachments SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(new Date().toISOString(), id).run();
  return context.json({ ok: true, id });
});

evidence.delete("/records/:id", async (context) => {
  const database = context.env.DB;
  const bucket = context.env.EVIDENCE_BUCKET;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  if (!bucket) return context.json({ error: "R2_NOT_CONFIGURED" }, 503);
  const id = context.req.param("id");
  const record = await database.prepare("SELECT id FROM evidence_records WHERE id = ?")
    .bind(id).first<{ id: string }>();
  if (!record) return context.json({ error: "EVIDENCE_RECORD_NOT_FOUND" }, 404);

  // Tombstone the parent first. The upload endpoint conditionally inserts only
  // while the parent is active, so this ordering prevents missed R2 objects.
  const now = new Date().toISOString();
  await database.prepare("UPDATE evidence_records SET deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ?")
    .bind(now, now, id).run();

  const found = await database.prepare("SELECT object_key FROM attachments WHERE evidence_id = ?")
    .bind(id).all<{ object_key: string }>();
  const keys = (found.results ?? []).map((row) => row.object_key);
  if (keys.length > 0) {
    try { await bucket.delete(keys); } catch (error) {
      console.error("Evidence objects deletion failed; retry this delete to finish cleanup.", error);
      return context.json({ error: "EVIDENCE_DELETE_FAILED", message: "The record is hidden. Retry deletion to finish removing its stored files." }, 502);
    }
  }
  await database.prepare("UPDATE attachments SET deleted_at = COALESCE(deleted_at, ?) WHERE evidence_id = ?")
    .bind(now, id).run();
  return context.json({ ok: true, id });
});

export default evidence;
