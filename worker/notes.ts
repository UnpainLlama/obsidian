import { Hono } from "hono";
import { requireOwnerAccess } from "./access";
import { toNoteRecord, type NoteRow, type WorkerEnvironment } from "./types";
import { ensureFolderPath, rebuildVaultIndexes } from "./indexing";

type NoteInput = {
  id?: string;
  title: string;
  folderPath: string;
  content: string;
};

const notes = new Hono<{ Bindings: WorkerEnvironment }>();

notes.use("*", async (context, next) => {
  const access = await requireOwnerAccess(context.req.raw, context.env);
  if (!access.ok) {
    return context.json(
      { error: access.code, message: access.message },
      access.status,
    );
  }
  await next();
});

function invalidInput(message: string) {
  return Response.json({ error: "INVALID_NOTE", message }, { status: 400 });
}

function readNoteInput(value: unknown): NoteInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const folderPath = typeof record.folderPath === "string" ? record.folderPath.trim() : "";
  const content = typeof record.content === "string" ? record.content : "";
  const id = typeof record.id === "string" ? record.id.trim() : undefined;

  if (!title || title.length > 240) return null;
  if (!folderPath || folderPath.length > 500) return null;
  if (content.length > 1_500_000) return null;
  if (id !== undefined && (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))) return null;

  return { id, title, folderPath, content };
}

async function getNote(database: NonNullable<WorkerEnvironment["DB"]>, id: string) {
  return database
    .prepare("SELECT id, title, folder_path, content, revision, created_at, updated_at, deleted_at FROM notes WHERE id = ? AND deleted_at IS NULL")
    .bind(id)
    .first<NoteRow>();
}

notes.get("/", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);

  const result = await database
    .prepare("SELECT id, title, folder_path, content, revision, created_at, updated_at, deleted_at FROM notes WHERE deleted_at IS NULL ORDER BY folder_path COLLATE NOCASE, title COLLATE NOCASE")
    .all<NoteRow>();

  return context.json({ notes: (result.results ?? []).map(toNoteRecord) });
});

notes.post("/", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);

  let payload: unknown;
  try {
    payload = await context.req.json();
  } catch {
    return invalidInput("Request body must be valid JSON.");
  }

  const input = readNoteInput(payload);
  if (!input) return invalidInput("A title, folder path, and content are required. Notes are limited to 1.5 MB.");

  const id = input.id ?? crypto.randomUUID();
  const now = new Date().toISOString();

  await database
    .prepare("INSERT INTO notes (id, title, folder_path, content, revision, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, 1, ?, ?, NULL) ON CONFLICT(id) DO NOTHING")
    .bind(id, input.title, input.folderPath, input.content, now, now)
    .run();

  const saved = await getNote(database, id);
  if (!saved) return context.json({ error: "NOTE_NOT_CREATED" }, 500);

  try {
    await ensureFolderPath(database, saved.folder_path);
    await rebuildVaultIndexes(database);
  } catch (error) {
    console.error("New note index refresh failed", error);
  }

  return context.json({ note: toNoteRecord(saved) }, 201);
});

notes.get("/:id", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);

  const note = await getNote(database, context.req.param("id"));
  if (!note) return context.json({ error: "NOTE_NOT_FOUND" }, 404);
  return context.json({ note: toNoteRecord(note) });
});

notes.put("/:id", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);

  let payload: unknown;
  try {
    payload = await context.req.json();
  } catch {
    return invalidInput("Request body must be valid JSON.");
  }

  const input = readNoteInput(payload);
  const expectedRevision = payload && typeof payload === "object"
    ? (payload as Record<string, unknown>).expectedRevision
    : undefined;

  if (!input || typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
    return invalidInput("A valid note and expectedRevision are required.");
  }

  const id = context.req.param("id");
  const now = new Date().toISOString();
  const revisionId = crypto.randomUUID();

  const results = await database.batch([
    database
      .prepare("INSERT INTO note_revisions (id, note_id, revision, title, folder_path, content, created_at) SELECT ?, id, revision, title, folder_path, content, ? FROM notes WHERE id = ? AND revision = ? AND deleted_at IS NULL")
      .bind(revisionId, now, id, expectedRevision),
    database
      .prepare("UPDATE notes SET title = ?, folder_path = ?, content = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL")
      .bind(input.title, input.folderPath, input.content, now, id, expectedRevision),
  ]);

  if ((results[1]?.meta.changes ?? 0) !== 1) {
    const current = await getNote(database, id);
    if (!current) return context.json({ error: "NOTE_NOT_FOUND" }, 404);
    return context.json(
      {
        error: "REVISION_CONFLICT",
        message: "This note changed elsewhere. Your local edits have been kept; compare before retrying.",
        currentNote: toNoteRecord(current),
      },
      409,
    );
  }

  const saved = await getNote(database, id);
  if (!saved) return context.json({ error: "NOTE_NOT_FOUND" }, 404);
  try {
    await ensureFolderPath(database, saved.folder_path);
    await rebuildVaultIndexes(database);
  } catch (error) {
    console.error("Updated note index refresh failed", error);
  }
  return context.json({ note: toNoteRecord(saved) });
});

notes.delete("/:id", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);

  const id = context.req.param("id");
  const result = await database
    .prepare("UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(new Date().toISOString(), new Date().toISOString(), id)
    .run();

  if (result.meta.changes !== 1) return context.json({ error: "NOTE_NOT_FOUND" }, 404);
  try { await rebuildVaultIndexes(database); } catch (error) { console.error("Deleted note index refresh failed", error); }
  return context.json({ ok: true, id });
});

notes.get("/:id/revisions", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);

  const id = context.req.param("id");
  const result = await database
    .prepare("SELECT revision, title, folder_path AS folderPath, created_at AS createdAt FROM note_revisions WHERE note_id = ? ORDER BY revision DESC LIMIT 50")
    .bind(id)
    .all<{ revision: number; title: string; folderPath: string; createdAt: string }>();

  return context.json({ revisions: result.results ?? [] });
});

export default notes;
