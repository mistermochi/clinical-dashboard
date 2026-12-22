/* Batched vault indexing (GraphQL) against a mocked GitHub API:
 * batch planning (count/bytes/oversize, cold-index and post-merge
 * request counts), alias mapping, faithful-body guards that route to
 * REST fallback, and whole-batch failure kinds.
 * Run: bun test github-batch.test.ts */
import type { GithubConnection } from "./github/base";
import { GithubError } from "./github/errors";
import { type VaultEntry, fetchVaultNotesBatch, planIndexBatches } from "./github/vault";
import { getRateLimit } from "./github/transport";

import { afterEach, describe, expect, test } from "vitest";

const CONN: GithubConnection = {
  token: "github_pat_test",
  baseBranch: "main",
  repoFullName: "mistermochi/Obsidian",
};

function entry(path: string, sha: string, size: number): VaultEntry {
  return {
    path,
    title: path.split("/").pop()?.replace(/\.md$/, "") ?? path,
    noteType: "condition",
    folderSpecialty: "endo",
    sha,
    size,
  };
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockGraphql(
  respond: (body: { query: string; variables: Record<string, string> }) => {
    status?: number;
    headers?: Record<string, string>;
    json: unknown;
  },
): { calls: { url: string; body: { query: string; variables: Record<string, string> } }[] } {
  const calls: { url: string; body: { query: string; variables: Record<string, string> } }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      query: string;
      variables: Record<string, string>;
    };
    calls.push({ url: String(url), body });
    const r = respond(body);
    return new Response(JSON.stringify(r.json), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json", ...(r.headers ?? {}) },
    });
  }) as typeof fetch;
  return { calls };
}

describe("planIndexBatches", () => {
  test("cold 482-note index plans ~10 batches, post-merge 12 is one", () => {
    const cold = Array.from({ length: 482 }, (_, i) =>
      entry(`clinical/condition/x/Note ${i}.md`, `sha${i}`, 8_800),
    );
    const { batches, oversize } = planIndexBatches(cold);
    expect(oversize).toEqual([]);
    // 512KB byte cap binds before the 50-count cap at 8.8KB/note:
    // floor(524288 / 8800) = 59 -> count cap 50 binds. 482/50 = 10.
    expect(batches.length).toBe(10);
    expect(batches.flat().length).toBe(482);
    expect(batches[0]?.length).toBe(50);

    const changed = cold.slice(0, 12);
    expect(planIndexBatches(changed).batches.length).toBe(1);
  });

  test("byte cap splits large-note batches and oversize goes to REST", () => {
    const big = Array.from({ length: 6 }, (_, i) =>
      entry(`clinical/condition/x/Big ${i}.md`, `big${i}`, 200_000),
    );
    const huge = entry("clinical/condition/x/Huge.md", "huge", 300_000);
    const { batches, oversize } = planIndexBatches([...big, huge]);
    expect(oversize).toEqual([huge]);
    // 2 x 200KB fits 512KB, a third would not.
    expect(batches.map((b) => b.length)).toEqual([2, 2, 2]);
  });

  test("priority order is preserved across batches", () => {
    const entries = Array.from({ length: 120 }, (_, i) =>
      entry(`clinical/condition/x/N${i}.md`, `s${i}`, 1_000),
    );
    const flat = planIndexBatches(entries).batches.flat();
    expect(flat.map((e) => e.sha)).toEqual(entries.map((e) => e.sha));
  });
});

