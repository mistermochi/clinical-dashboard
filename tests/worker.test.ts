/**
 * Express server & action tests against D1Shim (better-sqlite3), using the
 * real migration SQL dynamically loaded from migrations/.
 */
import { describe, expect, test } from "vitest";
import http from "node:http";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyMigrations, D1Shim, type DbLike } from "../src/db-shim";
import { runAction } from "../src/actions";
import {
  attachStaticFallback,
  createApiApp,
  createMemoryBlobStore,
} from "../server";

async function makeDb(): Promise<D1Shim> {
  const db = new D1Shim();
  await applyMigrations(db);
  return db;
}

async function withServer(
  opts: Parameters<typeof createApiApp>[0] & { staticDir?: string },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = createApiApp(opts);
  if (opts.staticDir) attachStaticFallback(app, opts.staticDir);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

/** Test fixture: two review-state rows inserted directly (the app
 * itself seeds nothing; notes come from live GitHub). */
async function fixtureNotes(db: DbLike) {
  const insert =
    "INSERT INTO notes (slug, title, specialty, volatility, depth, status," +
    " review_due, batch_due, aliases, repo_path, updated_at)" +
    " VALUES (?, ?, 'endo', ?, 'core', 'active', ?, ?, ?, ?, ?)";
  await db.prepare(insert).bind(
    "t1dm", "T1DM", "high", "2027-01-04", "2027-01-04",
    JSON.stringify(["T1D"]), "clinical/condition/endo/T1DM.md", Date.now(),
  ).run();
  await db.prepare(insert).bind(
    "graves-disease", "Graves' disease", "medium", "2027-01-11",
    "2027-01-11", "[]", "clinical/condition/endo/Graves' disease.md",
    Date.now(),
  ).run();
  const state = (await runAction(db, "getState", {})) as {
    notes: { id: number; slug: string }[];
  };
  const graves = state.notes.find((n) => n.slug === "graves-disease")!;
  await db.prepare(
    "INSERT INTO flags (note_id, reason, source, flagged_on, status) VALUES (?, ?, ?, ?, 'pending_verification')",
  ).bind(graves.id, "Check RAI guidance", "test", "2026-12-17").run();
  return runAction(db, "getState", {});
}

describe("server actions on SQLite", () => {
  test("applyMigrations is idempotent and loads all SQL files", async () => {
    const db = new D1Shim();
    const first = await applyMigrations(db);
    expect(first.length).toBeGreaterThanOrEqual(4);
    const second = await applyMigrations(db);
    expect(second).toEqual([]);
  });

  test("getState starts empty: no hardcoded seed notes", async () => {
    const db = await makeDb();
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
    const db = await makeDb();
    const state = (await fixtureNotes(db)) as {
      notes: { id: number; volatility: string }[];
    };
    const note = state.notes[0]!;
    const res = (await runAction(db, "recordOutcome", {
      noteId: note.id,
      outcome: "done",
      evidenceLastCheckedOverride: "2026-12-17",
    })) as { reviewDue: string };
    const months =
      note.volatility === "high" ? "2027-06-17" : "2027-12-17";
    expect(res.reviewDue).toBe(months);
    const queue = (await runAction(db, "getState", {})) as {
      pendingCount: number;
      pending: { kind: string; id: number }[];
    };
    expect(queue.pendingCount).toBe(1);
    expect(queue.pending[0]?.kind).toBe("done");
    const marked = (await runAction(db, "markSynced", {
      ids: [queue.pending[0]!.id],
    })) as { marked: number };
    expect(marked.marked).toBe(1);
    const after = (await runAction(db, "getState", {})) as {
      pendingCount: number;
      lastSyncedAt: string | null;
    };
    expect(after.pendingCount).toBe(0);
    expect(after.lastSyncedAt).not.toBeNull();
  });

  test("discardPending drops queued rows without syncing (P1-15)", async () => {
    const db = await makeDb();
    await fixtureNotes(db);
    await runAction(db, "logSearchMiss", { query: "orthostatic vitals" });
    const before = (await runAction(db, "getState", {})) as {
      pending: { id: number }[];
    };
    expect(before.pending.length).toBe(1);
    const res = (await runAction(db, "discardPending", {
      ids: [before.pending[0]!.id],
    })) as { discarded: number };
    expect(res.discarded).toBe(1);
    const after = (await runAction(db, "getState", {})) as {
      pendingCount: number;
      lastSyncedAt: string | null;
    };
    expect(after.pendingCount).toBe(0);
    expect(after.lastSyncedAt).toBeNull();
  });

  test("uncertain requires text; captures and search misses queue once", async () => {
    const db = await makeDb();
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

    const queue = (await runAction(db, "getState", {})) as {
      pending: { kind: string; detail: { capture?: { question: string } } }[];
    };
    expect(queue.pending.map((p) => p.kind)).toEqual([
      "uncertain",
      "search_miss",
    ]);
    expect(queue.pending[0]?.detail.capture?.question).toContain("ketone");
  });

  test("queueUpdatePr / queueFilesPr / remapPendingPath round-trip", async () => {
    const db = await makeDb();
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
    const queue = (await runAction(db, "getState", {})) as {
      pending: { kind: string; detail: { repoPath?: string } }[];
    };
    expect(queue.pending[0]?.detail.repoPath).toContain("Type 1 diabetes");
  });

  test("decideFlag and clearBatchOutcomes", async () => {
    const db = await makeDb();
    const state = (await fixtureNotes(db)) as {
      notes: { id: number; batchDue: string; flag: { id: number } | null }[];
    };
    const flagged = state.notes.find((n) => n.flag)!;
    await runAction(db, "decideFlag", {
      flagId: flagged.flag!.id,
      decision: "dismissed",
    });
    await runAction(db, "clearBatchOutcomes", {
      batchDue: state.notes[0]!.batchDue,
    });
    const after = (await runAction(db, "getState", {})) as {
      notes: { flag: unknown }[];
      pending: { kind: string }[];
    };
    expect(after.notes.filter((n) => n.flag).length).toBe(0);
    expect(after.pending.map((x) => x.kind)).toContain("flag_dismissed");
  });

  test("invalid args are rejected with a readable message", async () => {
    const db = await makeDb();
    await expect(
      runAction(db, "recordOutcome", { noteId: -1, outcome: "done" }),
    ).rejects.toThrow("Invalid request");
    await expect(
      runAction(db, "logSearchMiss", { query: "" }),
    ).rejects.toThrow("Invalid request");
  });
});

describe("express routing", () => {
  test("health, action POST, unknown route, asset fallthrough", async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "clinical-static-"));
    writeFileSync(path.join(tmp, "index.html"), "<html>shell</html>");
    try {
      await withServer(
        {
          db: await makeDb(),
          blobStore: createMemoryBlobStore(),
          staticDir: tmp,
        },
        async (base) => {
          const health = await fetch(`${base}/api/health`);
          expect(((await health.json()) as { ok: boolean }).ok).toBe(true);

          const res = await fetch(`${base}/api/actions/getState`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ args: {} }),
          });
          const body = (await res.json()) as { result: { notes: unknown[] } };
          expect(body.result.notes.length).toBe(0);

          const unknown = await fetch(`${base}/api/actions/nope`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          expect(unknown.status).toBe(404);

          const missingChunk = await fetch(`${base}/assets/mdx-editor-OLD.js`);
          expect(missingChunk.status).toBe(404);

          const nav = await fetch(`${base}/notes/acne`);
          expect(nav.status).toBe(200);
          expect(await nav.text()).toContain("shell");
        },
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("Access gate rejects unauthenticated API calls when configured", async () => {
    await withServer(
      {
        db: await makeDb(),
        blobStore: createMemoryBlobStore(),
        accessEnv: {
          ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
          ACCESS_AUD: "aud-tag",
        },
      },
      async (base) => {
        const res = await fetch(`${base}/api/actions/getState`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ args: {} }),
        });
        expect(res.status).toBe(401);
        const health = await fetch(`${base}/api/health`);
        expect(health.status).toBe(200);
      },
    );
  });
});
