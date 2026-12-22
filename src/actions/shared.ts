import type {
  ActionName,
  ActionRequest,
  ActionResponse,
} from "../../shared/actions";
import type { DbLike } from "../db-shim";

export interface NoteRow {
  id: number;
  slug: string;
  title: string;
  specialty: string;
  volatility: string;
  depth: string;
  status: string;
  review_due: string;
  batch_due: string;
  evidence_last_checked: string | null;
  evidence_sources: string;
  keywords: string;
  aliases: string;
  repo_path: string;
  outcome: string | null;
  outcome_at: number | null;
  updated_at: number;
}

export interface FlagRow {
  id: number;
  note_id: number;
  reason: string;
  source: string;
  flagged_on: string;
  status: string;
}

export interface UncertaintyRow {
  id: number;
  note_id: number | null;
  kind: string;
  text: string;
  created_at: number;
}

export interface OutboxRow {
  id: number;
  kind: string;
  note_id: number | null;
  note_slug: string;
  note_title: string;
  detail: string;
  created_at: number;
  synced_at: number | null;
}

export type Handler<N extends ActionName> = (
  db: DbLike,
  args: ActionRequest<N>,
) => Promise<ActionResponse<N>>;

export function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const iso = (ms: number | null): string | null =>
  ms == null ? null : new Date(ms).toISOString();

export function addMonths(dateStr: string, months: number): string {
  const [y = 2027, m = 1, d = 1] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}

export const today = (): string => new Date().toISOString().slice(0, 10);

export async function getNote(db: DbLike, noteId: number): Promise<NoteRow> {
  const note = await db
    .prepare("SELECT * FROM notes WHERE id = ?")
    .bind(noteId)
    .first<NoteRow>();
  if (!note) throw new Error("Note not found. Reload and try again.");
  return note;
}

export async function insertOutbox(
  db: DbLike,
  row: {
    kind: string;
    noteId: number | null;
    noteSlug: string;
    noteTitle: string;
    detail: Record<string, unknown>;
    createdAt: number;
  },
): Promise<number> {
  const res = await db
    .prepare(
      "INSERT INTO outbox (kind, note_id, note_slug, note_title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      row.kind,
      row.noteId,
      row.noteSlug,
      row.noteTitle,
      JSON.stringify(row.detail),
      row.createdAt,
    )
    .run();
  return Number(res.meta.last_row_id ?? 0);
}
