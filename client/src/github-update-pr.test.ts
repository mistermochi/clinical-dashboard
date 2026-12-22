/* Safe atomic commit + PR branch reuse (editor Phase 3) and
 * three-way merge on file-changed (Phase 4), against a mocked GitHub
 * API: atomic call sequence, branch/PR reuse, base moved, merge
 * context + resolved retry, ref rejection retry/stop, offline queue
 * payload + sync merge, closed-PR record/restore fetch.
 * Run: bun test github-update-pr.test.ts */
import type { GithubConnection } from "./github/base";
import { type UpdatePullRequestInput, UpdateConflictError, UpdateMergeNeededError, buildProposedNote, createUpdatePullRequest } from "./github/update-pr";
import { fetchNoteSnapshot, fetchPullRequest, fetchRepoFile } from "./github/panel-prs";
import { parseFrontmatter } from "./github/frontmatter";

import {
  frontmatterOverridesFor,
  mergeStages,
  planThreeWayMerge,
  resolveMerge,
} from "./features/editor/merge";
import {
  clearPanelPr,
  dismissPanelPr,
  loadPanelPr,
  savePanelPr,
  type PrRecordStorage,
} from "./features/editor/pr-record";
import { queuedUpdate } from "./features/review/queued-update";
import { afterEach, describe, expect, test } from "vitest";

const CONN: GithubConnection = {
  token: "github_pat_test",
  baseBranch: "main",
  repoFullName: "mistermochi/Obsidian",
};
const NOTE_PATH = "clinical/condition/endo/Hypothyroidism.md";
const LOG_PATH = "system/logs/practice-changes.md";
const BRANCH = "panel/edit-hypothyroidism-2026-12-16";

const NOTE_RAW = [
  "---",
  "id: hypothyroidism",
  "specialty: endo",
  "depth: core",
  "volatility: medium",
  "status: active",
  "evidence_sources: []",
  "evidence_last_checked: 2026-01-01",
  "review_due: 2027-01-04",
  "---",
  "",
  "## Plan",
  "",
  "- Start levothyroxine 25 mcg",
  "",
].join("\n");
const BASE_BODY = "## Plan\n\n- Start levothyroxine 25 mcg";
const EDITED_BODY = "## Plan\n\n- Start levothyroxine 50 mcg";
const LOG_RAW =
  "# Practice changes\n\n## 2026-12-01\n\n- [[Other]]: earlier thing\n";
const PRACTICE = "Start 50 mcg when TSH > 10";

function input(
  overrides: Partial<UpdatePullRequestInput> = {},
): UpdatePullRequestInput {
  return {
    note: { title: "Hypothyroidism", slug: "hypothyroidism", repoPath: NOTE_PATH },
    outcome: "updated",
    editedBody: EDITED_BODY,
    baseBody: BASE_BODY,
    baseSnapshot: {
      baseCommitSha: "main111",
      blobSha: "note-blob-main",
      mainBlobSha: "note-blob-main",
      branch: null,
    },
    references: [],
    evidenceSourceAdditions: [],
    practiceChange: PRACTICE,
    checkedDate: "2026-12-16",
    reviewDue: "2027-12-16",
    volatility: "medium",
    depth: "core",
    specialty: "endo",
    setActive: false,
    ...overrides,
  };
}

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const unb64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

class FakeGithub {
  calls: Call[] = [];
  mainSha = "main111";
  files = new Map<string, { raw: string; sha: string }>();
  branchHeads = new Map<string, string>();
  commitTrees = new Map<string, string>([["main111", "main-tree"]]);
  openPrs: Record<string, unknown>[] = [];
  branchPrs: Record<string, unknown>[] = [];
  mergeable: boolean | null = true;
  refPatchFailures = 0;
  private counter = 0;

  constructor() {
    this.files.set(`main:${NOTE_PATH}`, { raw: NOTE_RAW, sha: "note-blob-main" });
    this.files.set(`main:${LOG_PATH}`, { raw: LOG_RAW, sha: "log-blob-main" });
  }

