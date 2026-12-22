import {
  type FlagRow,
  type Handler,
  addMonths,
  getNote,
  insertOutbox,
  today,
} from "./shared";

export const reviewHandlers: {
  recordOutcome: Handler<"recordOutcome">;
  decideFlag: Handler<"decideFlag">;
  clearBatchOutcomes: Handler<"clearBatchOutcomes">;
} = {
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

  async clearBatchOutcomes(db, args) {
    await db
      .prepare(
        "UPDATE notes SET outcome = NULL, outcome_at = NULL, updated_at = ? WHERE batch_due = ?",
      )
      .bind(Date.now(), args.batchDue)
      .run();
    return { ok: true };
  },
};