describe("fetchVaultNotesBatch", () => {
  test("one request maps aliased blobs back to entries in order", async () => {
    const a = entry("clinical/condition/endo/A.md", "aaa", 5);
    const b = entry("clinical/condition/endo/B.md", "bbb", 0);
    const { calls } = mockGraphql(() => ({
      json: {
        data: {
          repository: {
            b0: { oid: "aaa", text: "hello", isBinary: false, isTruncated: false, byteSize: 5 },
            b1: { oid: "bbb", text: "", isBinary: false, isTruncated: false, byteSize: 0 },
          },
        },
      },
    }));
    const result = await fetchVaultNotesBatch(CONN, [a, b]);
    expect(calls.length).toBe(1);
    expect(calls[0]?.url).toBe("https://api.github.com/graphql");
    expect(calls[0]?.body.variables).toMatchObject({
      owner: "mistermochi",
      name: "Obsidian",
      o0: "aaa",
      o1: "bbb",
    });
    expect(calls[0]?.body.query).toContain("b0: object(oid: $o0)");
    expect(result.missing).toEqual([]);
    expect(result.notes.map((n) => [n.repoPath, n.raw, n.sha])).toEqual([
      [a.path, "hello", "aaa"],
      [b.path, "", "bbb"],
    ]);
  });

  test("unfaithful blobs route to missing, never cached partial", async () => {
    const entries = [
      entry("clinical/a/Null.md", "s0", 10),
      entry("clinical/a/Binary.md", "s1", 10),
      entry("clinical/a/Truncated.md", "s2", 10),
      entry("clinical/a/SizeMismatch.md", "s3", 10),
      entry("clinical/a/WrongOid.md", "s4", 10),
      entry("clinical/a/Good.md", "s5", 4),
    ];
    mockGraphql(() => ({
      json: {
        data: {
          repository: {
            b0: null,
            b1: { oid: "s1", text: null, isBinary: true, isTruncated: false, byteSize: 10 },
            b2: { oid: "s2", text: "partial", isBinary: false, isTruncated: true, byteSize: 10 },
            b3: { oid: "s3", text: "short", isBinary: false, isTruncated: false, byteSize: 5 },
            b4: { oid: "other", text: "0123456789", isBinary: false, isTruncated: false, byteSize: 10 },
            b5: { oid: "s5", text: "good", isBinary: false, isTruncated: false, byteSize: 4 },
          },
        },
      },
    }));
    const result = await fetchVaultNotesBatch(CONN, entries);
    expect(result.notes.map((n) => n.repoPath)).toEqual(["clinical/a/Good.md"]);
    expect(result.missing.map((e) => e.sha)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
  });

  test("errors with nothing usable throw a typed GithubError", async () => {
    const entries = [entry("clinical/a/A.md", "s0", 10)];
    mockGraphql(() => ({
      json: {
        data: { repository: null },
        errors: [{ message: "Resource not accessible by personal access token", type: "FORBIDDEN" }],
      },
    }));
    const err = await fetchVaultNotesBatch(CONN, entries).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubError);
    expect((err as GithubError).kind).toBe("forbidden");
  });

  test("partial errors keep usable notes and miss the rest", async () => {
    const entries = [
      entry("clinical/a/A.md", "s0", 4),
      entry("clinical/a/B.md", "s1", 10),
    ];
    mockGraphql(() => ({
      json: {
        data: {
          repository: {
            b0: { oid: "s0", text: "good", isBinary: false, isTruncated: false, byteSize: 4 },
            b1: null,
          },
        },
        errors: [{ message: "Could not resolve to an object", type: "NOT_FOUND" }],
      },
    }));
    const result = await fetchVaultNotesBatch(CONN, entries);
    expect(result.notes.length).toBe(1);
    expect(result.missing.map((e) => e.sha)).toEqual(["s1"]);
  });

  test("HTTP failure maps through plainError kinds", async () => {
    mockGraphql(() => ({ status: 401, json: { message: "Bad credentials" } }));
    const err = await fetchVaultNotesBatch(CONN, [
      entry("clinical/a/A.md", "s0", 1),
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubError);
    expect((err as GithubError).kind).toBe("auth");
  });

  test("GraphQL rate headers do not clobber the REST core budget", async () => {
    const before = getRateLimit();
    mockGraphql(() => ({
      headers: {
        "x-ratelimit-resource": "graphql",
        "x-ratelimit-remaining": "12",
        "x-ratelimit-limit": "5000",
        "x-ratelimit-reset": "1797438151",
      },
      json: {
        data: {
          repository: {
            b0: { oid: "s0", text: "x", isBinary: false, isTruncated: false, byteSize: 1 },
          },
        },
      },
    }));
    await fetchVaultNotesBatch(CONN, [entry("clinical/a/A.md", "s0", 1)]);
    expect(getRateLimit()).toEqual(before);
  });

  test("empty batch makes no request", async () => {
    const { calls } = mockGraphql(() => ({ json: {} }));
    expect(await fetchVaultNotesBatch(CONN, [])).toEqual({ notes: [], missing: [] });
    expect(calls.length).toBe(0);
  });
});