  install() {
    const fake = this;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const parsed = new URL(url);
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : null;
      const path = parsed.pathname.replace("/repos/mistermochi/Obsidian", "");
      fake.calls.push({ method, path: `${path}${parsed.search}`, body });
      const n = ++fake.counter;

      if (method === "GET" && path.startsWith("/git/ref/heads/")) {
        const branch = decodeURIComponent(path.slice("/git/ref/heads/".length));
        if (branch === "main")
          return json({ object: { sha: fake.mainSha } });
        const head = fake.branchHeads.get(branch);
        return head
          ? json({ object: { sha: head } })
          : json({ message: "Not Found" }, 404);
      }
      if (method === "PATCH" && path.startsWith("/git/refs/heads/")) {
        if (fake.refPatchFailures > 0) {
          fake.refPatchFailures--;
          return json({ message: "Update is not a fast forward" }, 422);
        }
        const branch = decodeURIComponent(path.slice("/git/refs/heads/".length));
        fake.branchHeads.set(branch, String(body?.sha));
        return json({ object: { sha: body?.sha } });
      }
      if (method === "POST" && path === "/git/refs") {
        const branch = String(body?.ref).replace("refs/heads/", "");
        if (fake.branchHeads.has(branch))
          return json({ message: "Reference already exists" }, 422);
        fake.branchHeads.set(branch, String(body?.sha));
        return json({ ref: body?.ref, object: { sha: body?.sha } }, 201);
      }
      if (method === "GET" && path.startsWith("/contents/")) {
        const filePath = decodeURIComponent(path.slice("/contents/".length));
        const ref = parsed.searchParams.get("ref") ?? "main";
        const file = fake.files.get(`${ref}:${filePath}`);
        return file
          ? json({ content: b64(file.raw), sha: file.sha })
          : json({ message: "Not Found" }, 404);
      }
      if (method === "GET" && path === "/pulls") {
        return json(
          parsed.searchParams.get("state") === "all"
            ? fake.branchPrs
            : fake.openPrs,
        );
      }
      if (method === "POST" && path === "/pulls")
        return json(
          { number: 42, html_url: "https://github.com/x/pull/42" },
          201,
        );
      const prMatch = path.match(/^\/pulls\/(\d+)$/);
      if (prMatch && method === "PATCH") return json({ number: 7 });
      if (prMatch && method === "GET")
        return json({
          number: Number(prMatch[1]),
          html_url: `https://github.com/x/pull/${prMatch[1]}`,
          state: fake.prState,
          merged: fake.prMerged,
          mergeable: fake.mergeable,
          mergeable_state: fake.mergeable ? "clean" : "dirty",
          body: "",
          head: { ref: BRANCH },
        });
      if (method === "POST" && path === "/git/blobs")
        return json({ sha: `blob-${n}` }, 201);
      if (method === "GET" && path.startsWith("/git/commits/")) {
        const sha = path.slice("/git/commits/".length);
        return json({ sha, tree: { sha: fake.commitTrees.get(sha) ?? `${sha}-tree` } });
      }
      if (method === "POST" && path === "/git/trees")
        return json({ sha: `tree-${n}` }, 201);
      if (method === "POST" && path === "/git/commits") {
        const sha = `commit-${n}`;
        fake.commitTrees.set(sha, String(body?.tree));
        return json({ sha }, 201);
      }
      return json({ message: `unmocked ${method} ${path}` }, 500);
    }) as typeof fetch;
  }
  prState = "open";
  prMerged = false;

  find(method: string, pathPart: string): Call[] {
    return this.calls.filter(
      (c) => c.method === method && c.path.includes(pathPart),
    );
  }
  indexOf(method: string, pathPart: string): number {
    return this.calls.findIndex(
      (c) => c.method === method && c.path.includes(pathPart),
    );
  }
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function reuseSetup(fake: FakeGithub) {
  const branch = "panel/edit-hypothyroidism-2026-12-15";
  fake.openPrs = [
    {
      number: 7,
      html_url: "https://github.com/x/pull/7",
      body: `Updated.\n\n- Note: \`${NOTE_PATH}\``,
      updated_at: "2026-12-15T10:00:00Z",
      head: { ref: branch, repo: { full_name: "mistermochi/Obsidian" } },
    },
  ];
  fake.branchHeads.set(branch, "branch-head");
  fake.commitTrees.set("branch-head", "branch-tree");
  const branchRaw = NOTE_RAW.replace(
    "- Start levothyroxine 25 mcg",
    "- Start levothyroxine 25 mcg\n- Recheck TSH in 6 weeks",
  );
  fake.files.set(`${branch}:${NOTE_PATH}`, {
    raw: branchRaw,
    sha: "note-blob-branch",
  });
  fake.files.set(`${branch}:${LOG_PATH}`, {
    raw: LOG_RAW.replace(
      "- [[Other]]: earlier thing",
      "- [[Other]]: earlier thing\n- [[Hypothyroidism]]: first practice line",
    ),
    sha: "log-blob-branch",
  });
  return { branch, branchRaw };
}

