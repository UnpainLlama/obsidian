import type { NoteDocument } from "./starter-notes";

export type PersistedNote = NoteDocument & {
  revision: number;
  createdAt: string;
};

export type VaultFolder = {
  path: string;
  name: string;
  parentPath: string;
  createdAt: string;
  updatedAt: string;
  noteCount: number;
};

export type VaultTag = {
  tag: string;
  displayName: string;
  noteCount: number;
};

export type SearchResult = {
  id: string;
  title: string;
  folderPath: string;
  excerpt: string;
  updatedAt: string;
};

export type NoteLink = {
  id: string | null;
  targetKey?: string;
  title?: string;
  folderPath?: string;
  linkText: string;
  occurrences: number;
};

export type NoteLinks = {
  outgoing: NoteLink[];
  backlinks: NoteLink[];
};

export type GraphNode = {
  id: string;
  title: string;
  folderPath: string;
};

export type GraphEdge = {
  source: string;
  target: string;
  label: string;
  occurrences: number;
};

export type VaultGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

type NoteListResponse = { notes: PersistedNote[] };
type NoteResponse = { note: PersistedNote };

export class NotesApiError extends Error {
  status: number;
  code: string;
  currentNote?: PersistedNote;

  constructor(status: number, code: string, message: string, currentNote?: PersistedNote) {
    super(message);
    this.name = "NotesApiError";
    this.status = status;
    this.code = code;
    this.currentNote = currentNote;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    throw new NotesApiError(0, "NETWORK_ERROR", error instanceof Error ? error.message : "Network request failed.");
  }

  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw new NotesApiError(
      response.status,
      typeof body.error === "string" ? body.error : "API_ERROR",
      typeof body.message === "string" ? body.message : `Request failed with HTTP ${response.status}.`,
      body.currentNote as PersistedNote | undefined,
    );
  }
  return body as T;
}

export async function listNotes(): Promise<PersistedNote[]> {
  const result = await request<NoteListResponse>("/api/notes");
  return result.notes;
}

export async function createNote(note: NoteDocument): Promise<PersistedNote> {
  const result = await request<NoteResponse>("/api/notes", {
    method: "POST",
    body: JSON.stringify(note),
  });
  return result.note;
}

export async function updateNote(note: NoteDocument, expectedRevision: number): Promise<PersistedNote> {
  const result = await request<NoteResponse>(`/api/notes/${encodeURIComponent(note.id)}`, {
    method: "PUT",
    body: JSON.stringify({
      id: note.id,
      title: note.title,
      folderPath: note.folderPath,
      content: note.content,
      expectedRevision,
    }),
  });
  return result.note;
}

export async function deleteNote(id: string): Promise<void> {
  await request<{ ok: true }>(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function listFolders(): Promise<VaultFolder[]> {
  const result = await request<{ folders: VaultFolder[] }>("/api/vault/folders");
  return result.folders;
}

export async function createFolder(path: string): Promise<VaultFolder> {
  const result = await request<{ folder: VaultFolder }>("/api/vault/folders", {
    method: "POST",
    body: JSON.stringify({ path }),
  });
  return result.folder;
}

export async function renameFolder(path: string, newPath: string): Promise<void> {
  await request<{ ok: true }>("/api/vault/folders", {
    method: "PATCH",
    body: JSON.stringify({ path, newPath }),
  });
}

export async function deleteFolder(path: string): Promise<void> {
  await request<{ ok: true }>(`/api/vault/folders?path=${encodeURIComponent(path)}`, { method: "DELETE" });
}

export async function reindexVault(): Promise<void> {
  await request<{ ok: true }>("/api/vault/reindex", { method: "POST" });
}

export async function listTags(): Promise<VaultTag[]> {
  const result = await request<{ tags: VaultTag[] }>("/api/vault/tags");
  return result.tags;
}

export async function searchVault(query: string, tag?: string): Promise<SearchResult[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (tag) params.set("tag", tag);
  const result = await request<{ results: SearchResult[] }>(`/api/vault/search?${params.toString()}`);
  return result.results;
}

export async function getNoteLinks(id: string): Promise<NoteLinks> {
  return request<NoteLinks>(`/api/vault/notes/${encodeURIComponent(id)}/links`);
}

export async function getVaultGraph(): Promise<VaultGraph> {
  return request<VaultGraph>("/api/vault/graph");
}
