/* Files Phase 2/3 mocked-GitHub: atomic tree entries (create/rename/
 * folder), branch/PR reuse for follow-up batches, vault-moved
 * conflict, already-applied idempotence, guarded link-rewrite
 * overwrites (baseSha must match, never force).
 * Run: bun test files-pr.test.ts */
import type { GithubConnection } from "../../github/base";
import { UpdateConflictError } from "../../github/update-pr";
import { createFilesPullRequest } from "../../github/files-pr";

import { afterEach, describe, expect, test } from "vitest";
import { computeLinkPlan, mergeLinkEntries } from "./links";
import { buildTreeEntries, type StagedOp } from "./ops";
import { type RepoFile } from "./tree";

const CONN: GithubConnection = {
  token: "test-token",
  baseBranch: "main",
  repoFullName: "mistermochi/Obsidian",
};
const BASE: RepoFile[] = [
  { path: "clinical/condition/derm/Acne.md", sha: "acne-blob", size: 10 },
  { path: "clinical/condition/derm/Eczema.md", sha: "eczema-blob", size: 10 },
  { path: "README.md", sha: "readme-blob", size: 10 },
];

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

class FakeGithub {
  calls: Call[] = [];
  trees = new Map<string, { path: string; sha: string }[]>([
    ["main", BASE.map((f) => ({ path: f.path, sha: f.sha }))],
  ]);
  branchHeads = new Map<string, string>();
  openPrs: Record<string, unknown>[] = [];
  branchPrs: Record<string, unknown>[] = [];
  private counter = 0;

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
        if (branch === "main") return json({ object: { sha: "main111" } });
        const head = fake.branchHeads.get(branch);
        if (!head) return json({ message: "Not Found" }, 404);
        return json({ object: { sha: head } });
      }
      if (method === "GET" && path.startsWith("/git/trees/")) {
        const ref = decodeURIComponent(
          path.slice("/git/trees/".length).split("/").join("/"),
        );
        const items = fake.trees.get(ref) ?? fake.trees.get("main") ?? [];
        return json({
          sha: "tree-sha",
          truncated: false,
          tree: items.map((i) => ({ ...i, type: "blob", size: 10 })),
        });
      }
      if (method === "GET" && path === "/pulls") {
        const state = parsed.searchParams.get("state");
        return json(state === "all" ? fake.branchPrs : fake.openPrs);
      }
      if (method === "POST" && path === "/git/blobs")
        return json({ sha: `blob-${n}` });
      if (method === "GET" && path.startsWith("/git/commits/"))
        return json({ sha: "parent", tree: { sha: "parent-tree" } });
      if (method === "POST" && path === "/git/trees")
        return json({ sha: `tree-${n}` });
      if (method === "POST" && path === "/git/commits")
        return json({ sha: `commit-${n}` });
      if (method === "POST" && path === "/git/refs") {
        const ref = String(body?.ref ?? "").replace("refs/heads/", "");
        fake.branchHeads.set(ref, String(body?.sha ?? ""));
        return json({ ref: body?.ref });
      }
      if (method === "PATCH" && path.startsWith("/git/refs/heads/")) {
        const branch = decodeURIComponent(
          path.slice("/git/refs/heads/".length),
        );
        fake.branchHeads.set(branch, String(body?.sha ?? ""));
        return json({});
      }
      if (method === "POST" && path === "/pulls")
        return json({
          number: 42,
          html_url: "https://github.com/mistermochi/Obsidian/pull/42",
        });
      if (method === "PATCH" && path.startsWith("/pulls/")) return json({});
      if (method === "GET" && path.startsWith("/contents/"))
        return json({ message: "Not Found" }, 404);
      return json({ message: `unhandled ${method} ${path}` }, 500);
    }) as typeof fetch;
  }

  treeEntries(): { path: string; sha: string | null }[] {
    const call = this.calls.find(
      (c) => c.method === "POST" && c.path === "/git/trees",
    );
    return (call?.body?.tree ?? []) as { path: string; sha: string | null }[];
  }
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