describe("atomic commit (new PR)", () => {
  test("blobs → tree on parent tree → commit → ref → PR, one commit with note + log + image", async () => {
    const fake = new FakeGithub();
    fake.install();
    const result = await createUpdatePullRequest(
      CONN,
      input({
        pendingImages: [
          { path: "assets/hypothyroidism-1.jpg", contentBase64: b64("jpeg") },
        ],
      }),
    );
    expect(result.branch).toBe(BRANCH);
    expect(result.reusedPr).toBe(false);
    expect(result.mergeable).toBe(true);
    expect(result.number).toBe(42);

    // Sequence: every blob before the tree, tree before commit,
    // commit before the ref, ref before the PR.
    const blobIdx = fake.calls
      .map((c, i) => (c.method === "POST" && c.path === "/git/blobs" ? i : -1))
      .filter((i) => i >= 0);
    expect(blobIdx.length).toBe(3);
    expect(Math.max(...blobIdx)).toBeLessThan(fake.indexOf("POST", "/git/trees"));
    expect(fake.indexOf("POST", "/git/trees")).toBeLessThan(
      fake.indexOf("POST", "/git/commits"),
    );
    expect(fake.indexOf("POST", "/git/commits")).toBeLessThan(
      fake.indexOf("POST", "/git/refs"),
    );
    expect(fake.indexOf("POST", "/git/refs")).toBeLessThan(
      fake.indexOf("POST", "/pulls"),
    );
    // No Contents-API writes anywhere.
    expect(fake.find("PUT", "/contents/")).toEqual([]);

    const tree = fake.find("POST", "/git/trees")[0]?.body;
    expect(tree?.base_tree).toBe("main-tree"); // parent's tree, not commit
    const entries = tree?.tree as { path: string; mode: string }[];
    expect(entries.map((e) => e.path)).toEqual([
      NOTE_PATH,
      LOG_PATH,
      "assets/hypothyroidism-1.jpg",
    ]);
    const commit = fake.find("POST", "/git/commits")[0]?.body;
    expect(commit?.parents).toEqual(["main111"]);
    const ref = fake.find("POST", "/git/refs")[0]?.body;
    expect(ref?.ref).toBe(`refs/heads/${BRANCH}`);
    expect(ref?.sha).toBe(result.commitSha);

    // Blob contents: edited note + appended practice line.
    const blobs = fake
      .find("POST", "/git/blobs")
      .map((c) => unb64(String(c.body?.content)));
    expect(blobs[0]).toContain("Start levothyroxine 50 mcg");
    expect(blobs[0]).toContain("review_due: 2027-12-16");
    expect(blobs[1]).toContain(`- [[Hypothyroidism]]: ${PRACTICE}`);
    expect(blobs[2]).toBe("jpeg");

    // PR body: counts, frontmatter, practice line, base info.
    const prBody = String(fake.find("POST", "/pulls")[0]?.body?.body);
    expect(prBody).toContain("Changes: +");
    expect(prBody).toContain("`review_due`: 2027-01-04 → 2027-12-16");
    expect(prBody).toContain(`Practice change: ${PRACTICE}`);
    expect(prBody).toContain("Based on: main (main111)");
  });

  test("practice-log fetch failure never blocks; line recorded in PR body", async () => {
    const fake = new FakeGithub();
    fake.files.delete(`main:${LOG_PATH}`);
    fake.install();
    const result = await createUpdatePullRequest(CONN, input());
    expect(result.logUpdated).toBe(false);
    expect(result.logError).toContain("404");
    const tree = fake.find("POST", "/git/trees")[0]?.body;
    expect((tree?.tree as { path: string }[]).map((e) => e.path)).toEqual([
      NOTE_PATH,
    ]);
    expect(String(fake.find("POST", "/pulls")[0]?.body?.body)).toContain(
      "Not appended",
    );
  });

  test("same-day branch whose PR closed is never resurrected", async () => {
    const fake = new FakeGithub();
    fake.branchHeads.set(BRANCH, "old-head");
    fake.branchPrs = [{ number: 3, html_url: "u", head: { ref: BRANCH } }];
    fake.install();
    const result = await createUpdatePullRequest(CONN, input());
    expect(result.branch).toMatch(
      /^panel\/edit-hypothyroidism-2026-12-16-\d{6}$/,
    );
    expect(fake.find("PATCH", "/git/refs/heads/")).toEqual([]);
  });
});

