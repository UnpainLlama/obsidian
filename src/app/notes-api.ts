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

type NoteListResponse = { notes: PersistedNote[]; nextCursor?: string | null };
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
  const method = (init?.method ?? "GET").toUpperCase();
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const requestBody = init?.body ?? (["POST", "PUT", "PATCH"].includes(method) ? "{}" : undefined);
  try {
    response = await fetch(url, {
      ...init,
      method,
      body: requestBody,
      headers: {
        Accept: "application/json",
        ...(requestBody !== undefined && !isFormData ? { "Content-Type": "application/json" } : {}),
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

async function listAllNotePages(path: string): Promise<PersistedNote[]> {
  const notes: PersistedNote[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`;
    const result: NoteListResponse = await request<NoteListResponse>(path + query);
    notes.push(...result.notes);
    cursor = result.nextCursor ?? null;
  } while (cursor !== null);
  return notes;
}

export async function listNotes(): Promise<PersistedNote[]> {
  const notes = await listAllNotePages("/api/notes");
  return notes.sort((a, b) => a.folderPath.localeCompare(b.folderPath) || a.title.localeCompare(b.title));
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

export async function listTrashNotes(): Promise<PersistedNote[]> {
  return listAllNotePages("/api/notes/trash");
}

export async function restoreTrashNote(id: string): Promise<PersistedNote> {
  const result = await request<NoteResponse>(`/api/notes/${encodeURIComponent(id)}/restore`, { method: "POST" });
  return result.note;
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


export type PentestEngagement = {
  id: string;
  name: string;
  scopeSummary: string;
  status: "planning" | "active" | "completed" | "archived";
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  updatedAt: string;
  findingCount: number;
};

export type PentestFinding = {
  id: string;
  engagementId: string | null;
  noteId: string | null;
  title: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  status: "open" | "confirmed" | "remediation" | "resolved" | "false_positive";
  target: string;
  summary: string;
  impact: string;
  remediation: string;
  createdAt: string;
  updatedAt: string;
  evidenceCount: number;
};

export type EvidenceAttachment = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
};

export type EvidenceRecord = {
  id: string;
  findingId: string | null;
  noteId: string | null;
  title: string;
  description: string;
  evidenceType: "screenshot" | "request-response" | "command-output" | "log" | "document" | "file" | "other";
  capturedAt: string | null;
  createdAt: string;
  updatedAt: string;
  attachments: EvidenceAttachment[];
};

async function requestEvidence<T>(url: string, init?: RequestInit): Promise<T> {
  return request<T>(url, init);
}

export async function listEngagements(): Promise<PentestEngagement[]> {
  const result = await requestEvidence<{ engagements: PentestEngagement[] }>("/api/evidence/engagements");
  return result.engagements;
}

export async function createEngagement(input: {
  name: string;
  scopeSummary: string;
  status?: PentestEngagement["status"];
}): Promise<PentestEngagement> {
  const result = await requestEvidence<{ engagement: PentestEngagement }>("/api/evidence/engagements", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return result.engagement;
}

export async function listFindings(filters: { noteId?: string; engagementId?: string } = {}): Promise<PentestFinding[]> {
  const params = new URLSearchParams();
  if (filters.noteId) params.set("noteId", filters.noteId);
  if (filters.engagementId) params.set("engagementId", filters.engagementId);
  const result = await requestEvidence<{ findings: PentestFinding[] }>(`/api/evidence/findings?${params.toString()}`);
  return result.findings;
}

export async function createFinding(input: {
  engagementId?: string | null;
  noteId?: string | null;
  title: string;
  severity?: PentestFinding["severity"];
  target?: string;
  summary?: string;
  impact?: string;
  remediation?: string;
}): Promise<PentestFinding> {
  const result = await requestEvidence<{ finding: PentestFinding }>("/api/evidence/findings", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return result.finding;
}

export async function updateFinding(id: string, input: {
  status?: PentestFinding["status"];
  severity?: PentestFinding["severity"];
}): Promise<void> {
  await requestEvidence<{ ok: true }>(`/api/evidence/findings/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function listEvidenceRecords(filters: { noteId?: string; findingId?: string }): Promise<EvidenceRecord[]> {
  const params = new URLSearchParams();
  if (filters.noteId) params.set("noteId", filters.noteId);
  if (filters.findingId) params.set("findingId", filters.findingId);
  const result = await requestEvidence<{ records: EvidenceRecord[] }>(`/api/evidence/records?${params.toString()}`);
  return result.records;
}

export async function createEvidenceRecord(input: {
  findingId?: string | null;
  noteId?: string | null;
  title: string;
  description?: string;
  evidenceType?: EvidenceRecord["evidenceType"];
}): Promise<EvidenceRecord> {
  const result = await requestEvidence<{ record: EvidenceRecord }>("/api/evidence/records", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return result.record;
}

export async function uploadEvidenceAttachment(recordId: string, file: File): Promise<EvidenceAttachment> {
  const form = new FormData();
  form.set("file", file, file.name);
  let response: Response;
  try {
    response = await fetch(`/api/evidence/records/${encodeURIComponent(recordId)}/attachments`, {
      method: "POST",
      body: form,
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    throw new NotesApiError(0, "NETWORK_ERROR", error instanceof Error ? error.message : "Upload request failed.");
  }
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw new NotesApiError(
      response.status,
      typeof body.error === "string" ? body.error : "UPLOAD_FAILED",
      typeof body.message === "string" ? body.message : `Upload failed with HTTP ${response.status}.`,
    );
  }
  return body.attachment as EvidenceAttachment;
}

export async function deleteEvidenceAttachment(id: string): Promise<void> {
  await requestEvidence<{ ok: true }>(`/api/evidence/attachments/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function deleteEvidenceRecord(id: string): Promise<void> {
  await requestEvidence<{ ok: true }>(`/api/evidence/records/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function evidenceDownloadUrl(id: string): string {
  return `/api/evidence/attachments/${encodeURIComponent(id)}/download`;
}
