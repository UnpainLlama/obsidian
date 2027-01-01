export type SqlValue = string | number | null;

export interface D1Result<T = unknown> {
  success: boolean;
  results?: T[];
  meta: {
    changes: number;
    duration?: number;
    last_row_id?: number;
    rows_read?: number;
    rows_written?: number;
  };
}

export interface D1PreparedStatement {
  bind(...values: SqlValue[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = unknown>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

export interface R2ObjectBody {
  key: string;
  size: number;
  httpEtag: string;
  body: ReadableStream<Uint8Array>;
  writeHttpMetadata(headers: Headers): void;
}

export interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer,
    options?: {
      httpMetadata?: {
        contentType?: string;
        contentDisposition?: string;
        cacheControl?: string;
      };
    },
  ): Promise<{ key: string; size: number } | null>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(keys: string | string[]): Promise<void>;
}

export type WorkerEnvironment = {
  DB?: D1Database;
  EVIDENCE_BUCKET?: R2Bucket;
  ALLOW_LOCAL_DEV?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  OWNER_EMAIL?: string;
};

export type NoteRow = {
  id: string;
  title: string;
  folder_path: string;
  content: string;
  revision: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type NoteRecord = {
  id: string;
  title: string;
  folderPath: string;
  content: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export function toNoteRecord(row: NoteRow): NoteRecord {
  return {
    id: row.id,
    title: row.title,
    folderPath: row.folder_path,
    content: row.content,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