describe("branch + PR reuse", () => {
  test("follow-up commits onto the open PR branch and updates the same PR", async () => {
    const fake = new FakeGithub();
    const { branch } = reuseSetup(fake);
    fake.install();
    const result = await createUpdatePullRequest(
      CONN,
      input({
        editedBody:
          "## Plan\n\n- Start levothyroxine 50 mcg\n- Recheck TSH in 6 weeks",
        baseBody:
          "## Plan\n\n- Start levothyroxine 25 mcg\n- Recheck TSH in 6 weeks",
        baseSnapshot: {
          baseCommitSha: "main111",
          blobSha: "note-blob-branch",
          mainBlobSha: "note-blob-main",
          branch,
        },
      }),
    );
    expect(result.reusedPr).toBe(true);
    expect(result.number).toBe(7);
    expect(result.branch).toBe(branch);
    expect(fake.find("POST", "/pulls")).toEqual([]);
    const refPatch = fake.find("PATCH", "/git/refs/heads/")[0];
    expect(refPatch?.body?.force).toBe(false);
    expect(refPatch?.body?.sha).toBe(result.commitSha);
    const commit = fake.find("POST", "/git/commits")[0]?.body;
    expect(commit?.parents).toEqual(["branch-head"]);
    expect(fake.find("POST", "/git/trees")[0]?.body?.base_tree).toBe(
      "branch-tree",
    );
    // Log built on the branch copy: the earlier line survives.
    const blobs = fake
      .find("POST", "/git/blobs")
      .map((c) => unb64(String(c.body?.content)));
    expect(blobs[1]).toContain("first practice line");
    expect(blobs[1]).toContain(`- [[Hypothyroidism]]: ${PRACTICE}`);
    // Follow-up recorded in the existing PR body.
    const patch = fake.find("PATCH", "/pulls/7")[0];
    expect(String(patch?.body?.body)).toContain("Follow-up update on 2026-12-16");
    expect(String(patch?.body?.body)).toContain(NOTE_PATH);
  });

  test("everything already in the open PR: no new commit", async () => {
    const fake = new FakeGithub();
    const { branch } = reuseSetup(fake);
    const builtRaw = [
      "---",
      "id: hypothyroidism",
      "specialty: endo",
      "depth: core",
      "volatility: medium",
      "status: active",
      "evidence_sources: []",
      "evidence_last_checked: 2026-12-16",
      "review_due: 2027-12-16",
      "---",
      "## Plan",
      "",
      "- Start levothyroxine 50 mcg",
      "",
    ].join("\n");
    fake.files.set(`${branch}:${NOTE_PATH}`, {
      raw: builtRaw,
      sha: "note-blob-branch",
    });
    fake.files.set(`${branch}:${LOG_PATH}`, {
      raw: `${LOG_RAW}- [[Hypothyroidism]]: ${PRACTICE}\n`,
      sha: "log-blob-branch",
    });
    fake.install();
    const result = await createUpdatePullRequest(
      CONN,
      input({
        baseBody: EDITED_BODY,
        baseSnapshot: {
          baseCommitSha: "main111",
          blobSha: "note-blob-branch",
          mainBlobSha: "note-blob-main",
          branch,
        },
      }),
    );
    expect(result.alreadyInPr).toBe(true);
    expect(result.reusedPr).toBe(true);
    expect(fake.find("POST", "/git/blobs")).toEqual([]);
    expect(fake.find("POST", "/git/commits")).toEqual([]);
    expect(fake.find("PATCH", "/git/refs/heads/")).toEqual([]);
  });

  test("editor snapshot comes from the open PR version", async () => {
    const fake = new FakeGithub();
    const { branch, branchRaw } = reuseSetup(fake);
    fake.install();
    const snapshot = await fetchNoteSnapshot(CONN, NOTE_PATH, "hypothyroidism");
    expect(snapshot.raw).toBe(branchRaw);
    expect(snapshot.branch).toBe(branch);
    expect(snapshot.prNumber).toBe(7);
    expect(snapshot.blobSha).toBe("note-blob-branch");
    expect(snapshot.mainBlobSha).toBe("note-blob-main");
  });
});

