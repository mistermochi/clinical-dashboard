/**
 * Worker action tests against a D1 shim over bun:sqlite, using the
 * real migration SQL. Covers the ported server actions end to end:
 * empty-state (no hardcoded seed notes), outcomes, queueing, flags,
 * search misses, upserts, and request validation.
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runAction } from "../src/actions";
import worker from "../src/index";

/** Minimal D1Database surface the actions use: prepare/bind/first/all/run. */
function makeDb(): D1Database {
  const sqlite = new Database(":memory:");
  sqlite.exec(readFileSync("migrations/0001_init.sql", "utf8"));
  const prepare = (sql: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...p: unknown[]) {
        params = p;
        return stmt;
      },
      async first<T>() {
        return (sqlite.query(sql).get(...(params as never[])) ?? null) as T | null;
      },
      async all<T>() {
        return { results: sqlite.query(sql).all(...(params as never[])) as T[] };
      },
      async run() {
        const res = sqlite.query(sql).run(...(params as never[]));
        return {
          meta: {
            last_row_id: Number(res.lastInsertRowid),
            changes: res.changes,
          },
        };
      },
    };
    return stmt;
  };
  return { prepare } as unknown as D1Database;
}


/** Test fixture: two review-state rows via the real upsert action
 * (the app itself seeds nothing; notes come from live GitHub). */
async function fixtureNotes(db: D1Database) {
  await runAction(db, "upsertNotes", {
    notes: [
      { slug: "t1dm", title: "T1DM", specialty: "endo", volatility: "high",
        depth: "core", status: "active", reviewDue: "2027-01-04",
        aliases: ["T1D"], repoPath: "clinical/condition/endo/T1DM.md" },
      { slug: "graves-disease", title: "Graves' disease", specialty: "endo",
        volatility: "medium", depth: "core", status: "active",
        reviewDue: "2027-01-11",
        repoPath: "clinical/condition/endo/Graves' disease.md" },
    ],
  });
  const state = (await runAction(db, "getState", {})) as {
    notes: { id: number; slug: string }[];
  };
  const graves = state.notes.find((n) => n.slug === "graves-disease")!;
  await db.prepare(
    "INSERT INTO flags (note_id, reason, source, flagged_on, status) VALUES (?, ?, ?, ?, 'pending_verification')",
  ).bind(graves.id, "Check RAI guidance", "test", "2026-12-17").run();
  return runAction(db, "getState", {});
}

