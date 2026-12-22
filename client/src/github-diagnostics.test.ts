/* Connection diagnostics: preserved fetch errors, environment/storage
 * probes, and the host-CSP vs GitHub-specific vs token reading.
 * Run: bun test github-diagnostics.test.ts */
import { GithubError, describeFetchError } from "./github/errors";
import { type ProbeStorage, probeStorage, testConnection, tokenStorageWarning, verifyToken } from "./github/diagnostics";

import { afterEach, describe, expect, test } from "vitest";

const TOKEN = `github_pat_${"A".repeat(82)}`;
const ENV = { inIframe: true, origin: "https://muse.example" };

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** Route mocked fetch by URL substring; a handler may throw (blocked). */
function mockFetch(
  routes: [string, () => Response][],
): { calls: Call[] } {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    for (const [match, respond] of routes) {
      if (String(url).includes(match)) return respond();
    }
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  return { calls };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function memoryStorage(): ProbeStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const blocked = (): never => {
  throw new TypeError(
    "NetworkError when attempting to fetch resource.",
  );
};

describe("describeFetchError", () => {
  test("preserves name and message", () => {
    expect(describeFetchError(new TypeError("Failed to fetch"))).toBe(
      "TypeError: Failed to fetch",
    );
  });

  test("redacts token-shaped substrings", () => {
    const out = describeFetchError(new Error(`boom ${TOKEN} ghp_${"B".repeat(36)}`));
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain("BBBB");
    expect(out).toContain("github_pat_…");
  });
});

describe("network GithubError detail", () => {
  test("verifyToken preserves the browser error, never the token", async () => {
    mockFetch([["api.github.com", blocked]]);
    const err = await verifyToken(TOKEN).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubError);
    const gh = err as GithubError;
    expect(gh.kind).toBe("network");
    expect(gh.detail).toBe(
      "TypeError: NetworkError when attempting to fetch resource.",
    );
    expect(gh.message).toContain(gh.detail as string);
    expect(gh.message).not.toContain(TOKEN);
  });
});

describe("probeStorage / tokenStorageWarning", () => {
  test("working storage probes ok and leaves no probe key", () => {
    const storage = memoryStorage();
    expect(probeStorage(storage).ok).toBe(true);
    expect(storage.map.size).toBe(0);
    expect(tokenStorageWarning(storage)).toBeNull();
  });

  test("read-back mismatch fails with a persistence warning", () => {
    const storage: ProbeStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const probe = probeStorage(storage);
    expect(probe.ok).toBe(false);
    expect(probe.detail).toContain("will not persist");
    expect(tokenStorageWarning(storage)).toContain("Token storage warning");
  });

  test("throwing and missing storage fail", () => {
    const throwing: ProbeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {},
    };
    expect(probeStorage(throwing).ok).toBe(false);
    expect(probeStorage(null).ok).toBe(false);
    expect(tokenStorageWarning(null)).toContain("Token storage warning");
  });
});

describe("testConnection probes", () => {
  test("both hosts blocked, no token: host-policy reading, no auth sent", async () => {
    const { calls } = mockFetch([]);
    const result = await testConnection("", {
      storage: memoryStorage(),
      environment: ENV,
    });
    expect(result.ok).toBe(false);
    const labels = result.steps.map((s) => s.label);
    expect(labels).toEqual([
      "Token format",
      "Environment",
      "Token storage",
      "Reach api.github.com",
      "Reach eutils.ncbi.nlm.nih.gov",
      "What this means",
    ]);
    const env = result.steps[1];
    expect(env?.detail).toContain("inside an iframe");
    expect(env?.detail).toContain("https://muse.example");
    expect(result.steps[3]?.detail).toContain("TypeError: Failed to fetch");
    expect(result.steps[5]?.detail).toContain("Both external hosts are blocked");
    expect(result.steps[5]?.detail).toContain("CSP connect-src");
    // Only the two unauthenticated probes ran; neither carried a token.
    expect(calls).toHaveLength(2);
    for (const call of calls)
      expect(call.headers.Authorization).toBeUndefined();
  });

  test("only GitHub blocked: GitHub-specific reading", async () => {
    mockFetch([["eutils.ncbi.nlm.nih.gov", () => json(200, {})]]);
    const result = await testConnection(TOKEN, {
      storage: memoryStorage(),
      environment: ENV,
    });
    expect(result.ok).toBe(false);
    const reading = result.steps[result.steps.length - 1];
    expect(reading?.detail).toContain("Only api.github.com is blocked");
    expect(reading?.detail).toContain("not a token problem");
  });

  test("hosts reachable, GitHub 401: token reading with status", async () => {
    mockFetch([
      ["eutils.ncbi.nlm.nih.gov", () => json(200, {})],
      ["/repos/", () => json(401, { message: "Bad credentials" })],
      ["api.github.com/", () => json(200, {})],
    ]);
    const result = await testConnection(TOKEN, {
      storage: memoryStorage(),
      environment: ENV,
    });
    expect(result.ok).toBe(false);
    const repo = result.steps.find((s) => s.label.startsWith("GET /repos/"));
    expect(repo?.ok).toBe(false);
    expect(repo?.detail).toContain("401");
    expect(repo?.detail).not.toContain(TOKEN);
    const reading = result.steps[result.steps.length - 1];
    expect(reading?.detail).toContain("token or permissions problem");
  });

  test("opaque origin and failing storage are flagged, connection still ok", async () => {
    mockFetch([
      ["eutils.ncbi.nlm.nih.gov", () => json(200, {})],
      ["/git/trees/", () => json(200, { sha: "x", truncated: false, tree: [] })],
      ["/repos/", () =>
        json(200, { full_name: "mistermochi/Obsidian", default_branch: "main" })],
      ["api.github.com/", () => json(200, {})],
    ]);
    const storage: ProbeStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const result = await testConnection(TOKEN, {
      storage,
      environment: { inIframe: true, origin: "null" },
    });
    expect(result.ok).toBe(true);
    const env = result.steps.find((s) => s.label === "Environment");
    expect(env?.ok).toBe(false);
    expect(env?.detail).toContain("opaque origin");
    const store = result.steps.find((s) => s.label === "Token storage");
    expect(store?.ok).toBe(false);
    expect(store?.detail).toContain("will not persist");
    const reading = result.steps[result.steps.length - 1];
    expect(reading?.detail).toContain("token storage fails");
  });

  test("stored token matching the tested one is reported without showing it", async () => {
    mockFetch([
      ["eutils.ncbi.nlm.nih.gov", () => json(200, {})],
      ["api.github.com/", () => json(200, {})],
    ]);
    const storage = memoryStorage();
    storage.map.set("clinical-notes.github-token", TOKEN);
    const result = await testConnection("", { storage, environment: ENV });
    const store = result.steps.find((s) => s.label === "Token storage");
    expect(store?.detail).toContain("a token is stored");
    for (const step of result.steps) expect(step.detail).not.toContain(TOKEN);
  });
});
