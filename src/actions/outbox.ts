import {
  type Handler,
  type OutboxRow,
  getNote,
  insertOutbox,
  parseJson,
} from "./shared";

export const outboxHandlers: {
  logUncertainty: Handler<"logUncertainty">;
  queueInboxCapture: Handler<"queueInboxCapture">;
  queueUpdatePr: Handler<"queueUpdatePr">;
  queueFilesPr: Handler<"queueFilesPr">;
  remapPendingPath: Handler<"remapPendingPath">;
  logSearchMiss: Handler<"logSearchMiss">;
  markSynced: Handler<"markSynced">;
  discardPending: Handler<"discardPending">;
} = {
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
          bumpReviewDates: args.bumpReviewDates ?? true,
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

  async discardPending(db, args) {
    let discarded = 0;
    for (const id of args.ids) {
      const res = await db
        .prepare("DELETE FROM outbox WHERE id = ? AND synced_at IS NULL")
        .bind(id)
        .run();
      discarded += res.meta.changes ?? 0;
    }
    return { discarded };
  },
};
