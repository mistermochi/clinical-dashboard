// Token verification and connection diagnostics (split from github.ts).

import { GH_API, GH_CLINICAL_DIR, GH_NOTES_DIR, GH_REPO, TOKEN_STORAGE_KEY, type GithubConnection } from "./base";
import { GithubError, describeFetchError, isAbort } from "./errors";
import { describeToken, normalizeToken, tokenFormatProblem } from "./token";
import { gh } from "./transport";
import { fetchVaultTree } from "./vault";

/* ---------- API operations ---------- */

export async function verifyToken(rawToken: string): Promise<GithubConnection> {
  const token = normalizeToken(rawToken);
  const repo = await gh<{ full_name: string; default_branch: string }>(
    token,
    `/repos/${GH_REPO}`,
  );
  return {
    token,
    baseBranch: repo.default_branch || "main",
    repoFullName: repo.full_name || GH_REPO,
  };
}

export interface DiagnosticStep {
  label: string;
  ok: boolean;
  detail: string;
}

/* ---------- environment probes (connection diagnostics) ---------- */

/** Minimal storage shape the probes need; injectable for tests. */
export interface ProbeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ProbeEnvironment {
  inIframe: boolean;
  origin: string;
}

const STORAGE_PROBE_KEY = "clinical-notes.storage-probe";

function defaultStorage(): ProbeStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function defaultEnvironment(): ProbeEnvironment {
  if (typeof window === "undefined")
    return { inIframe: false, origin: "(no window)" };
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  return { inIframe, origin: window.location.origin };
}

/**
 * Write/read-back/remove on a throwaway key. Partitioned or blocked
 * storage (embedded frame, private window, strict tracking protection)
 * fails here — which is exactly when a pasted token silently fails to
 * persist. Never touches the token key itself.
 */
export function probeStorage(storage: ProbeStorage | null): {
  ok: boolean;
  detail: string;
} {
  if (!storage)
    return {
      ok: false,
      detail:
        "localStorage is unavailable in this frame — a token cannot be stored here and would need pasting on every visit.",
    };
  const value = `probe-${Date.now()}`;
  try {
    storage.setItem(STORAGE_PROBE_KEY, value);
    const readBack = storage.getItem(STORAGE_PROBE_KEY);
    storage.removeItem(STORAGE_PROBE_KEY);
    if (readBack !== value)
      return {
        ok: false,
        detail:
          "localStorage write did not read back — storage is blocked or partitioned in this frame, so a token will not persist here and would need pasting on every visit.",
      };
    return { ok: true, detail: "localStorage write/read-back works in this frame" };
  } catch (e) {
    return {
      ok: false,
      detail: `localStorage threw (${describeFetchError(e)}) — a token cannot be stored in this frame and would need pasting on every visit.`,
    };
  }
}

/**
 * Visible warning for the GitHub panel when token storage cannot work
 * in this browser/frame; null when storage probes fine.
 */
export function tokenStorageWarning(
  storage: ProbeStorage | null = defaultStorage(),
): string | null {
  const probe = probeStorage(storage);
  return probe.ok
    ? null
    : `Token storage warning: ${probe.detail} Connect still works for the session; use Test connection below for the full picture.`;
}

const REACH_TIMEOUT_MS = 10_000;

/**
 * Unauthenticated reachability check: any HTTP response at all (even
 * 403 rate-limit) proves the host is reachable from this frame; only a
 * rejected fetch counts as blocked. No token is sent.
 */
