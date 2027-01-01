import type { NoteDocument } from "./starter-notes";

export type PersistedNote = NoteDocument & {
  revision: number;
  createdAt: string;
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