let n = 0;
const op = (o: Record<string, unknown>): StagedOp =>
  ({ id: `op-${++n}`, ...o }) as StagedOp;

describe("createFilesPullRequest", () => {
  test("create + rename + folder rename in ONE atomic commit -> PR", async () => {
    const fake = new FakeGithub();
    fake.install();
    const ops = [
      op({ kind: "create-note", path: "clinical/condition/derm/Psoriasis.md", content: "# Psoriasis\n" }),
      op({ kind: "rename", from: "README.md", to: "docs/README.md", folder: false }),
    ];
    const result = await createFilesPullRequest(CONN, {
      entries: buildTreeEntries(BASE, ops),
      summaryLines: ["New note …", "Move README.md → docs/README.md"],
      date: "2026-12-16",
    });
    expect(result.number).toBe(42);
    expect(result.branch).toBe("panel/files-2026-12-16");
    expect(result.reusedPr).toBe(false);
    const entries = fake.treeEntries();
    // New note blob, rename add reusing readme blob, delete old path.
    expect(entries).toHaveLength(3);
    expect(entries.find((e) => e.path.endsWith("Psoriasis.md"))?.sha).toMatch(/^blob-/);
    expect(entries.find((e) => e.path === "docs/README.md")?.sha).toBe("readme-blob");
    expect(entries.find((e) => e.path === "README.md")?.sha).toBeNull();
    // Exactly one commit + one PR.
    expect(fake.calls.filter((c) => c.method === "POST" && c.path === "/git/commits")).toHaveLength(1);
    expect(fake.calls.filter((c) => c.method === "POST" && c.path === "/pulls")).toHaveLength(1);
  });

  test("follow-up batch reuses the open files PR branch", async () => {
    const fake = new FakeGithub();
    fake.branchHeads.set("panel/files-2026-12-16", "branch-head");
    fake.trees.set("panel/files-2026-12-16", [
      ...BASE.map((f) => ({ path: f.path, sha: f.sha })),
      { path: "clinical/condition/derm/Psoriasis.md", sha: "psoriasis-blob" },
    ]);
    fake.openPrs = [
      {
        number: 42,
        html_url: "https://github.com/mistermochi/Obsidian/pull/42",
        body: "earlier",
        updated_at: "2026-12-16T10:00:00Z",
        head: { ref: "panel/files-2026-12-16", repo: { full_name: "mistermochi/Obsidian" } },
      },
    ];
    fake.install();
    const result = await createFilesPullRequest(CONN, {
      entries: buildTreeEntries(BASE, [
        op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
      ]),
      summaryLines: ["Rename Acne"],
      date: "2026-12-16",
      reuseBranch: "panel/files-2026-12-16",
    });
    expect(result.reusedPr).toBe(true);
    expect(result.number).toBe(42);
    // No new PR; branch advanced with force:false; PR body appended.
    expect(fake.calls.some((c) => c.method === "POST" && c.path === "/pulls")).toBe(false);
    const patch = fake.calls.find(
      (c) => c.method === "PATCH" && c.path.startsWith("/git/refs/heads/"),
    );
    expect(patch?.body?.force).toBe(false);
    expect(
      fake.calls.some((c) => c.method === "PATCH" && c.path === "/pulls/42"),
    ).toBe(true);
  });

  test("vault moved underneath staging stops named, nothing submitted", async () => {
    const fake = new FakeGithub();
    // Someone else created the target path on main meanwhile.
    fake.trees.set("main", [
      ...BASE.map((f) => ({ path: f.path, sha: f.sha })),
      { path: "docs/README.md", sha: "someone-elses-blob" },
    ]);
    fake.install();
    await expect(
      createFilesPullRequest(CONN, {
        entries: buildTreeEntries(BASE, [
          op({ kind: "rename", from: "README.md", to: "docs/README.md", folder: false }),
        ]),
        summaryLines: ["Move README"],
        date: "2026-12-16",
      }),
    ).rejects.toBeInstanceOf(UpdateConflictError);
    expect(fake.calls.some((c) => c.method === "POST" && c.path === "/git/commits")).toBe(false);
  });

  test("already-applied entries drop out (idempotent retry)", async () => {
    const fake = new FakeGithub();
    fake.trees.set("main", [
      { path: "docs/README.md", sha: "readme-blob" },
    ]);
    fake.install();
    const result = await createFilesPullRequest(CONN, {
      entries: buildTreeEntries(BASE, [
        op({ kind: "rename", from: "README.md", to: "docs/README.md", folder: false }),
      ]),
      summaryLines: ["Move README"],
      date: "2026-12-16",
    });
    expect(result.entriesApplied).toBe(0);
    expect(fake.calls.some((c) => c.method === "POST" && c.path === "/git/commits")).toBe(false);
  });

  test("rename + link rewrite land in one commit; overwrite guarded by baseSha", async () => {
    const fake = new FakeGithub();
    fake.install();
    const ops = [
      op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
    ];
    const plan = computeLinkPlan(BASE, ops, [
      { path: "README.md", text: "See [[Acne]].", sha: "readme-blob" },
    ]);
    const entries = mergeLinkEntries(buildTreeEntries(BASE, ops), plan);
    const result = await createFilesPullRequest(CONN, {
      entries,
      summaryLines: ["Rename Acne", "Update 1 link in 1 file"],
      date: "2026-12-16",
    });
    expect(result.number).toBe(42);
    const tree = fake.treeEntries();
    // Rewritten README (new blob), renamed note (blob reused — its
    // own body had no links), delete of the old path — one commit.
    expect(tree).toHaveLength(3);
    expect(tree.find((e) => e.path === "README.md")?.sha).toMatch(/^blob-/);
    expect(
      tree.find((e) => e.path === "clinical/condition/derm/Acne vulgaris.md")?.sha,
    ).toBe("acne-blob");
    expect(
      tree.find((e) => e.path === "clinical/condition/derm/Acne.md")?.sha,
    ).toBeNull();
    expect(fake.calls.filter((c) => c.method === "POST" && c.path === "/git/commits")).toHaveLength(1);
  });

  test("linking file changed since scan stops named, nothing submitted", async () => {
    const fake = new FakeGithub();
    // README changed on main after the link scan (sha moved).
    fake.trees.set("main", [
      { path: "clinical/condition/derm/Acne.md", sha: "acne-blob" },
      { path: "clinical/condition/derm/Eczema.md", sha: "eczema-blob" },
      { path: "README.md", sha: "readme-blob-NEWER" },
    ]);
    fake.install();
    const ops = [
      op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
    ];
    const plan = computeLinkPlan(BASE, ops, [
      { path: "README.md", text: "See [[Acne]].", sha: "readme-blob" },
    ]);
    await expect(
      createFilesPullRequest(CONN, {
        entries: mergeLinkEntries(buildTreeEntries(BASE, ops), plan),
        summaryLines: ["Rename Acne"],
        date: "2026-12-16",
      }),
    ).rejects.toBeInstanceOf(UpdateConflictError);
    expect(fake.calls.some((c) => c.method === "POST" && c.path === "/git/commits")).toBe(false);
  });

  test("offline rename with unknown blob SHA resolves from the target tree", async () => {
    const fake = new FakeGithub();
    fake.install();
    const result = await createFilesPullRequest(CONN, {
      entries: [
        {
          path: "clinical/condition/derm/Acne vulgaris.md",
          sha: null,
          fromPath: "clinical/condition/derm/Acne.md",
        },
        { path: "clinical/condition/derm/Acne.md", sha: null },
      ],
      summaryLines: ["Rename Acne"],
      date: "2026-12-16",
    });
    expect(result.number).toBe(42);
    const tree = fake.treeEntries();
    expect(
      tree.find((e) => e.path === "clinical/condition/derm/Acne vulgaris.md")?.sha,
    ).toBe("acne-blob");
    expect(
      tree.find((e) => e.path === "clinical/condition/derm/Acne.md")?.sha,
    ).toBeNull();
  });

  test("trash + strip links + recreate same path in ONE atomic commit", async () => {
    const fake = new FakeGithub();
    fake.install();
    const ops = [
      op({
        kind: "trash",
        from: "clinical/condition/derm/Acne.md",
        to: ".trash/2026-12-16/clinical/condition/derm/Acne.md",
        folder: false,
        linkMode: "strip",
      }),
      op({
        kind: "create-note",
        path: "clinical/condition/derm/Acne.md",
        content: "# Fresh acne note\n",
      }),
    ];
    const plan = computeLinkPlan(BASE, ops, [
      { path: "README.md", text: "See [[Acne]].", sha: "readme-blob" },
    ]);
    const result = await createFilesPullRequest(CONN, {
      entries: mergeLinkEntries(buildTreeEntries(BASE, ops), plan),
      summaryLines: ["Move to trash …", "Strip 1 link"],
      date: "2026-12-16",
    });
    expect(result.number).toBe(42);
    const tree = fake.treeEntries();
    // Trash copy reuses the acne blob; recreated note is a new blob
    // replacing in place (guarded overwrite, no clash); README has
    // the stripped link. One commit, one PR.
    expect(
      tree.find(
        (e) => e.path === ".trash/2026-12-16/clinical/condition/derm/Acne.md",
      )?.sha,
    ).toBe("acne-blob");
    expect(
      tree.find((e) => e.path === "clinical/condition/derm/Acne.md")?.sha,
    ).toMatch(/^blob-/);
    expect(tree.find((e) => e.path === "README.md")?.sha).toMatch(/^blob-/);
    expect(
      fake.calls.filter(
        (c) => c.method === "POST" && c.path === "/git/commits",
      ),
    ).toHaveLength(1);
  });

  test("permanent delete + empty trash submit as sha:null entries", async () => {
    const fake = new FakeGithub();
    fake.trees.set("main", [
      ...BASE.map((f) => ({ path: f.path, sha: f.sha })),
      { path: ".trash/2026-12-16/clinical/condition/derm/Acne.md", sha: "acne-blob" },
      { path: ".trash/2026-12-01/old/Old.md", sha: "old-blob" },
    ]);
    fake.install();
    const withTrash: RepoFile[] = [
      ...BASE,
      { path: ".trash/2026-12-16/clinical/condition/derm/Acne.md", sha: "acne-blob", size: 10 },
      { path: ".trash/2026-12-01/old/Old.md", sha: "old-blob", size: 10 },
    ];
    const result = await createFilesPullRequest(CONN, {
      entries: buildTreeEntries(withTrash, [
        op({ kind: "empty-trash", count: 2 }),
      ]),
      summaryLines: ["Empty trash (2 files)"],
      date: "2026-12-16",
    });
    expect(result.number).toBe(42);
    const tree = fake.treeEntries();
    expect(tree).toHaveLength(2);
    expect(tree.every((e) => e.sha === null && e.path.startsWith(".trash/"))).toBe(true);
  });

  test("rename source changed since staging stops instead of reverting it", async () => {
    const fake = new FakeGithub();
    fake.trees.set("main", [
      { path: "clinical/condition/derm/Acne.md", sha: "acne-blob-NEWER" },
      { path: "clinical/condition/derm/Eczema.md", sha: "eczema-blob" },
      { path: "README.md", sha: "readme-blob" },
    ]);
    fake.install();
    await expect(
      createFilesPullRequest(CONN, {
        entries: buildTreeEntries(BASE, [
          op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
        ]),
        summaryLines: ["Rename Acne"],
        date: "2026-12-16",
      }),
    ).rejects.toBeInstanceOf(UpdateConflictError);
    expect(fake.calls.some((c) => c.method === "POST" && c.path === "/git/commits")).toBe(false);
  });
});
