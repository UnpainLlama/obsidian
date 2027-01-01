import { Hono } from "hono";
import { requireOwnerAccess } from "./access";
import { rebuildVaultIndexes } from "./indexing";
import type { D1Database, D1PreparedStatement, WorkerEnvironment } from "./types";

type FolderRow = {
  path: string;
  name: string;
  parent_path: string;
  created_at: string;
  updated_at: string;
  note_count?: number;
};

const folders = new Hono<{ Bindings: WorkerEnvironment }>();

folders.use("*", async (context, next) => {
  const access = await requireOwnerAccess(context.req.raw, context.env);
  if (!access.ok) {
    return context.json({ error: access.code, message: access.message }, access.status);
  }
  await next();
});

function normalizePath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  let normalizedInput = value.split(String.fromCharCode(92)).join("/");
  while (normalizedInput.startsWith("/")) normalizedInput = normalizedInput.slice(1);
  while (normalizedInput.endsWith("/")) normalizedInput = normalizedInput.slice(0, -1);
  const parts = normalizedInput.split("/").map((part) => part.trim());
  if (!normalizedInput || parts.length === 0 || parts.length > 20 || parts.some((part) => !part)) return null;
  if (parts.some((part) =>
    part === "." || part === ".." || part.length > 120 ||
    part.split("").some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )) return null;
  return parts.join("/");
}

function folderStatements(database: D1Database, path: string, now: string): D1PreparedStatement[] {
  const parts = path.split("/");
  const statements: D1PreparedStatement[] = [];
  let current = "";
  for (const part of parts) {
    const parent = current;
    current = current ? `${current}/${part}` : part;
    statements.push(
      database.prepare(
        "INSERT INTO folders (path, name, parent_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET updated_at = excluded.updated_at",
      ).bind(current, part, parent, now, now),
    );
  }
  return statements;
}

async function listFolderRows(database: D1Database) {
  const result = await database.prepare(
    "SELECT f.path, f.name, f.parent_path, f.created_at, f.updated_at, (SELECT COUNT(*) FROM notes n WHERE n.deleted_at IS NULL AND n.folder_path = f.path) AS note_count FROM folders f ORDER BY f.path COLLATE NOCASE",
  ).all<FolderRow>();
  return result.results ?? [];
}

folders.get("/", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const rows = await listFolderRows(database);
  return context.json({
    folders: rows.map((row) => ({
      path: row.path,
      name: row.name,
      parentPath: row.parent_path,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      noteCount: row.note_count ?? 0,
    })),
  });
});

folders.post("/", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  let payload: unknown;
  try { payload = await context.req.json(); } catch {
    return context.json({ error: "INVALID_FOLDER", message: "Request body must be valid JSON." }, 400);
  }
  const path = normalizePath((payload as Record<string, unknown> | null)?.path);
  if (!path) return context.json({ error: "INVALID_FOLDER", message: "Provide a valid folder path." }, 400);

  const now = new Date().toISOString();
  const statements = folderStatements(database, path, now);
  await database.batch(statements);
  const rows = await listFolderRows(database);
  const folder = rows.find((row) => row.path === path);
  return context.json({ folder: folder ? {
    path: folder.path,
    name: folder.name,
    parentPath: folder.parent_path,
    createdAt: folder.created_at,
    updatedAt: folder.updated_at,
    noteCount: folder.note_count ?? 0,
  } : null }, 201);
});

