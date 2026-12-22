import type { ActionResponse } from "../../shared/actions";
import type { DbLike } from "../db-shim";
import {
  type FlagRow,
  type Handler,
  type NoteRow,
  type OutboxRow,
  type UncertaintyRow,
  iso,
  parseJson,
} from "./shared";

async function loadState(db: DbLike): Promise<ActionResponse<"getState">> {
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

export const stateHandlers: {
  getState: Handler<"getState">;
} = {
  async getState(db) {
    // Notes come solely from live GitHub data (vault index + bodies);
    // D1 only holds review state for notes the user has interacted with.
    return loadState(db);
  },
};