describe("pre-commit check", () => {
  test("main moved, file untouched: branch from new head, noted in PR body", async () => {
    const fake = new FakeGithub();
    fake.mainSha = "main222";
    fake.commitTrees.set("main222", "main-tree-2");
    fake.install();
    const result = await createUpdatePullRequest(CONN, input());
    expect(result.baseMoved).toBe(true);
    expect(fake.find("POST", "/git/commits")[0]?.body?.parents).toEqual([
      "main222",
    ]);
    expect(String(fake.find("POST", "/pulls")[0]?.body?.body)).toContain(
      "this note itself had not changed",
    );
  });

  test("file changed on main: named stop, nothing submitted", async () => {
    const fake = new FakeGithub();
    fake.install();
    await expect(
      createUpdatePullRequest(
        CONN,
        input({
          baseSnapshot: {
            baseCommitSha: "main111",
            blobSha: "stale-blob",
            mainBlobSha: "stale-blob",
            branch: null,
          },
        }),
      ),
    ).rejects.toBeInstanceOf(UpdateConflictError);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("unseen open-PR changes stop a body edit based on main", async () => {
    const fake = new FakeGithub();
    reuseSetup(fake);
    fake.install();
    await expect(createUpdatePullRequest(CONN, input())).rejects.toThrow(
      /already an open update PR/,
    );
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("ref rejection re-runs the check once, then succeeds", async () => {
    const fake = new FakeGithub();
    const { branch } = reuseSetup(fake);
    fake.refPatchFailures = 1;
    fake.install();
    const result = await createUpdatePullRequest(
      CONN,
      input({
        editedBody:
          "## Plan\n\n- Start levothyroxine 50 mcg\n- Recheck TSH in 6 weeks",
        baseBody:
          "## Plan\n\n- Start levothyroxine 25 mcg\n- Recheck TSH in 6 weeks",
        baseSnapshot: {
          baseCommitSha: "main111",
          blobSha: "note-blob-branch",
          mainBlobSha: "note-blob-main",
          branch,
        },
      }),
    );
    expect(result.reusedPr).toBe(true);
    expect(fake.find("PATCH", "/git/refs/heads/").length).toBe(2);
    // The whole pre-commit check ran again for the second attempt.
    expect(fake.find("GET", "/git/ref/heads/main").length).toBe(2);
  });

  test("persistent ref rejection stops named after one retry", async () => {
    const fake = new FakeGithub();
    const { branch } = reuseSetup(fake);
    fake.refPatchFailures = 10;
    fake.install();
    await expect(
      createUpdatePullRequest(
        CONN,
        input({
          editedBody:
            "## Plan\n\n- Start levothyroxine 50 mcg\n- Recheck TSH in 6 weeks",
          baseBody:
            "## Plan\n\n- Start levothyroxine 25 mcg\n- Recheck TSH in 6 weeks",
          baseSnapshot: {
            baseCommitSha: "main111",
            blobSha: "note-blob-branch",
            mainBlobSha: "note-blob-main",
            branch,
          },
        }),
      ),
    ).rejects.toThrow(/draft is kept/);
    expect(fake.find("PATCH", "/git/refs/heads/").length).toBe(2);
    expect(fake.find("POST", "/pulls")).toEqual([]);
  });

  test("mergeable=false is surfaced, PR still confirmed", async () => {
    const fake = new FakeGithub();
    fake.mergeable = false;
    fake.install();
    const result = await createUpdatePullRequest(CONN, input());
    expect(result.mergeable).toBe(false);
    expect(result.mergeableState).toBe("dirty");
    expect(result.url).toContain("/pull/42");
  });
});

describe("offline queue", () => {
  test("queued row carries the snapshot base; legacy rows parse without", () => {
    const row = {
      id: 5,
      kind: "update_pr",
      noteSlug: "hypothyroidism",
      noteTitle: "Hypothyroidism",
      detail: {
        repoPath: NOTE_PATH,
        update: {
          outcome: "updated",
          editedBody: EDITED_BODY,
          baseBody: BASE_BODY,
          snapshot: {
            baseCommitSha: "main111",
            blobSha: "note-blob-main",
            mainBlobSha: "note-blob-main",
            branch: null,
          },
          references: [],
          evidenceSourceAdditions: [],
          practiceChange: PRACTICE,
          reviewDue: "2027-12-16",
          reviewDueEdited: false,
          volatility: "medium",
          depth: "core",
          specialty: "endo",
          setActive: false,
        },
      },
    };
    const parsed = queuedUpdate(row);
    expect(parsed?.baseSnapshot?.mainBlobSha).toBe("note-blob-main");
    const legacy = structuredClone(row);
    delete (legacy.detail.update as Record<string, unknown>).snapshot;
    expect(queuedUpdate(legacy)?.baseSnapshot).toBeNull();
  });

  test("sync runs the same file-changed stop as a connected save", async () => {
    const fake = new FakeGithub();
    fake.files.set(`main:${NOTE_PATH}`, {
      raw: NOTE_RAW.replace("25 mcg", "75 mcg"),
      sha: "note-blob-changed",
    });
    fake.install();
    const queued = queuedUpdate({
      id: 5,
      kind: "update_pr",
      noteSlug: "hypothyroidism",
      noteTitle: "Hypothyroidism",
      detail: {
        repoPath: NOTE_PATH,
        update: {
          outcome: "updated",
          editedBody: EDITED_BODY,
          baseBody: BASE_BODY,
          snapshot: {
            baseCommitSha: "main000",
            blobSha: "note-blob-main",
            mainBlobSha: "note-blob-main",
            branch: null,
          },
          references: [],
          evidenceSourceAdditions: [],
          practiceChange: "",
          reviewDue: "2027-12-16",
          reviewDueEdited: false,
          volatility: "medium",
          depth: "core",
          specialty: "endo",
          setActive: false,
        },
      },
    });
    if (!queued) throw new Error("queue row did not parse");
    await expect(
      createUpdatePullRequest(
        CONN,
        input({
          editedBody: queued.editedBody,
          baseBody: queued.baseBody,
          baseSnapshot: queued.baseSnapshot,
          practiceChange: queued.practiceChange,
        }),
      ),
    ).rejects.toBeInstanceOf(UpdateConflictError);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("closed-without-merging PR", () => {
  test("record round-trips, dismisses and clears", () => {
    const store = new Map<string, string>();
    const storage: PrRecordStorage = {
      get: (k) => store.get(k) ?? null,
      set: (k, v) => void store.set(k, v),
      remove: (k) => void store.delete(k),
    };
    savePanelPr(
      { path: NOTE_PATH, branch: BRANCH, number: 9, url: "u9", recordedAt: 1 },
      storage,
    );
    expect(loadPanelPr(NOTE_PATH, storage)?.number).toBe(9);
    dismissPanelPr(NOTE_PATH, storage);
    expect(loadPanelPr(NOTE_PATH, storage)?.dismissed).toBe(true);
    clearPanelPr(NOTE_PATH, storage);
    expect(loadPanelPr(NOTE_PATH, storage)).toBeNull();
  });

  test("state fetch names closed-unmerged; branch version fetchable for restore", async () => {
    const fake = new FakeGithub();
    fake.prState = "closed";
    fake.prMerged = false;
    fake.files.set(`${BRANCH}:${NOTE_PATH}`, {
      raw: NOTE_RAW.replace("25 mcg", "50 mcg"),
      sha: "note-blob-branch",
    });
    fake.install();
    const pr = await fetchPullRequest(CONN, 9);
    expect(pr.state).toBe("closed");
    expect(pr.merged).toBe(false);
    const restored = await fetchRepoFile(CONN, NOTE_PATH, BRANCH);
    expect(restored.raw).toContain("50 mcg");
  });
});

describe("three-way merge on file-changed (Phase 4)", () => {
  async function mergeNeeded(
    fake: FakeGithub,
    overrides: Partial<UpdatePullRequestInput> = {},
  ): Promise<UpdateMergeNeededError> {
    fake.install();
    try {
      await createUpdatePullRequest(CONN, input(overrides));
    } catch (e) {
      if (e instanceof UpdateMergeNeededError) return e;
      throw e;
    }
    throw new Error("expected a merge to be needed");
  }

  /** Save a resolved merge the way the UI does after review. */
  async function saveResolved(
    error: UpdateMergeNeededError,
    resolved: string,
    diffAgainst: string,
    overrides: Partial<UpdatePullRequestInput> = {},
  ) {
    return createUpdatePullRequest(
      CONN,
      input({
        editedBody: parseFrontmatter(resolved).body.trim(),
        baseBody: parseFrontmatter(diffAgainst).body.trim(),
        baseRaw: diffAgainst,
        ancestorRaw: error.merge.mainRaw,
        frontmatterOverrides: frontmatterOverridesFor(resolved, diffAgainst),
        combinedWithNewer: true,
        baseSnapshot: error.merge.snapshot,
        ...overrides,
      }),
    );
  }

  test("disjoint main change: clean merge, reviewed, then one atomic commit with both", async () => {
    const fake = new FakeGithub();
    const baseRaw = `${NOTE_RAW}\n## Notes\n\n- Review in spring\n`;
    const theirsRaw = baseRaw.replace(
      "- Review in spring",
      "- Review in autumn\n- Check antibodies",
    );
    fake.files.set(`main:${NOTE_PATH}`, {
      raw: theirsRaw,
      sha: "note-blob-changed",
    });
    const error = await mergeNeeded(fake, {
      baseRaw,
      baseBody: `${BASE_BODY}\n\n## Notes\n\n- Review in spring`,
      editedBody: `${EDITED_BODY}\n\n## Notes\n\n- Review in spring`,
    });
    expect(error.merge.mainChanged).toBe(true);
    expect(error.merge.branchChanged).toBe(false);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);

    const stage = mergeStages(error.merge, null)[0];
    if (!stage) throw new Error("no merge stage");
    const plan = planThreeWayMerge(stage);
    expect(plan.clean).toBe(true);
    expect(plan.mergedText).toContain("Start levothyroxine 50 mcg");
    expect(plan.mergedText).toContain("Check antibodies");

    const result = await saveResolved(
      error,
      plan.mergedText as string,
      stage.diffAgainst,
    );
    expect(result.number).toBe(42);
    const blobs = fake
      .find("POST", "/git/blobs")
      .map((c) => unb64(String(c.body?.content)));
    expect(blobs[0]).toContain("Start levothyroxine 50 mcg");
    expect(blobs[0]).toContain("Check antibodies");
    expect(String(fake.find("POST", "/pulls")[0]?.body?.body)).toContain(
      "combined and reviewed",
    );
  });

  test("same-line conflict: choice required, then the chosen version saves", async () => {
    const fake = new FakeGithub();
    fake.files.set(`main:${NOTE_PATH}`, {
      raw: NOTE_RAW.replace("25 mcg", "75 mcg"),
      sha: "note-blob-changed",
    });
    const error = await mergeNeeded(fake, { baseRaw: NOTE_RAW });
    const stage = mergeStages(error.merge, null)[0];
    if (!stage) throw new Error("no merge stage");
    const plan = planThreeWayMerge(stage);
    expect(plan.clean).toBe(false);
    expect(plan.conflicts).toHaveLength(1);
    expect(resolveMerge(plan, {})).toBeNull();
    const resolved = resolveMerge(plan, {
      [plan.conflicts[0]?.id ?? ""]: "mine",
    }) as string;
    expect(resolved).toContain("50 mcg");
    const result = await saveResolved(error, resolved, stage.diffAgainst);
    expect(result.number).toBe(42);
    const blobs = fake
      .find("POST", "/git/blobs")
      .map((c) => unb64(String(c.body?.content)));
    expect(blobs[0]).toContain("Start levothyroxine 50 mcg");
    expect(blobs[0]).not.toContain("75 mcg");
  });

  test("frontmatter field conflict surfaces as a property choice", async () => {
    const fake = new FakeGithub();
    const baseRaw = NOTE_RAW.replace("status: active", "status: draft");
    fake.files.set(`main:${NOTE_PATH}`, {
      raw: baseRaw.replace("status: draft", "status: archived"),
      sha: "note-blob-changed",
    });
    const error = await mergeNeeded(fake, {
      baseRaw,
      editedBody: null,
      setActive: true,
    });
    const stage = mergeStages(error.merge, null)[0];
    if (!stage) throw new Error("no merge stage");
    const plan = planThreeWayMerge(stage);
    const fm = plan.conflicts.find((c) => c.kind === "frontmatter");
    expect(fm?.field).toBe("status");
    expect(fm?.mineDisplay).toBe("active");
    expect(fm?.theirsDisplay).toBe("archived");
    const resolved = resolveMerge(plan, { [fm?.id ?? ""]: "theirs" }) as string;
    expect(resolved).toContain("status: archived");
    await saveResolved(error, resolved, stage.diffAgainst, {
      editedBody: null,
      setActive: true,
    });
    const blobs = fake
      .find("POST", "/git/blobs")
      .map((c) => unb64(String(c.body?.content)));
    // The chosen property survives the rebuild exactly.
    expect(blobs[0]).toContain("status: archived");
  });

  test("PR branch changed since snapshot: merge against the branch version", async () => {
    const fake = new FakeGithub();
    const { branch, branchRaw } = reuseSetup(fake);
    fake.files.set(`${branch}:${NOTE_PATH}`, {
      raw: branchRaw.replace(
        "- Recheck TSH in 6 weeks",
        "- Recheck TSH in 6 weeks\n- Branch addition",
      ),
      sha: "note-blob-branch-2",
    });
    const error = await mergeNeeded(fake, {
      editedBody:
        "## Plan\n\n- Start levothyroxine 50 mcg\n- Recheck TSH in 6 weeks",
      baseBody:
        "## Plan\n\n- Start levothyroxine 25 mcg\n- Recheck TSH in 6 weeks",
      baseRaw: branchRaw,
      ancestorRaw: NOTE_RAW,
      baseSnapshot: {
        baseCommitSha: "main111",
        blobSha: "note-blob-branch",
        mainBlobSha: "note-blob-main",
        branch,
      },
    });
    expect(error.merge.branchChanged).toBe(true);
    expect(error.merge.mainChanged).toBe(false);
    const stage = mergeStages(error.merge, null)[0];
    if (!stage) throw new Error("no merge stage");
    const plan = planThreeWayMerge(stage);
    expect(plan.clean).toBe(true);
    expect(plan.mergedText).toContain("Branch addition");
    const result = await saveResolved(
      error,
      plan.mergedText as string,
      stage.diffAgainst,
    );
    expect(result.reusedPr).toBe(true);
    expect(result.number).toBe(7);
  });

  test("main moved while editing a PR version: ancestor merge keeps both", async () => {
    const fake = new FakeGithub();
    const { branch, branchRaw } = reuseSetup(fake);
    fake.files.set(`main:${NOTE_PATH}`, {
      raw: NOTE_RAW.replace("status: active", "status: archived"),
      sha: "note-blob-main-2",
    });
    const error = await mergeNeeded(fake, {
      editedBody:
        "## Plan\n\n- Start levothyroxine 50 mcg\n- Recheck TSH in 6 weeks",
      baseBody:
        "## Plan\n\n- Start levothyroxine 25 mcg\n- Recheck TSH in 6 weeks",
      baseRaw: branchRaw,
      ancestorRaw: NOTE_RAW,
      baseSnapshot: {
        baseCommitSha: "main111",
        blobSha: "note-blob-branch",
        mainBlobSha: "note-blob-main",
        branch,
      },
    });
    expect(error.merge.mainChanged).toBe(true);
    expect(error.merge.editingBranch).toBe(true);
    const stage = mergeStages(error.merge, null)[0];
    if (!stage) throw new Error("no merge stage");
    const plan = planThreeWayMerge(stage);
    expect(plan.clean).toBe(true);
    // PR line and my edit survive; main's property change is in.
    expect(plan.mergedText).toContain("Recheck TSH in 6 weeks");
    expect(plan.mergedText).toContain("Start levothyroxine 50 mcg");
    const result = await saveResolved(
      error,
      plan.mergedText as string,
      stage.diffAgainst,
    );
    expect(result.reusedPr).toBe(true);
    const blobs = fake
      .find("POST", "/git/blobs")
      .map((c) => unb64(String(c.body?.content)));
    expect(blobs[0]).toContain("Recheck TSH in 6 weeks");
  });

  test("queued row carries merge base; sync raises the same merge", async () => {
    const queued = queuedUpdate({
      id: 9,
      kind: "update_pr",
      noteSlug: "hypothyroidism",
      noteTitle: "Hypothyroidism",
      detail: {
        repoPath: NOTE_PATH,
        update: {
          outcome: "updated",
          editedBody: EDITED_BODY,
          baseBody: BASE_BODY,
          baseRaw: NOTE_RAW,
          ancestorRaw: NOTE_RAW,
          snapshot: {
            baseCommitSha: "main000",
            blobSha: "note-blob-main",
            mainBlobSha: "note-blob-main",
            branch: null,
          },
          references: [],
          evidenceSourceAdditions: [],
          practiceChange: "",
          reviewDue: "2027-12-16",
          reviewDueEdited: false,
          volatility: "medium",
          depth: "core",
          specialty: "endo",
          setActive: false,
        },
      },
    });
    expect(queued?.baseRaw).toBe(NOTE_RAW);
    if (!queued) throw new Error("queue row did not parse");
    const fake = new FakeGithub();
    fake.files.set(`main:${NOTE_PATH}`, {
      raw: NOTE_RAW.replace("25 mcg", "75 mcg"),
      sha: "note-blob-changed",
    });
    fake.install();
    await expect(
      createUpdatePullRequest(
        CONN,
        input({
          editedBody: queued.editedBody,
          baseBody: queued.baseBody,
          baseRaw: queued.baseRaw,
          ancestorRaw: queued.ancestorRaw,
          baseSnapshot: queued.baseSnapshot,
          practiceChange: "",
        }),
      ),
    ).rejects.toBeInstanceOf(UpdateMergeNeededError);
    expect(fake.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("review dates bump only on a Review outcome (audit P0-4)", () => {
  test("plain edit: frontmatter diff is empty, dates untouched", () => {
    const built = buildProposedNote(
      NOTE_RAW,
      input({ bumpReviewDates: false, practiceChange: "" }),
    );
    expect(built.frontmatterChanges).toEqual([]);
    expect(built.text).toContain("evidence_last_checked: 2026-01-01");
    expect(built.text).toContain("review_due: 2027-01-04");
    expect(built.text).toContain("- Start levothyroxine 50 mcg");
  });

  test("review outcome still bumps both dates", () => {
    const built = buildProposedNote(NOTE_RAW, input({ practiceChange: "" }));
    expect(built.text).toContain("evidence_last_checked: 2026-12-16");
    expect(built.text).toContain("review_due: 2027-12-16");
    expect(
      built.frontmatterChanges.map((c) => c.key),
    ).toEqual(["evidence_last_checked", "review_due"]);
  });

  test("explicit Properties override wins over the no-bump plain edit", () => {
    const built = buildProposedNote(
      NOTE_RAW,
      input({
        bumpReviewDates: false,
        practiceChange: "",
        frontmatterOverrides: { review_due: ["review_due: 2027-03-01"] },
      }),
    );
    expect(built.text).toContain("review_due: 2027-03-01");
    expect(built.text).toContain("evidence_last_checked: 2026-01-01");
  });

  test("queued flag parses; legacy rows default to bump", () => {
    const row = (update: Record<string, unknown>) => ({
      id: 9,
      kind: "update_pr",
      noteSlug: "hypothyroidism",
      noteTitle: "Hypothyroidism",
      detail: { repoPath: NOTE_PATH, update },
    });
    expect(queuedUpdate(row({ bumpReviewDates: false }))?.bumpReviewDates)
      .toBe(false);
    expect(queuedUpdate(row({}))?.bumpReviewDates).toBe(true);
  });
});