folders.patch("/", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  let payload: unknown;
  try { payload = await context.req.json(); } catch {
    return context.json({ error: "INVALID_FOLDER", message: "Request body must be valid JSON." }, 400);
  }

  const record = payload as Record<string, unknown> | null;
  const oldPath = normalizePath(record?.path);
  const newPath = normalizePath(record?.newPath);
  if (!oldPath || !newPath) return context.json({ error: "INVALID_FOLDER", message: "Provide both the current path and new path." }, 400);
  if (newPath === oldPath) return context.json({ ok: true, path: oldPath });
  if (newPath.startsWith(`${oldPath}/`)) {
    return context.json({ error: "INVALID_FOLDER_MOVE", message: "A folder cannot be moved inside itself." }, 400);
  }

  const existingRoot = await database.prepare("SELECT path FROM folders WHERE path = ?").bind(oldPath).first<{ path: string }>();
  if (!existingRoot) return context.json({ error: "FOLDER_NOT_FOUND" }, 404);

  const subtreeResult = await database.prepare(
    "SELECT path, parent_path, name FROM folders WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/' ORDER BY length(path), path",
  ).bind(oldPath, oldPath, oldPath).all<{ path: string; parent_path: string; name: string }>();
  const subtree = subtreeResult.results ?? [];
  const pathMap = new Map(subtree.map((row) => [row.path, newPath + row.path.slice(oldPath.length)]));
  const allFolders = await database.prepare("SELECT path FROM folders").all<{ path: string }>();
  const existingPaths = new Set((allFolders.results ?? []).map((row) => row.path));
  for (const nextPath of pathMap.values()) {
    if (existingPaths.has(nextPath) && !pathMap.has(nextPath)) {
      return context.json({ error: "FOLDER_EXISTS", message: `A folder already exists at "${nextPath}".` }, 409);
    }
  }

  const newParent = newPath.includes("/") ? newPath.slice(0, newPath.lastIndexOf("/")) : "";
  const now = new Date().toISOString();
  const statements = newParent ? folderStatements(database, newParent, now) : [];

  statements.push(
    database.prepare(
      "INSERT INTO note_revisions (id, note_id, revision, title, folder_path, content, created_at) SELECT lower(hex(randomblob(16))), id, revision, title, folder_path, content, ? FROM notes WHERE deleted_at IS NULL AND (folder_path = ? OR substr(folder_path, 1, length(?) + 1) = ? || '/')",
    ).bind(now, oldPath, oldPath, oldPath),
    database.prepare(
      "UPDATE notes SET folder_path = ? || substr(folder_path, length(?) + 1), revision = revision + 1, updated_at = ? WHERE deleted_at IS NULL AND (folder_path = ? OR substr(folder_path, 1, length(?) + 1) = ? || '/')",
    ).bind(newPath, oldPath, now, oldPath, oldPath, oldPath),
  );

  for (const row of subtree) {
    const nextPath = pathMap.get(row.path)!;
    const parentPath = nextPath.includes("/") ? nextPath.slice(0, nextPath.lastIndexOf("/")) : "";
    const name = nextPath.includes("/") ? nextPath.slice(nextPath.lastIndexOf("/") + 1) : nextPath;
    statements.push(
      database.prepare("UPDATE folders SET path = ?, name = ?, parent_path = ?, updated_at = ? WHERE path = ?")
        .bind(nextPath, name, parentPath, now, row.path),
    );
  }

  const bindingCount = (newParent ? newParent.split("/").length * 5 : 0) + 4 + 6 + subtree.length * 5;
  const statementCount = statements.length;
  if (bindingCount > 4500 || statementCount > 2000) {
    return context.json({
      error: "FOLDER_MOVE_TOO_LARGE",
      message: "This folder tree is too large for one safe atomic move. No changes were made; split the move into smaller subfolders.",
    }, 413);
  }
  try {
    await database.batch(statements);
  } catch (error) {
    console.error("Atomic folder move rolled back", error);
    return context.json({ error: "FOLDER_MOVE_FAILED", message: "The folder move was rolled back. No partial move was committed." }, 400);
  }

  try { await rebuildVaultIndexes(database); } catch (error) { console.error("Folder move index refresh failed", error); }
  return context.json({ ok: true, path: newPath, movedFolders: subtree.length });
});

folders.delete("/", async (context) => {
  const database = context.env.DB;
  if (!database) return context.json({ error: "DATABASE_NOT_CONFIGURED" }, 503);
  const path = normalizePath(context.req.query("path"));
  if (!path) return context.json({ error: "INVALID_FOLDER", message: "Provide a valid folder path." }, 400);

  const counts = await database.prepare(
    "SELECT (SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL AND (folder_path = ? OR substr(folder_path, 1, length(?) + 1) = ? || '/')) AS notes, (SELECT COUNT(*) FROM folders WHERE path <> ? AND substr(path, 1, length(?) + 1) = ? || '/') AS children",
  ).bind(path, path, path, path, path, path).first<{ notes: number; children: number }>();

  if ((counts?.notes ?? 0) > 0 || (counts?.children ?? 0) > 0) {
    return context.json({ error: "FOLDER_NOT_EMPTY", message: "Move or delete its notes and child folders first." }, 409);
  }

  const result = await database.prepare("DELETE FROM folders WHERE path = ?").bind(path).run();
  if (result.meta.changes !== 1) return context.json({ error: "FOLDER_NOT_FOUND" }, 404);
  return context.json({ ok: true, path });
});

export default folders;
