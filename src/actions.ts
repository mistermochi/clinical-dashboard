/**
 * Server actions, ported 1:1 from the Muse space's
 * `server/src/actions.ts` (Drizzle over SQLite) to raw D1 prepared
 * statements. Behaviour, queue payloads and error messages are
 * unchanged; only the storage layer differs.
 *
 * Timestamps are stored as epoch milliseconds, exactly as before.
 */
import {
  actionSchemas,
  type ActionName,
  type ActionRequest,
  type ActionResponse,
} from "../shared/actions";
import { SEED_NOTES } from "./seed-data";
import { runSurveillance } from "./surveillance";

const REPO_DIR = "clinical/condition/endo";

interface NoteRow {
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
  excerpt: string;
  summary: string;
  repo_path: string;
  outcome: string | null;
  outcome_at: number | null;
  updated_at: number;
}
interface FlagRow {
  id: number;
  note_id: number;
  reason: string;
  source: string;
  flagged_on: string;
  status: string;
}
interface UncertaintyRow {
  id: number;
  note_id: number | null;
  kind: string;
  text: string;
  created_at: number;
}
interface OutboxRow {
  id: number;
  kind: string;
  note_id: number | null;
  note_slug: string;
  note_title: string;
  detail: string;
  created_at: number;
  synced_at: number | null;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
const iso = (ms: number | null): string | null =>
  ms == null ? null : new Date(ms).toISOString();

async function loadState(db: D1Database): Promise<ActionResponse<"getState">> {
  const [notes, flags, uncertainties, pending, sync] = await Promise.all([
    db
      .prepare("SELECT * FROM notes ORDER BY batch_due ASC, id ASC")
      .all<NoteRow>(),
    db.prepare("SELECT * FROM flags ORDER BY id ASC").all<FlagRow>(),
    db
      .prepare("SELECT * FROM uncertainties ORDER BY id ASC")
      .all<UncertaintyRow>(),
    db
      .prepare(
        "SELECT * FROM outbox WHERE synced_at IS NULL ORDER BY id ASC",
      )
      .all<OutboxRow>(),
    db
      .prepare("SELECT * FROM sync_state WHERE id = 1")
      .first<{ last_synced_at: number | null; last_refresh_at: number | null }>(),
  ]);

  return {
    notes: notes.results.map((n) => {
      const flag = flags.results.find(
        (f) => f.note_id === n.id && f.status === "pending_verification",
      );
      return {
        id: n.id,
        slug: n.slug,
        title: n.title,
        specialty: n.specialty,
        volatility: n.volatility,
        depth: n.depth,
        status: n.status,
        reviewDue: n.review_due,
        batchDue: n.batch_due,
        evidenceLastChecked: n.evidence_last_checked,
        evidenceSources: parseJson<string[]>(n.evidence_sources, []),
        keywords: n.keywords,
        aliases: parseJson<string[]>(n.aliases, []),
        excerpt: parseJson<string[]>(n.excerpt, []),
        summary: parseJson<[string, string[]][]>(n.summary, []),
        repoPath: n.repo_path,
        outcome: n.outcome,
        outcomeAt: iso(n.outcome_at),
        flag: flag
          ? {
              id: flag.id,
              reason: flag.reason,
              source: flag.source,
              flaggedOn: flag.flagged_on,
              status: flag.status,
            }
          : null,
        uncertainties: uncertainties.results
          .filter((u) => u.note_id === n.id)
          .map((u) => ({
            id: u.id,
            text: u.text,
            createdAt: new Date(u.created_at).toISOString(),
          })),
      };
    }),
    pending: pending.results.map((o) => ({
      id: o.id,
      kind: o.kind,
      noteSlug: o.note_slug,
      noteTitle: o.note_title,
      detail: parseJson<Record<string, unknown>>(o.detail, {}),
      createdAt: new Date(o.created_at).toISOString(),
      syncedAt: iso(o.synced_at),
    })),
    pendingCount: pending.results.length,
    lastSyncedAt: iso(sync?.last_synced_at ?? null),
    lastRefreshAt: iso(sync?.last_refresh_at ?? null),
  };
}

function addMonths(dateStr: string, months: number): string {
  const [y = 2027, m = 1, d = 1] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}
const today = (): string => new Date().toISOString().slice(0, 10);

async function getNote(db: D1Database, noteId: number): Promise<NoteRow> {
  const note = await db
    .prepare("SELECT * FROM notes WHERE id = ?")
    .bind(noteId)
    .first<NoteRow>();
  if (!note) throw new Error("Note not found. Reload and try again.");
  return note;
}

async function insertOutbox(
  db: D1Database,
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

async function seedNotes(
  db: D1Database,
): Promise<ActionResponse<"seedNotes">> {
  const existing = await db
    .prepare("SELECT id FROM notes LIMIT 1")
    .first<{ id: number }>();
  if (existing) return { seeded: 0, alreadyPresent: true };
  const now = Date.now();
  let seeded = 0;
  for (const n of SEED_NOTES) {
    const res = await db
      .prepare(
        `INSERT INTO notes (slug, title, specialty, volatility, depth, status,
           review_due, batch_due, evidence_last_checked, evidence_sources,
           keywords, aliases, excerpt, summary, repo_path, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, '[]', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        n.slug,
        n.title,
        n.specialty,
        n.volatility,
        n.depth,
        n.status,
        n.reviewDue,
        n.reviewDue,
        n.keywords,
        JSON.stringify("aliases" in n ? (n.aliases ?? []) : []),
        JSON.stringify(n.excerpt),
        JSON.stringify(n.summary),
        `${REPO_DIR}/${n.title}.md`,
        now,
      )
      .run();
    if (n.flag) {
      await db
        .prepare(
          "INSERT INTO flags (note_id, reason, source, flagged_on, status) VALUES (?, ?, ?, ?, 'pending_verification')",
        )
        .bind(
          Number(res.meta.last_row_id),
          n.flag.reason,
          n.flag.source,
          n.flag.flaggedOn,
        )
        .run();
    }
    seeded++;
  }
  return { seeded, alreadyPresent: false };
}

type Handler<N extends ActionName> = (
  db: D1Database,
  args: ActionRequest<N>,
) => Promise<ActionResponse<N>>;

const handlers: { [N in ActionName]: Handler<N> } = {
  async getState(db) {
    // First run on a fresh D1: seed the 12 endo pilot notes so the
    // panel is usable before GitHub connects (the Muse space seeded
    // these via a one-time post-submit action).
    const any = await db
      .prepare("SELECT id FROM notes LIMIT 1")
      .first<{ id: number }>();
    if (!any) await seedNotes(db);
    return loadState(db);
  },

  seedNotes,

  async recordOutcome(db, args) {
    const note = await getNote(db, args.noteId);
    const now = Date.now();
    let reviewDue = note.review_due;
    const detail: Record<string, unknown> = { repoPath: note.repo_path };
    let evidenceLastChecked = note.evidence_last_checked;

    if (args.outcome === "done") {
      const months =
        note.volatility === "high" ? 6 : note.volatility === "low" ? 24 : 12;
      const checked = args.evidenceLastCheckedOverride ?? today();
      reviewDue = args.reviewDueOverride ?? addMonths(checked, months);
      evidenceLastChecked = checked;
      detail.evidenceLastChecked = checked;
      detail.reviewDue = reviewDue;
      detail.previousReviewDue = note.review_due;
    }
    if (args.outcome === "uncertain") {
      const text = (args.uncertaintyText ?? "").trim();
      if (!text) throw new Error("Write what you are unsure about first.");
      await db
        .prepare(
          "INSERT INTO uncertainties (note_id, kind, text, created_at) VALUES (?, 'uncertainty', ?, ?)",
        )
        .bind(note.id, text, now)
        .run();
      detail.uncertainty = text;
      detail.capture = {
        kind: "uncertainty",
        question: text,
        context: args.uncertaintyContext ?? "",
        priorityHigh: args.priorityHigh ?? false,
        noteTitle: note.title,
        notePath: note.repo_path,
        specialty: note.specialty,
      };
    }

    await db
      .prepare(
        "UPDATE notes SET outcome = ?, outcome_at = ?, updated_at = ?, review_due = ?, evidence_last_checked = ? WHERE id = ?",
      )
      .bind(args.outcome, now, now, reviewDue, evidenceLastChecked, note.id)
      .run();

    if (args.outcome !== "skipped" && args.queueOutbox !== false) {
      await insertOutbox(db, {
        kind: args.outcome,
        noteId: note.id,
        noteSlug: note.slug,
        noteTitle: note.title,
        detail,
        createdAt: now,
      });
    }
    return { ok: true, reviewDue };
  },

  async logUncertainty(db, args) {
    const note = await getNote(db, args.noteId);
    const now = Date.now();
    const kind = args.kind ?? "uncertainty";
    await db
      .prepare(
        "INSERT INTO uncertainties (note_id, kind, text, created_at) VALUES (?, 'uncertainty', ?, ?)",
      )
      .bind(note.id, args.text, now)
      .run();
    if (args.queueOutbox !== false) {
      await insertOutbox(db, {
        kind: kind === "lookup-later" ? "lookup_later" : "uncertain",
        noteId: note.id,
        noteSlug: note.slug,
        noteTitle: note.title,
        detail: {
          repoPath: note.repo_path,
          uncertainty: args.text,
          capture: {
            kind,
            question: args.text,
            context: args.context ?? "",
            priorityHigh: args.priorityHigh ?? false,
            noteTitle: note.title,
            notePath: note.repo_path,
            specialty: note.specialty,
          },
        },
        createdAt: now,
      });
    }
    return { ok: true };
  },

  async queueInboxCapture(db, args) {
    const now = Date.now();
    await db
      .prepare(
        "INSERT INTO uncertainties (note_id, kind, text, created_at) VALUES (NULL, ?, ?, ?)",
      )
      .bind(
        args.kind === "search-miss" ? "search_miss" : "uncertainty",
        args.question,
        now,
      )
      .run();
    await insertOutbox(db, {
      kind:
        args.kind === "search-miss"
          ? "search_miss"
          : args.kind === "lookup-later"
            ? "lookup_later"
            : "uncertain",
      noteId: null,
      noteSlug: "",
      noteTitle: args.noteTitle ?? args.question,
      detail: {
        repoPath: args.notePath ?? null,
        uncertainty: args.question,
        capture: {
          kind: args.kind,
          question: args.question,
          context: args.context ?? "",
          priorityHigh: args.priorityHigh ?? false,
          noteTitle: args.noteTitle ?? null,
          notePath: args.notePath ?? null,
          specialty: args.specialty ?? null,
        },
      },
      createdAt: now,
    });
    return { ok: true };
  },

  async queueUpdatePr(db, args) {
    const id = await insertOutbox(db, {
      kind: "update_pr",
      noteId: args.noteId ?? null,
      noteSlug: args.noteSlug,
      noteTitle: args.noteTitle,
      detail: {
        repoPath: args.notePath,
        update: {
          outcome: args.outcome,
          source: args.source ?? "review",
          editedBody: args.editedBody,
          baseBody: args.baseBody,
          baseRaw: args.baseRaw ?? null,
          ancestorRaw: args.ancestorRaw ?? null,
          frontmatterOverrides: args.frontmatterOverrides ?? null,
          combinedWithNewer: args.combinedWithNewer ?? false,
          exactNoteText: args.exactNoteText ?? null,
          snapshot: {
            baseCommitSha: args.baseCommitSha ?? null,
            blobSha: args.blobSha ?? null,
            mainBlobSha: args.mainBlobSha ?? null,
            branch: args.snapshotBranch ?? null,
          },
          references: args.references,
          evidenceSourceAdditions: args.evidenceSourceAdditions,
          practiceChange: args.practiceChange,
          reviewDue: args.reviewDue,
          reviewDueEdited: args.reviewDueEdited,
          volatility: args.volatility,
          depth: args.depth,
          specialty: args.specialty,
          setActive: args.setActive,
          pendingImages: args.pendingImages ?? [],
        },
      },
      createdAt: Date.now(),
    });
    return { ok: true, id };
  },

  async queueFilesPr(db, args) {
    const id = await insertOutbox(db, {
      kind: "files_pr",
      noteId: null,
      noteSlug: "files",
      noteTitle: args.summary,
      detail: {
        filesPr: {
          summary: args.summary,
          summaryLines: args.summaryLines,
          entries: args.entries,
          ops: args.ops,
        },
      },
      createdAt: Date.now(),
    });
    return { ok: true, id };
  },

  async remapPendingPath(db, args) {
    const rows = (
      await db
        .prepare("SELECT * FROM outbox WHERE synced_at IS NULL")
        .all<OutboxRow>()
    ).results;
    const map = (path: string): string =>
      args.folder
        ? path === args.from || path.startsWith(`${args.from}/`)
          ? args.to + path.slice(args.from.length)
          : path
        : path === args.from
          ? args.to
          : path;
    let changed = 0;
    for (const row of rows) {
      if (row.kind === "files_pr") continue;
      const detail = parseJson<Record<string, unknown>>(row.detail, {});
      let touched = false;
      if (typeof detail.repoPath === "string") {
        const next = map(detail.repoPath);
        if (next !== detail.repoPath) {
          detail.repoPath = next;
          touched = true;
        }
      }
      const capture = detail.capture;
      if (capture && typeof capture === "object") {
        const c = capture as Record<string, unknown>;
        if (typeof c.notePath === "string") {
          const next = map(c.notePath);
          if (next !== c.notePath) {
            c.notePath = next;
            touched = true;
          }
        }
      }
      if (touched) {
        changed++;
        await db
          .prepare("UPDATE outbox SET detail = ? WHERE id = ?")
          .bind(JSON.stringify(detail), row.id)
          .run();
      }
    }
    return { ok: true, changed };
  },

  async decideFlag(db, args) {
    const flag = await db
      .prepare("SELECT * FROM flags WHERE id = ?")
      .bind(args.flagId)
      .first<FlagRow>();
    if (!flag) throw new Error("Flag not found. Reload and try again.");
    const note = await getNote(db, flag.note_id);
    const now = Date.now();
    await db
      .prepare("UPDATE flags SET status = ?, decided_at = ? WHERE id = ?")
      .bind(args.decision, now, flag.id)
      .run();
    if (args.queueOutbox !== false) {
      await insertOutbox(db, {
        kind: args.decision === "accepted" ? "flag_accepted" : "flag_dismissed",
        noteId: note.id,
        noteSlug: note.slug,
        noteTitle: note.title,
        detail: {
          repoPath: note.repo_path,
          flagReason: flag.reason,
          flagSource: flag.source,
          flaggedOn: flag.flagged_on,
        },
        createdAt: now,
      });
    }
    return { ok: true };
  },

  async logSearchMiss(db, args) {
    const pending = (
      await db
        .prepare("SELECT * FROM outbox WHERE synced_at IS NULL")
        .all<OutboxRow>()
    ).results;
    const already = pending.some(
      (o) =>
        o.kind === "search_miss" &&
        parseJson<{ query?: string }>(o.detail, {}).query?.toLowerCase() ===
          args.query.toLowerCase(),
    );
    if (already) return { ok: true, alreadyLogged: true };
    const now = Date.now();
    await db
      .prepare(
        "INSERT INTO uncertainties (note_id, kind, text, created_at) VALUES (NULL, 'search_miss', ?, ?)",
      )
      .bind(args.query, now)
      .run();
    await insertOutbox(db, {
      kind: "search_miss",
      noteId: null,
      noteSlug: "",
      noteTitle: args.query,
      detail: {
        query: args.query,
        capture: {
          kind: "search-miss",
          question: args.query,
          context: "",
          priorityHigh: false,
          noteTitle: null,
          notePath: null,
          specialty: null,
        },
      },
      createdAt: now,
    });
    return { ok: true, alreadyLogged: false };
  },

  async clearBatchOutcomes(db, args) {
    await db
      .prepare(
        "UPDATE notes SET outcome = NULL, outcome_at = NULL, updated_at = ? WHERE batch_due = ?",
      )
      .bind(Date.now(), args.batchDue)
      .run();
    return { ok: true };
  },

  async getSyncQueue(db) {
    const state = await loadState(db);
    return {
      pending: state.pending,
      pendingCount: state.pendingCount,
      lastSyncedAt: state.lastSyncedAt,
    };
  },

  async markSynced(db, args) {
    const now = Date.now();
    let marked = 0;
    for (const id of args.ids) {
      const res = await db
        .prepare("UPDATE outbox SET synced_at = ? WHERE id = ?")
        .bind(now, id)
        .run();
      marked += res.meta.changes ?? 0;
    }
    await db
      .prepare("UPDATE sync_state SET last_synced_at = ? WHERE id = 1")
      .bind(now)
      .run();
    return { marked, lastSyncedAt: new Date(now).toISOString() };
  },

  async upsertNotes(db, args) {
    const now = Date.now();
    let inserted = 0;
    let updated = 0;
    for (const n of args.notes) {
      const existing = await db
        .prepare("SELECT * FROM notes WHERE slug = ?")
        .bind(n.slug)
        .first<NoteRow>();
      const values = [
        n.title,
        n.specialty,
        n.volatility,
        n.depth,
        n.status,
        n.reviewDue,
        n.evidenceLastChecked ?? null,
        JSON.stringify(n.evidenceSources ?? []),
        n.keywords ?? "",
        n.aliases ? JSON.stringify(n.aliases) : (existing?.aliases ?? "[]"),
        JSON.stringify(n.excerpt ?? []),
        JSON.stringify(n.summary ?? []),
        n.repoPath,
        now,
      ];
      if (existing) {
        await db
          .prepare(
            `UPDATE notes SET title = ?, specialty = ?, volatility = ?, depth = ?,
               status = ?, review_due = ?, evidence_last_checked = ?,
               evidence_sources = ?, keywords = ?, aliases = ?, excerpt = ?,
               summary = ?, repo_path = ?, updated_at = ? WHERE id = ?`,
          )
          .bind(...values, existing.id)
          .run();
        updated++;
      } else {
        await db
          .prepare(
            `INSERT INTO notes (slug, batch_due, title, specialty, volatility,
               depth, status, review_due, evidence_last_checked,
               evidence_sources, keywords, aliases, excerpt, summary,
               repo_path, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(n.slug, n.reviewDue, ...values)
          .run();
        inserted++;
      }
    }
    await db
      .prepare("UPDATE sync_state SET last_synced_at = ? WHERE id = 1")
      .bind(now)
      .run();
    return { inserted, updated };
  },

  async refreshDaily(db) {
    const now = Date.now();
    await db
      .prepare("UPDATE sync_state SET last_refresh_at = ? WHERE id = 1")
      .bind(now)
      .run();
    const state = await loadState(db);
    const pendingKinds: Record<string, number> = {};
    for (const p of state.pending)
      pendingKinds[p.kind] = (pendingKinds[p.kind] ?? 0) + 1;
    return {
      pendingCount: state.pendingCount,
      pendingKinds,
      notesTotal: state.notes.length,
      flagsPending: state.notes.filter((n) => n.flag).length,
      lastSyncedAt: state.lastSyncedAt,
      refreshedAt: new Date(now).toISOString(),
    };
  },
  async listEvidenceInbox(db) {
    const { results } = await db.prepare(
      `SELECT e.*, w.label AS source_label, w.hierarchy_tier AS tier
       FROM evidence_inbox e LEFT JOIN watch_sources w ON w.id=e.source_id
       WHERE e.status IN ('new','accepted') ORDER BY e.detected_at DESC LIMIT 100`,
    ).all<Record<string, unknown>>();
    const items = results.map((r) => ({
      id: Number(r.id), title: String(r.title), url: String(r.url),
      doi: (r.doi as string) ?? null, publishedAt: (r.published_at as string) ?? null,
      detectedAt: Number(r.detected_at), status: String(r.status),
      sourceLabel: (r.source_label as string) ?? null, tier: (r.tier as string) ?? null,
    }));
    return { items, newCount: items.filter((i) => i.status === "new").length };
  },
  async decideEvidenceInbox(db, args) {
    await db.prepare("UPDATE evidence_inbox SET status=? WHERE id=?").bind(args.decision, args.id).run();
    await db.prepare("INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)")
      .bind(Date.now(), "kwan", `inbox.${args.decision}`, String(args.id), "{}").run();
    return { ok: true };
  },
  async runSurveillanceNow(db) { return runSurveillance(db); },
  async listDocuments(db) {
    const { results } = await db.prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM doc_sections s WHERE s.document_id=d.id) AS sections
       FROM documents d ORDER BY d.created_at DESC LIMIT 100`).all<Record<string, unknown>>();
    return { documents: results.map((r) => ({
      id: Number(r.id), title: String(r.title), issuer: (r.issuer as string) ?? null,
      year: r.year == null ? null : Number(r.year), doi: (r.doi as string) ?? null,
      pageCount: Number(r.page_count), status: String(r.status),
      failure: (r.failure as string) ?? null, sections: Number(r.sections),
      createdAt: Number(r.created_at),
    })) };
  },
  async getDocument(db, args) {
    const doc = await db.prepare("SELECT * FROM documents WHERE id=?").bind(args.id).first<Record<string, unknown>>();
    if (!doc) throw new Error("Document not found.");
    const { results } = await db.prepare(
      "SELECT * FROM doc_sections WHERE document_id=? ORDER BY ord").bind(args.id).all<Record<string, unknown>>();
    return {
      id: Number(doc.id), title: String(doc.title), issuer: (doc.issuer as string) ?? null,
      pageCount: Number(doc.page_count), status: String(doc.status),
      sections: results.map((r) => ({ ord: Number(r.ord), heading: String(r.heading),
        pageStart: Number(r.page_start), pageEnd: Number(r.page_end), charCount: Number(r.char_count) })),
    };
  },

  async listRecommendations(db, args) {
    const { results } = await db.prepare(
      "SELECT * FROM recommendations WHERE document_id=? ORDER BY chapter, label").bind(args.documentId).all<Record<string, unknown>>();
    return { recommendations: results.map((r) => ({
      id: Number(r.id), kind: String(r.kind), label: String(r.label),
      chapter: (r.chapter as string) ?? null, statement: String(r.statement),
      grade: (r.grade as string) ?? null, population: (r.population as string) ?? null,
      thresholds: parseJson(String(r.thresholds ?? "[]"), []),
      quote: String(r.quote), page: Number(r.page),
      sectionHeading: (r.section_heading as string) ?? null,
      method: String(r.extraction_method), confidence: String(r.confidence),
    })) };
  },
  async saveRecommendations(db, args) {
    const doc = await db.prepare("SELECT id FROM documents WHERE id=?").bind(args.documentId).first();
    if (!doc) throw new Error("Document not found.");
    // Idempotent re-extract: replace the document's rows wholesale.
    await db.prepare("DELETE FROM recommendations WHERE document_id=?").bind(args.documentId).run();
    for (const r of args.rows) {
      const sec = await db.prepare("SELECT id FROM doc_sections WHERE document_id=? AND ord=?")
        .bind(args.documentId, r.sectionOrd).first<{ id: number }>();
      await db.prepare(
        `INSERT INTO recommendations(document_id,kind,label,chapter,statement,grade,population,
         thresholds,quote,page,section_id,section_heading,extraction_method,confidence,status,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'extracted',?)`,
      ).bind(args.documentId, r.kind, r.label, r.chapter, r.statement, r.grade, r.population,
        JSON.stringify(r.thresholds), r.quote, r.page, sec?.id ?? null, r.sectionHeading,
        r.method, r.confidence, Date.now()).run();
    }
    const status = args.rows.length ? "extracted" : "extracted-empty";
    await db.prepare("UPDATE documents SET status=? WHERE id=?").bind(status, args.documentId).run();
    await db.prepare("INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)")
      .bind(Date.now(), "kwan", "document.extracted", String(args.documentId),
        JSON.stringify({ rows: args.rows.length })).run();
    return { saved: args.rows.length,
      graded: args.rows.filter((r) => r.kind === "graded").length,
      practicePoints: args.rows.filter((r) => r.kind === "practice-point").length, status };
  },
};

export function isActionName(name: string): name is ActionName {
  return name in actionSchemas;
}

/** Validate args against the shared schema, run the handler, validate out. */
export async function runAction(
  db: D1Database,
  name: ActionName,
  rawArgs: unknown,
): Promise<unknown> {
  const schema = actionSchemas[name];
  const parsed = schema.request.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".");
    throw new Error(
      `Invalid request${path ? ` (${path})` : ""}: ${first?.message ?? "check the fields and try again."}`,
    );
  }
  const result = await handlers[name](db, parsed.data as never);
  return schema.response.parse(result);
}