async function probeReach(url: string): Promise<{ ok: boolean; detail: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REACH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    return {
      ok: true,
      detail: `HTTP ${res.status} — host reachable from this frame (no token sent)`,
    };
  } catch (e) {
    return {
      ok: false,
      detail: isAbort(e)
        ? `no answer within ${REACH_TIMEOUT_MS / 1000}s (browser said: ${describeFetchError(e)})`
        : `request blocked before any HTTP response (browser said: ${describeFetchError(e)})`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Step-by-step connection check that reports exactly where it stops,
 * without ever showing the token. Environment and unauthenticated
 * reachability probes run even with no/invalid token, so one screenshot
 * distinguishes a host frame policy (every external host blocked) from
 * a GitHub-specific block (only api.github.com blocked) from a token
 * problem (hosts reachable, GitHub answers with an HTTP error).
 * Does not store anything.
 */
export async function testConnection(
  rawToken: string,
  deps?: { storage?: ProbeStorage | null; environment?: ProbeEnvironment },
): Promise<{ ok: boolean; steps: DiagnosticStep[] }> {
  const steps: DiagnosticStep[] = [];
  const token = normalizeToken(rawToken);
  const problem = tokenFormatProblem(rawToken);
  steps.push({
    label: "Token format",
    ok: problem === null,
    detail: problem
      ? `${problem} Environment and reachability checks below still run.`
      : describeToken(token),
  });

  const env = deps?.environment ?? defaultEnvironment();
  const opaque = env.origin === "null";
  steps.push({
    label: "Environment",
    ok: !opaque,
    detail: opaque
      ? `${env.inIframe ? "inside an iframe" : "top-level page"} · opaque origin ("null") — a sandboxed frame; storage and cross-origin requests may be blocked by the host`
      : `${env.inIframe ? "inside an iframe" : "top-level page"} · origin ${env.origin}`,
  });

  const storage = deps?.storage !== undefined ? deps.storage : defaultStorage();
  const storageProbe = probeStorage(storage);
  let storedNote = "";
  if (storageProbe.ok && storage) {
    try {
      const stored = storage.getItem(TOKEN_STORAGE_KEY);
      storedNote = !stored
        ? "; no token stored in this browser yet"
        : token && normalizeToken(stored) === token
          ? "; the stored token reads back and matches"
          : "; a token is stored in this browser (different from the one tested)";
    } catch {
      storedNote = "; reading the stored token threw";
    }
  }
  steps.push({
    label: "Token storage",
    ok: storageProbe.ok,
    detail: `${storageProbe.detail}${storedNote}`,
  });

  const [githubReach, eutilsReach] = await Promise.all([
    probeReach(`${GH_API}/`),
    probeReach(
      "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/einfo.fcgi?db=pubmed&retmode=json",
    ),
  ]);
  steps.push({
    label: "Reach api.github.com",
    ok: githubReach.ok,
    detail: githubReach.detail,
  });
  steps.push({
    label: "Reach eutils.ncbi.nlm.nih.gov",
    ok: eutilsReach.ok,
    detail: `${eutilsReach.detail} — the Evidence search host, as a control`,
  });

  const reading = (authed: string | null): string => {
    const storageTail = storageProbe.ok
      ? ""
      : " Separately, token storage fails in this frame (see Token storage), so even a working connection would not persist here.";
    if (!githubReach.ok && !eutilsReach.ok)
      return `Both external hosts are blocked from this frame — that points to the host frame's policy (CSP connect-src), browser tracking protection, an extension, or the network/VPN, not the token. Try another browser on this machine: if it works there, it is this browser's settings; if it fails everywhere on desktop web but works on the phone, it is the host frame.${storageTail}`;
    if (!githubReach.ok && eutilsReach.ok)
      return `Only api.github.com is blocked while another external host answers — a GitHub-specific block: an extension, VPN/DNS filter, or tracking-protection rule for github.com. The token was never sent, so this is not a token problem.${storageTail}`;
    if (problem)
      return `External hosts are reachable from this frame; fix the token paste above and test again.${storageTail}`;
    if (authed)
      return `${authed}${storageTail}`;
    return `Everything reachable and GitHub accepted the token.${storageTail}`;
  };

  if (problem) {
    steps.push({ label: "What this means", ok: false, detail: reading(null) });
    return { ok: false, steps };
  }

  let conn: GithubConnection;
  try {
    conn = await verifyToken(token);
    steps.push({
      label: `GET /repos/${GH_REPO}`,
      ok: true,
      detail: `HTTP 200 — repo reachable, default branch ${conn.baseBranch}`,
    });
  } catch (e) {
    steps.push({
      label: `GET /repos/${GH_REPO}`,
      ok: false,
      detail: e instanceof Error ? e.message : "Unknown error",
    });
    const authed =
      e instanceof GithubError && (e.kind === "network" || e.kind === "timeout")
        ? "api.github.com answered without a token but the authenticated request never got a response — something between this frame and GitHub is interfering with credentialed requests (extension or proxy); try another browser to isolate it."
        : "GitHub was reached and answered — this is a token or permissions problem, not connectivity; see the HTTP status above.";
    steps.push({ label: "What this means", ok: false, detail: reading(authed) });
    return { ok: false, steps };
  }

  try {
    const tree = await fetchVaultTree(conn, null);
    const endo = tree.entries.filter((entry) =>
      entry.path.startsWith(`${GH_NOTES_DIR}/`),
    ).length;
    steps.push({
      label: `Vault tree (${GH_CLINICAL_DIR}/**)`,
      ok: true,
      detail: `HTTP 200 — ${tree.entries.length} clinical notes visible (${endo} endo), ${tree.assets.length} images indexed, ${tree.files.length} files in repo`,
    });
  } catch (e) {
    steps.push({
      label: `Vault tree (${GH_CLINICAL_DIR}/**)`,
      ok: false,
      detail: e instanceof Error ? e.message : "Unknown error",
    });
    steps.push({
      label: "What this means",
      ok: false,
      detail: reading(
        "The token verified but loading the vault tree failed; see the error above.",
      ),
    });
    return { ok: false, steps };
  }
  steps.push({
    label: "What this means",
    ok: true,
    detail:
      githubReach.ok && eutilsReach.ok
        ? reading(null)
        : `GitHub accepted the token and the vault loaded, even though an unauthenticated probe was blocked — the connection itself works.${storageProbe.ok ? "" : " Separately, token storage fails in this frame (see Token storage), so the connection will not persist here."}`,
  });
  return { ok: true, steps };
}