describe("worker actions on D1", () => {
  test("getState starts empty: no hardcoded seed notes", async () => {
    const db = makeDb();
    const empty = (await runAction(db, "getState", {})) as {
      notes: unknown[]; pendingCount: number;
    };
    expect(empty.notes.length).toBe(0);
    expect(empty.pendingCount).toBe(0);
    const state = (await fixtureNotes(db)) as {
      notes: { slug: string; flag: unknown; aliases: string[] }[];
    };
    expect(state.notes.length).toBe(2);
    expect(state.notes.filter((n) => n.flag).length).toBe(1);
    expect(state.notes.find((n) => n.slug === "t1dm")?.aliases).toContain("T1D");
  });

  test("recordOutcome done advances review due and queues sync", async () => {
    const db = makeDb();
    const state = (await fixtureNotes(db)) as {
      notes: { id: number; volatility: string }[];
    };
    const note = state.notes[0]!;
    const res = (await runAction(db, "recordOutcome", {
      noteId: note.id,
      outcome: "done",
      evidenceLastCheckedOverride: "2026-12-17",
    })) as { reviewDue: string };
    // high volatility -> +6 months, medium -> +12, low -> +24
    const months =
      note.volatility === "high" ? "2027-06-17" : "2027-12-17";
    expect(res.reviewDue).toBe(months);
    const queue = (await runAction(db, "getSyncQueue", {})) as {
      pendingCount: number;
      pending: { kind: string; id: number }[];
    };
    expect(queue.pendingCount).toBe(1);
    expect(queue.pending[0]?.kind).toBe("done");
    const marked = (await runAction(db, "markSynced", {
      ids: [queue.pending[0]!.id],
    })) as { marked: number };
    expect(marked.marked).toBe(1);
    const after = (await runAction(db, "getSyncQueue", {})) as {
      pendingCount: number;
      lastSyncedAt: string | null;
    };
    expect(after.pendingCount).toBe(0);
    expect(after.lastSyncedAt).not.toBeNull();
  });

  test("uncertain requires text; captures and search misses queue once", async () => {
    const db = makeDb();
    const state = (await fixtureNotes(db)) as {
      notes: { id: number }[];
    };
    await expect(
      runAction(db, "recordOutcome", {
        noteId: state.notes[0]!.id,
        outcome: "uncertain",
        uncertaintyText: "  ",
      }),
    ).rejects.toThrow("Write what you are unsure about first.");

    await runAction(db, "queueInboxCapture", {
      kind: "uncertainty",
      question: "Sick-day ketone threshold?",
      priorityHigh: true,
    });
    const miss1 = (await runAction(db, "logSearchMiss", {
      query: "Postherpetic neuralgia",
    })) as { alreadyLogged: boolean };
    const miss2 = (await runAction(db, "logSearchMiss", {
      query: "postherpetic neuralgia",
    })) as { alreadyLogged: boolean };
    expect(miss1.alreadyLogged).toBe(false);
    expect(miss2.alreadyLogged).toBe(true);

    const queue = (await runAction(db, "getSyncQueue", {})) as {
      pending: { kind: string; detail: { capture?: { question: string } } }[];
    };
    expect(queue.pending.map((p) => p.kind)).toEqual([
      "uncertain",
      "search_miss",
    ]);
    expect(queue.pending[0]?.detail.capture?.question).toContain("ketone");
  });

  test("queueUpdatePr / queueFilesPr / remapPendingPath round-trip", async () => {
    const db = makeDb();
    await runAction(db, "getState", {});
    const upd = (await runAction(db, "queueUpdatePr", {
      noteSlug: "t1dm",
      noteTitle: "T1DM",
      notePath: "clinical/condition/endo/T1DM.md",
      outcome: "updated",
      editedBody: "new body",
      baseBody: "old body",
      references: [],
      evidenceSourceAdditions: [],
      practiceChange: "",
      reviewDue: "2027-06-17",
      reviewDueEdited: false,
      volatility: "high",
      depth: "stub",
      specialty: "endo",
      setActive: true,
    })) as { id: number };
    expect(upd.id).toBeGreaterThan(0);
    await runAction(db, "queueFilesPr", {
      summary: "Rename 1 file",
      summaryLines: ["Rename A to B"],
      entries: [{ path: "B.md", sha: null, content: "x" }],
      ops: [],
    });
    const remap = (await runAction(db, "remapPendingPath", {
      from: "clinical/condition/endo/T1DM.md",
      to: "clinical/condition/endo/Type 1 diabetes.md",
      folder: false,
    })) as { changed: number };
    expect(remap.changed).toBe(1);
    const queue = (await runAction(db, "getSyncQueue", {})) as {
      pending: { kind: string; detail: { repoPath?: string } }[];
    };
    expect(queue.pending[0]?.detail.repoPath).toContain("Type 1 diabetes");
  });

  test("decideFlag, clearBatchOutcomes, upsertNotes, refreshDaily", async () => {
    const db = makeDb();
    const state = (await fixtureNotes(db)) as {
      notes: { id: number; batchDue: string; flag: { id: number } | null }[];
    };
    const flagged = state.notes.find((n) => n.flag)!;
    await runAction(db, "decideFlag", {
      flagId: flagged.flag!.id,
      decision: "dismissed",
    });
    const up = (await runAction(db, "upsertNotes", {
      notes: [
        {
          slug: "t1dm",
          title: "T1DM",
          specialty: "endo",
          volatility: "high",
          depth: "core",
          status: "active",
          reviewDue: "2027-07-01",
          repoPath: "clinical/condition/endo/T1DM.md",
        },
        {
          slug: "new-note",
          title: "New note",
          specialty: "endo",
          volatility: "low",
          depth: "stub",
          status: "to-review",
          reviewDue: "2028-01-01",
          repoPath: "clinical/condition/endo/New note.md",
        },
      ],
    })) as { inserted: number; updated: number };
    expect(up).toEqual({ inserted: 1, updated: 1 });

    await runAction(db, "clearBatchOutcomes", {
      batchDue: state.notes[0]!.batchDue,
    });
    const daily = (await runAction(db, "refreshDaily", {})) as {
      notesTotal: number;
      flagsPending: number;
      pendingKinds: Record<string, number>;
    };
    expect(daily.notesTotal).toBe(3);
    expect(daily.flagsPending).toBe(0);
    expect(daily.pendingKinds.flag_dismissed).toBe(1);
  });

  test("invalid args are rejected with a readable message", async () => {
    const db = makeDb();
    await expect(
      runAction(db, "recordOutcome", { noteId: -1, outcome: "done" }),
    ).rejects.toThrow("Invalid request");
    await expect(
      runAction(db, "logSearchMiss", { query: "" }),
    ).rejects.toThrow("Invalid request");
  });
});

describe("worker fetch routing", () => {
  const env = () => ({
    DB: makeDb(),
    ASSETS: {
      fetch: async () => new Response("shell", { status: 200 }),
    } as unknown as Fetcher,
  });

  test("health, action POST, unknown route, asset fallthrough", async () => {
    const e = env();
    const health = await worker.fetch(
      new Request("https://x.example/api/health"),
      e,
    );
    expect(((await health.json()) as { ok: boolean }).ok).toBe(true);

    const res = await worker.fetch(
      new Request("https://x.example/api/actions/getState", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ args: {} }),
      }),
      e,
    );
    const body = (await res.json()) as { result: { notes: unknown[] } };
    expect(body.result.notes.length).toBe(0);

    const unknown = await worker.fetch(
      new Request("https://x.example/api/actions/nope", {
        method: "POST",
        body: "{}",
      }),
      e,
    );
    expect(unknown.status).toBe(404);

    const shell = await worker.fetch(new Request("https://x.example/"), e);
    expect(await shell.text()).toBe("shell");
  });

  test("Access gate rejects unauthenticated API calls when configured", async () => {
    const e = {
      ...env(),
      ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      ACCESS_AUD: "aud-tag",
    };
    const res = await worker.fetch(
      new Request("https://x.example/api/actions/getState", {
        method: "POST",
        body: JSON.stringify({ args: {} }),
      }),
      e,
    );
    expect(res.status).toBe(401);
    // Health stays public so uptime checks work.
    const health = await worker.fetch(
      new Request("https://x.example/api/health"),
      e,
    );
    expect(health.status).toBe(200);
  });
});

describe("asset fallback", () => {
  test("missing hashed chunk 404s instead of SPA HTML", async () => {
    const env = {
      DB: makeDb(),
      ASSETS: {
        fetch: async () =>
          new Response("<html>shell</html>", {
            headers: { "content-type": "text/html" },
          }),
      },
    } as never;
    const res = await worker.fetch(
      new Request("https://x/assets/mdx-editor-OLD.js"),
      env,
      {} as never,
    );
    expect(res.status).toBe(404);
    const nav = await worker.fetch(new Request("https://x/notes/acne"), env, {} as never);
    expect(nav.status).toBe(200);
  });
});
