// Direct browser-to-GitHub API integration.
//
// The fine-grained personal access token lives only in this device's
// localStorage and is sent only to api.github.com. It is never sent to this
// app's server, never stored in the app database, and Disconnect clears it.

import { bytesToBase64 } from "./base64";
import { diffLines } from "diff";
import {
  type FrontmatterOverrides,
  type MergeContext,
  applyFrontmatterOverrides,
} from "./features/editor/merge";
import { IMAGE_FILE_RE, type VaultAsset } from "./image-resolve";

export type { FrontmatterOverrides, MergeContext };

export type { VaultAsset } from "./image-resolve";

export const GH_REPO = "mistermochi/Obsidian";
export const GH_NOTES_DIR = "clinical/condition/endo";
export const GH_CLINICAL_DIR = "clinical";
const GH_API = "https://api.github.com";
export const TOKEN_STORAGE_KEY = "clinical-notes.github-token";

export interface GithubConnection {
  token: string;
  baseBranch: string;
  repoFullName: string;
}

export interface LiveNote {
  title: string;
  slug: string;
  repoPath: string;
  /** Vault folder type: condition, presentation, investigation, treatment, … */
  noteType: string;
  /** Folder specialty (clinical/condition/<specialty>/…), "" when none. */
  folderSpecialty: string;
  specialty: string;
  volatility: string;
  depth: string;
  status: string;
  reviewDue: string;
  evidenceLastChecked: string | null;
  evidenceSources: string[];
  aliases: string[];
  body: string;
  raw: string;
  sha: string;
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function todayLocal(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function addMonths(dateStr: string, months: number): string {
  const [y = 2027, m = 1, d = 1] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

export function reviewMonthsFor(volatility: string): number {
  if (volatility === "high") return 6;
  if (volatility === "low") return 24;
  return 12;
}

/* ---------- token handling ---------- */

/**
 * Clean a pasted token before use. Copying from GitHub, a password manager
 * or a wrapped line can add surrounding quotes, a "Bearer " prefix, line
 * breaks or zero-width characters inside the token — all of which make
 * GitHub reject an otherwise valid token with 401.
 */
export function normalizeToken(raw: string): string {
  let token = raw.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  token = token.replace(/^(?:bearer|token)\s+/i, "");
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'")) ||
    (token.startsWith("`") && token.endsWith("`"))
  ) {
    token = token.slice(1, -1);
  }
  return token.replace(/\s+/g, "");
}

/** Safe description of a token for diagnostics — never the token itself. */
export function describeToken(token: string): string {
  if (token.startsWith("github_pat_"))
    return `fine-grained token (github_pat_…), ${token.length} characters`;
  if (/^gh[pousr]_/.test(token))
    return `classic token (${token.slice(0, 4)}…), ${token.length} characters`;
  if (/^[0-9a-f]{40}$/i.test(token)) return "legacy 40-character hex token";
  return `unrecognised format, ${token.length} characters`;
}

/**
 * Catch a truncated or mangled paste before it reaches GitHub, so the
 * failure reads as "the paste looks incomplete" rather than a generic
 * connection error. Returns null when the format looks usable.
 */
export function tokenFormatProblem(raw: string): string | null {
  const token = normalizeToken(raw);
  if (!token) return "Paste your fine-grained token first.";
  if (token.startsWith("github_pat_")) {
    if (token.length < 40 || !/^[A-Za-z0-9_]+$/.test(token))
      return `That paste looks incomplete — a fine-grained token is about 93 characters starting github_pat_, and this one is ${token.length}. Copy the whole token from GitHub and paste it again.`;
    return null;
  }
  if (/^gh[pousr]_/.test(token)) {
    if (token.length < 30 || !/^[A-Za-z0-9_]+$/.test(token))
      return `That paste looks incomplete — this token is only ${token.length} characters. Copy the whole token and paste it again.`;
    return null;
  }
  if (/^[0-9a-f]{40}$/i.test(token)) return null;
  return `That doesn't look like a GitHub token (expected github_pat_…; got ${describeToken(token)}). Check the paste wasn't truncated or copied from the wrong place.`;
}

/* ---------- errors ---------- */

export type GithubErrorKind =
  | "auth"
  | "rate_limit"
  | "forbidden"
  | "not_found"
  | "unprocessable"
  | "network"
  | "timeout"
  | "http";

export class GithubError extends Error {
  readonly status: number | null;
  readonly kind: GithubErrorKind;
  /**
   * Underlying browser error for network/timeout failures
   * ("TypeError: Failed to fetch"), preserved for diagnostics.
   * Never contains the token — see describeFetchError.
   */
  readonly detail: string | null;
  constructor(
    message: string,
    kind: GithubErrorKind,
    status: number | null = null,
    detail: string | null = null,
  ) {
    super(message);
    this.name = "GithubError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

/**
 * "Name: message" of a rejected fetch, for diagnostics. Browsers give
 * little away here (Firefox: "TypeError: NetworkError when attempting
 * to fetch resource."; Chrome: "TypeError: Failed to fetch"), but the
 * exact wording distinguishes CSP/extension blocks from DNS failures
 * in a screenshot. Token-shaped substrings are redacted defensively —
 * a fetch error should never carry one, and diagnostics get shared.
 */
export function describeFetchError(e: unknown): string {
  const raw =
    e instanceof Error
      ? `${e.name}: ${e.message}`
      : `Unknown error: ${String(e)}`;
  return raw
    .replace(/github_pat_[A-Za-z0-9_]+/g, "github_pat_…")
    .replace(/gh[pousr]_[A-Za-z0-9_]+/g, "gh…_…")
    .slice(0, 300);
}

function isAbort(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError";
}

/** Network/timeout GithubError with the browser's own error preserved. */
function fetchFailure(e: unknown, tail: string): GithubError {
  const detail = describeFetchError(e);
  const suffix = tail ? ` ${tail}` : "";
  if (isAbort(e))
    return new GithubError(
      `GitHub did not answer within ${GH_TIMEOUT_MS / 1000} seconds (timeout; browser said: ${detail}). Check your connection and try again.${suffix}`,
      "timeout",
      null,
      detail,
    );
  return new GithubError(
    `Could not reach api.github.com at all (network error — no HTTP response; browser said: ${detail}). This is the browser failing to connect, not GitHub rejecting the token: check your connection and any VPN/ad-blocker, then try again.${suffix}`,
    "network",
    null,
    detail,
  );
}

function plainError(
  status: number,
  message: string,
  headers: Headers,
): GithubError {
  const detail = message ? ` GitHub said: “${message}”.` : "";
  if (status === 401)
    return new GithubError(
      `GitHub rejected the token — HTTP 401.${detail} The token is wrong, expired or revoked. Generate a new fine-grained token on GitHub and paste it here.`,
      "auth",
      status,
    );
  if (status === 403 || status === 429) {
    const remaining = headers.get("x-ratelimit-remaining");
    const retryAfter = headers.get("retry-after");
    if (status === 429 || remaining === "0" || /rate limit/i.test(message))
      return new GithubError(
        `GitHub rate limit hit — HTTP ${status}.${detail} Wait a few minutes${retryAfter ? ` (GitHub suggests ${retryAfter}s)` : ""} and try again; the token itself is probably fine.`,
        "rate_limit",
        status,
      );
    return new GithubError(
      `GitHub refused the request — HTTP 403.${detail} Check the token grants Contents, Pull requests and Issues read/write on ${GH_REPO}.`,
      "forbidden",
      status,
    );
  }
  if (status === 404)
    return new GithubError(
      `GitHub could not find it — HTTP 404.${detail} For a private repo this usually means the token has no access to ${GH_REPO}: check “Only select repositories” includes it.`,
      "not_found",
      status,
    );
  if (status === 422)
    return new GithubError(
      `GitHub could not accept that — HTTP 422.${detail}`,
      "unprocessable",
      status,
    );
  return new GithubError(
    `GitHub API error — HTTP ${status}.${detail}`,
    "http",
    status,
  );
}

const GH_TIMEOUT_MS = 25_000;

/* Rate-limit budget from the most recent GitHub response, so progressive
   vault indexing can pause before it runs the token dry. */
export interface RateLimit {
  remaining: number | null;
  limit: number | null;
  /** Epoch milliseconds when the budget resets. */
  resetAt: number | null;
}
let lastRateLimit: RateLimit = { remaining: null, limit: null, resetAt: null };
export function getRateLimit(): RateLimit {
  return lastRateLimit;
}
function noteRateLimit(headers: Headers): void {
  // GraphQL has its own rate pool (x-ratelimit-resource: graphql); its
  // remaining must not overwrite the REST core budget indexing pauses on.
  const resource = headers.get("x-ratelimit-resource");
  if (resource && resource !== "core") return;
  const remaining = headers.get("x-ratelimit-remaining");
  const limit = headers.get("x-ratelimit-limit");
  const reset = headers.get("x-ratelimit-reset");
  if (remaining === null && limit === null && reset === null) return;
  lastRateLimit = {
    remaining: remaining === null ? null : Number(remaining),
    limit: limit === null ? null : Number(limit),
    resetAt: reset === null ? null : Number(reset) * 1000,
  };
}

interface GhResult<T> {
  status: number;
  etag: string | null;
  data: T | null;
}

/**
 * One GitHub request. With `etag`, sends If-None-Match: a 304 comes back as
 * `{ status: 304, data: null }` and does not count against the rate limit.
 */
async function ghRaw<T>(
  token: string,
  path: string,
  init?: { method?: string; body?: unknown; etag?: string | null },
): Promise<GhResult<T>> {
  let res: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS);
  try {
    res = await fetch(`${GH_API}${path}`, {
      method: init?.method ?? "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${normalizeToken(token)}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init?.etag ? { "If-None-Match": init.etag } : {}),
        ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    throw fetchFailure(e, "Nothing was saved to GitHub.");
  } finally {
    clearTimeout(timer);
  }
  noteRateLimit(res.headers);
  if (res.status === 304) {
    return { status: 304, etag: res.headers.get("etag") ?? init?.etag ?? null, data: null };
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep status text
    }
    throw plainError(res.status, message, res.headers);
  }
  return {
    status: res.status,
    etag: res.headers.get("etag"),
    data: (await res.json()) as T,
  };
}

async function gh<T>(
  token: string,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const result = await ghRaw<T>(token, path, init);
  return result.data as T;
}

/** Binary variant of ghRaw, for raw file content (note images). */
async function ghBlob(token: string, path: string): Promise<Blob> {
  let res: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS);
  try {
    res = await fetch(`${GH_API}${path}`, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${normalizeToken(token)}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch (e) {
    throw fetchFailure(e, "");
  } finally {
    clearTimeout(timer);
  }
  noteRateLimit(res.headers);
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep status text
    }
    throw plainError(res.status, message, res.headers);
  }
  return res.blob();
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function encodeBase64Utf8(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

/* ---------- frontmatter ---------- */

interface Frontmatter {
  fields: Record<string, string>;
  lists: Record<string, string[]>;
  body: string;
}

export function parseFrontmatter(raw: string): Frontmatter {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) return { fields: {}, lists: {}, body: raw };
  const fields: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  let currentList: string | null = null;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && currentList) {
      (lists[currentList] ??= []).push(stripQuotes((item[1] ?? "").trim()));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) {
      currentList = null;
      continue;
    }
    const key = kv[1] ?? "";
    const value = (kv[2] ?? "").trim();
    if (value === "") {
      currentList = key;
      lists[key] ??= [];
      fields[key] = "";
    } else if (value.startsWith("[") && value.endsWith("]")) {
      currentList = null;
      const inner = value.slice(1, -1).trim();
      lists[key] = inner
        ? inner.split(",").map((s) => stripQuotes(s.trim())).filter(Boolean)
        : [];
      fields[key] = value;
    } else {
      currentList = null;
      fields[key] = stripQuotes(value);
    }
  }
  return { fields, lists, body: raw.slice(match[0].length) };
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function nullableDate(value: string | undefined): string | null {
  if (!value || value === "null" || value === "~") return null;
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

export interface ReviewFrontmatterInput {
  id?: string;
  specialty?: string;
  depth?: string;
  volatility?: string;
  /** Null/undefined leaves any existing status untouched. */
  status?: string | null;
  evidenceSources?: string[];
  evidenceLastChecked: string;
  reviewDue: string;
}

const FRONTMATTER_ORDER = [
  "id",
  "specialty",
  "depth",
  "volatility",
  "status",
  "evidence_sources",
  "evidence_last_checked",
  "review_due",
] as const;

function yamlScalar(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (
    /^[A-Za-z][A-Za-z0-9 _\-/().]*$/.test(value) &&
    !/^(true|false|null|yes|no|on|off)$/i.test(value)
  )
    return value;
  return JSON.stringify(value);
}

function renderFrontmatterField(key: string, value: string | string[]): string[] {
  if (Array.isArray(value)) {
    if (!value.length) return [`${key}: []`];
    return [`${key}:`, ...value.map((item) => `  - ${yamlScalar(item)}`)];
  }
  return [`${key}: ${yamlScalar(value)}`];
}

/**
 * Merge review fields into a note's frontmatter, preserving every other
 * line (unknown fields, comments, ordering) exactly. Existing keys are
 * replaced in place — including block-list values — and missing pilot
 * schema fields are appended in canonical order. A note with no
 * frontmatter gains one.
 */
export function applyReviewFrontmatter(
  raw: string,
  input: ReviewFrontmatterInput,
): string {
  const values: Record<string, string | string[] | undefined> = {
    id: input.id,
    specialty: input.specialty,
    depth: input.depth,
    volatility: input.volatility,
    status: input.status ?? undefined,
    evidence_sources: input.evidenceSources,
    evidence_last_checked: input.evidenceLastChecked,
    review_due: input.reviewDue,
  };
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) {
    const lines = FRONTMATTER_ORDER.flatMap((key) => {
      const value = values[key];
      return value === undefined ? [] : renderFrontmatterField(key, value);
    });
    return `---\n${lines.join("\n")}\n---\n\n${raw}`;
  }
  const fmLines = (match[1] ?? "").split(/\r?\n/);
  for (const key of FRONTMATTER_ORDER) {
    const value = values[key];
    if (value === undefined) continue;
    const rendered = renderFrontmatterField(key, value);
    const start = fmLines.findIndex((line) =>
      new RegExp(`^${key}:`).test(line),
    );
    if (start === -1) {
      fmLines.push(...rendered);
      continue;
    }
    let end = start + 1;
    while (
      end < fmLines.length &&
      (/^\s+-\s/.test(fmLines[end] ?? "") || /^\s+\S/.test(fmLines[end] ?? ""))
    )
      end++;
    fmLines.splice(start, end - start, ...rendered);
  }
  return `---\n${fmLines.join("\n")}\n---\n${raw.slice(match[0].length)}`;
}

/** Set evidence_last_checked and review_due in the note's frontmatter, preserving everything else. */
export function updateReviewFrontmatter(
  raw: string,
  evidenceLastChecked: string,
  reviewDue: string,
): string {
  return applyReviewFrontmatter(raw, { evidenceLastChecked, reviewDue });
}

function evidenceSourceKey(source: string): string {
  const doi = source.match(/10\.\d{4,9}\/[^\s)\]}>"']+/)?.[0];
  if (doi) return `doi:${doi.toLowerCase()}`;
  const url = source.match(/https?:\/\/[^\s)\]}>"']+/)?.[0];
  if (url) return `url:${url.toLowerCase().replace(/\/$/, "")}`;
  return `title:${source.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/** Merge cited sources into evidence_sources, deduped by DOI, then URL, then title. */
export function mergeEvidenceSources(
  existing: string[],
  additions: string[],
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const source of [...existing, ...additions]) {
    const trimmed = source.trim();
    if (!trimmed) continue;
    const key = evidenceSourceKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  return merged;
}

export interface FrontmatterChange {
  key: string;
  from: string | null;
  to: string;
}

export interface BuiltNoteUpdate {
  text: string;
  addedRefs: number;
  skippedRefs: number;
  frontmatterChanges: FrontmatterChange[];
}

/**
 * Build the exact note text an update PR will contain: optional body
 * replacement, references appended (duplicates skipped), frontmatter
 * merged. Pure, so the editor's diff preview and the PR agree.
 */
export function buildUpdatedNote(
  raw: string,
  opts: {
    editedBody?: string | null;
    references?: string[];
    frontmatter: ReviewFrontmatterInput;
  },
): BuiltNoteUpdate {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/);
  const prefix = match ? match[0] : "";
  const originalBody = match ? raw.slice(match[0].length) : raw;
  const body =
    opts.editedBody != null
      ? `${opts.editedBody.replace(/\s+$/, "")}\n`
      : originalBody;
  const withRefs = appendReferencesToNote(
    `${prefix}${body}`,
    opts.references ?? [],
  );
  const text = applyReviewFrontmatter(withRefs.text, opts.frontmatter);
  const before = parseFrontmatter(raw);
  const after = parseFrontmatter(text);
  const frontmatterChanges: FrontmatterChange[] = [];
  for (const key of FRONTMATTER_ORDER) {
    const fromList = before.lists[key];
    const toList = after.lists[key];
    const from =
      key === "evidence_sources"
        ? fromList && fromList.length
          ? fromList.join("; ")
          : null
        : (before.fields[key] ?? null) || null;
    const to =
      key === "evidence_sources"
        ? (toList ?? []).join("; ")
        : (after.fields[key] ?? "");
    if (to && from !== to) frontmatterChanges.push({ key, from, to });
  }
  return {
    text,
    addedRefs: withRefs.added,
    skippedRefs: withRefs.skipped,
    frontmatterChanges,
  };
}

export const PRACTICE_LOG_PATH = "system/logs/practice-changes.md";

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function headingDate(line: string): string | null {
  const iso = line.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named = line
    .toLowerCase()
    .match(
      /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/,
    );
  if (named) {
    const month = MONTH_NAMES.indexOf(named[1] ?? "") + 1;
    return `${named[2]}-${String(month).padStart(2, "0")}-01`;
  }
  return null;
}

/**
 * Append a practice-change bullet to the log, following its existing
 * shape: under today's date heading if one exists, else a new date
 * section placed at the top of a newest-first log or the end of an
 * oldest-first one.
 */
export function appendPracticeChange(
  raw: string,
  date: string,
  noteTitle: string,
  line: string,
): string {
  const bullet = `- [[${noteTitle}]]: ${line.trim()}`;
  if (!raw.trim()) return `# Practice changes\n\n## ${date}\n\n${bullet}\n`;
  const lines = raw.replace(/\s+$/, "").split(/\r?\n/);
  const headingIdx = lines
    .map((l, i) => (/^#{1,3}\s+/.test(l) ? i : -1))
    .filter((i) => i >= 0);
  const todayIdx = headingIdx.find(
    (i) => headingDate(lines[i] ?? "") === date,
  );
  if (todayIdx !== undefined) {
    const next = headingIdx.find((i) => i > todayIdx) ?? lines.length;
    const section = lines.slice(todayIdx, next);
    while (section.length && !(section[section.length - 1] ?? "").trim())
      section.pop();
    return [
      ...lines.slice(0, todayIdx),
      ...section,
      bullet,
      "",
      ...lines.slice(next),
    ]
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\s+$/, "\n");
  }
  const dated = headingIdx
    .map((i) => ({ i, date: headingDate(lines[i] ?? "") }))
    .filter((h): h is { i: number; date: string } => h.date !== null);
  const first = dated[0];
  const last = dated[dated.length - 1];
  const newestFirst = Boolean(first && last && first.date > last.date);
  const section = [`## ${date}`, "", bullet, ""];
  if (newestFirst && first) {
    return [
      ...lines.slice(0, first.i),
      ...section,
      ...lines.slice(first.i),
    ].join("\n").replace(/\s+$/, "\n");
  }
  return [...lines, "", ...section].join("\n").replace(/\s+$/, "\n");
}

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

interface ContentsFile {
  content: string;
  encoding: string;
  sha: string;
  path: string;
}

/* ---------- whole-vault index ---------- */

/**
 * One clinical note as the tree knows it, before its body is loaded.
 * Title/path search works from this alone; the body lazy-loads on expand
 * and progressively in the background for full-text search.
 */
export interface VaultEntry {
  path: string;
  /** Filename without .md — the Obsidian note title. */
  title: string;
  /** condition, presentation, investigation, treatment, or another folder. */
  noteType: string;
  /** clinical/<type>/<specialty>/… folder, "" for notes at the type root. */
  folderSpecialty: string;
  sha: string;
  size: number;
}

export function parseVaultPath(path: string): {
  title: string;
  noteType: string;
  folderSpecialty: string;
} {
  const parts = path.split("/");
  const file = parts[parts.length - 1] ?? path;
  const title = file.replace(/\.md$/i, "");
  // clinical/<type>/[<specialty>/…]<title>.md — a loose file directly
  // under clinical/ has no type folder; its filename is not a type.
  if (parts.length <= 2) return { title, noteType: "other", folderSpecialty: "" };
  const noteType = parts[1] ?? "other";
  const folderSpecialty = parts.length > 3 ? (parts[2] ?? "") : "";
  return { title, noteType, folderSpecialty };
}

interface TreeItem {
  path: string;
  type: string;
  sha: string;
  size?: number;
}
interface TreeResponse {
  sha: string;
  tree: TreeItem[];
  truncated: boolean;
}

export interface VaultTreeResult {
  entries: VaultEntry[];
  /** Every image file in the repo, for vault-wide image resolution. */
  assets: VaultAsset[];
  /** Every file in the repo, for the Files folder tree. */
  files: RepoFile[];
  etag: string | null;
  /** True when GitHub answered 304: the cached tree is still current. */
  notModified: boolean;
}

/** One file anywhere in the repo, as the tree knows it. */
export interface RepoFile {
  path: string;
  sha: string;
  size: number;
}

function repoFiles(items: TreeItem[], prefix: string): RepoFile[] {
  const files: RepoFile[] = [];
  for (const item of items) {
    if (item.type !== "blob") continue;
    files.push({
      path: prefix ? `${prefix}/${item.path}` : item.path,
      sha: item.sha,
      size: item.size ?? 0,
    });
  }
  return files;
}

function clinicalEntries(items: TreeItem[], prefix: string): VaultEntry[] {
  const entries: VaultEntry[] = [];
  for (const item of items) {
    if (item.type !== "blob") continue;
    const path = prefix ? `${prefix}/${item.path}` : item.path;
    if (!path.startsWith(`${GH_CLINICAL_DIR}/`)) continue;
    if (!/\.md$/i.test(path)) continue;
    const { title, noteType, folderSpecialty } = parseVaultPath(path);
    if (!title) continue;
    entries.push({
      path,
      title,
      noteType,
      folderSpecialty,
      sha: item.sha,
      size: item.size ?? 0,
    });
  }
  return entries;
}

function imageAssets(items: TreeItem[], prefix: string): VaultAsset[] {
  const assets: VaultAsset[] = [];
  for (const item of items) {
    if (item.type !== "blob") continue;
    const path = prefix ? `${prefix}/${item.path}` : item.path;
    if (!IMAGE_FILE_RE.test(path)) continue;
    // Dot-folders (.trash, .github, .obsidian) never resolve in notes:
    // a trashed image must not keep rendering as if it were live.
    if (path.split("/").slice(0, -1).some((part) => part.startsWith(".")))
      continue;
    assets.push({ path, sha: item.sha, size: item.size ?? 0 });
  }
  return assets;
}

/**
 * Index every markdown note under clinical/, every image file in the
 * repo (so bare-filename image references resolve vault-wide the way
 * Obsidian resolves them) and every repo file (the Files folder tree),
 * with one recursive Git Trees request.
 * Pass the cached ETag to make it a conditional request (304 = unchanged,
 * free against the rate limit). If GitHub truncates the recursive tree
 * (very large repos), fall back to walking folder subtrees, recursing
 * further wherever a subtree is itself truncated.
 */
export async function fetchVaultTree(
  conn: GithubConnection,
  etag: string | null,
): Promise<VaultTreeResult> {
  const result = await ghRaw<TreeResponse>(
    conn.token,
    `/repos/${GH_REPO}/git/trees/${encodeURIComponent(conn.baseBranch)}?recursive=1`,
    { etag },
  );
  if (result.status === 304 || !result.data) {
    return { entries: [], assets: [], files: [], etag: result.etag ?? etag, notModified: true };
  }
  if (!result.data.truncated) {
    const entries = clinicalEntries(result.data.tree, "");
    const assets = imageAssets(result.data.tree, "");
    const files = repoFiles(result.data.tree, "");
    entries.sort((a, b) => a.path.localeCompare(b.path));
    assets.sort((a, b) => a.path.localeCompare(b.path));
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { entries, assets, files, etag: result.etag, notModified: false };
  }
  // Truncated: walk the repo folder by folder. Each queued subtree is
  // fetched recursively; one that is still truncated is opened a level
  // at a time instead, so notes and images both stay complete.
  const entries: VaultEntry[] = [];
  const assets: VaultAsset[] = [];
  const files: RepoFile[] = [];
  const collect = (items: TreeItem[], prefix: string) => {
    entries.push(...clinicalEntries(items, prefix));
    assets.push(...imageAssets(items, prefix));
    files.push(...repoFiles(items, prefix));
  };
  const top = await gh<TreeResponse>(
    conn.token,
    `/repos/${GH_REPO}/git/trees/${encodeURIComponent(conn.baseBranch)}`,
  );
  collect(top.tree.filter((item) => item.type === "blob"), "");
  const queue = top.tree
    .filter((item) => item.type === "tree")
    .map((item) => ({ sha: item.sha, prefix: item.path }));
  while (queue.length) {
    const folder = queue.shift();
    if (!folder) break;
    const sub = await gh<TreeResponse>(
      conn.token,
      `/repos/${GH_REPO}/git/trees/${folder.sha}?recursive=1`,
    );
    if (!sub.truncated) {
      collect(sub.tree, folder.prefix);
      continue;
    }
    const level = await gh<TreeResponse>(
      conn.token,
      `/repos/${GH_REPO}/git/trees/${folder.sha}`,
    );
    collect(level.tree.filter((item) => item.type === "blob"), folder.prefix);
    for (const child of level.tree.filter((item) => item.type === "tree"))
      queue.push({ sha: child.sha, prefix: `${folder.prefix}/${child.path}` });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  assets.sort((a, b) => a.path.localeCompare(b.path));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { entries, assets, files, etag: result.etag, notModified: false };
}

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
};

/**
 * Fetch one repo image's bytes via the Contents API (raw media type,
 * token-authenticated — the repo is private, so there is no public URL
 * to hot-load). Rendered from an object URL by the caller.
 */
export async function fetchVaultImage(
  conn: GithubConnection,
  asset: VaultAsset,
): Promise<Blob> {
  const blob = await ghBlob(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(asset.path)}?ref=${encodeURIComponent(conn.baseBranch)}`,
  );
  if (blob.type.startsWith("image/")) return blob;
  const ext = asset.path.split(".").pop()?.toLowerCase() ?? "";
  const mime = IMAGE_MIME[ext];
  return mime ? new Blob([blob], { type: mime }) : blob;
}

export function liveNoteFromRaw(
  path: string,
  sha: string,
  raw: string,
): LiveNote {
  const { fields, lists, body } = parseFrontmatter(raw);
  const parsed = parseVaultPath(path);
  const title = fields.title || parsed.title;
  return {
    title,
    slug: fields.id || slugify(parsed.title),
    repoPath: path,
    noteType: parsed.noteType,
    folderSpecialty: parsed.folderSpecialty,
    specialty: fields.specialty || parsed.folderSpecialty,
    volatility: fields.volatility || "",
    depth: fields.depth || "",
    status: fields.status || "",
    reviewDue: nullableDate(fields.review_due) ?? "",
    evidenceLastChecked: nullableDate(fields.evidence_last_checked),
    evidenceSources: lists.evidence_sources ?? [],
    aliases:
      lists.aliases ??
      lists.alias ??
      (fields.aliases
        ? fields.aliases.split(",").map((a) => a.trim()).filter(Boolean)
        : []),
    body: body.trim(),
    raw,
    sha,
  };
}

/**
 * Load one note body by blob SHA from the tree. Blobs are immutable, so a
 * cached body whose SHA still matches the tree never needs refetching.
 */
export async function fetchVaultNote(
  conn: GithubConnection,
  entry: VaultEntry,
): Promise<LiveNote> {
  const blob = await gh<{ content: string; encoding: string; sha: string }>(
    conn.token,
    `/repos/${GH_REPO}/git/blobs/${entry.sha}`,
  );
  const raw =
    blob.encoding === "base64" ? decodeBase64Utf8(blob.content) : blob.content;
  return liveNoteFromRaw(entry.path, entry.sha, raw);
}

/* ---------- batched body fetch (GraphQL) ---------- */

/**
 * Indexing batch shape: at most 50 blobs and ~512KB of note text per
 * GraphQL request, so a cold 482-note index is ~10 requests instead of
 * 482 blob requests, and a 12-file change is one. A single note over
 * 256KB goes through the REST blob path instead: GraphQL `Blob.text`
 * can come back truncated for large blobs, and one huge note should
 * not hold a whole batch hostage. Priority order is preserved.
 */
export const INDEX_BATCH_MAX_ENTRIES = 50;
export const INDEX_BATCH_MAX_BYTES = 512 * 1024;
export const INDEX_BATCH_MAX_NOTE_BYTES = 256 * 1024;

export function planIndexBatches(entries: VaultEntry[]): {
  batches: VaultEntry[][];
  oversize: VaultEntry[];
} {
  const batches: VaultEntry[][] = [];
  const oversize: VaultEntry[] = [];
  let current: VaultEntry[] = [];
  let currentBytes = 0;
  for (const entry of entries) {
    if (entry.size > INDEX_BATCH_MAX_NOTE_BYTES) {
      oversize.push(entry);
      continue;
    }
    if (
      current.length >= INDEX_BATCH_MAX_ENTRIES ||
      (current.length > 0 && currentBytes + entry.size > INDEX_BATCH_MAX_BYTES)
    ) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(entry);
    currentBytes += entry.size;
  }
  if (current.length) batches.push(current);
  return { batches, oversize };
}

interface GraphqlBlob {
  oid?: string;
  text?: string | null;
  isBinary?: boolean | null;
  isTruncated?: boolean | null;
  byteSize?: number | null;
}
interface GraphqlBatchResponse {
  data?: {
    repository?: Record<string, GraphqlBlob | null> | null;
  } | null;
  errors?: { message?: string; type?: string }[];
}

/**
 * Fetch many note bodies in one GraphQL request (one aliased
 * `object(oid:)` per blob). Entries GraphQL cannot return faithfully —
 * null, binary, truncated, or a byteSize that disagrees with the tree —
 * come back in `missing` for the caller to fetch over REST, so a batch
 * never silently caches a partial body. A whole-batch failure (HTTP
 * error, repository inaccessible, errors with nothing usable) throws
 * GithubError; the caller falls back to per-note REST for the rest of
 * the queue, which also covers tokens GraphQL refuses.
 */
export async function fetchVaultNotesBatch(
  conn: GithubConnection,
  entries: VaultEntry[],
): Promise<{ notes: LiveNote[]; missing: VaultEntry[] }> {
  if (!entries.length) return { notes: [], missing: [] };
  const [owner = "", name = ""] = GH_REPO.split("/");
  const variables: Record<string, string> = { owner, name };
  const aliases = entries.map((entry, i) => {
    variables[`o${i}`] = entry.sha;
    return `b${i}: object(oid: $o${i}) { ... on Blob { oid text isBinary isTruncated byteSize } }`;
  });
  const declarations = entries.map((_, i) => `$o${i}: GitObjectID!`).join(", ");
  const query = `query($owner: String!, $name: String!, ${declarations}) { repository(owner: $owner, name: $name) { ${aliases.join(" ")} } }`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${GH_API}/graphql`, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${normalizeToken(conn.token)}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    throw fetchFailure(e, "");
  } finally {
    clearTimeout(timer);
  }
  noteRateLimit(res.headers);
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep status text
    }
    throw plainError(res.status, message, res.headers);
  }
  const payload = (await res.json()) as GraphqlBatchResponse;
  const repository = payload.data?.repository;
  const notes: LiveNote[] = [];
  const missing: VaultEntry[] = [];
  entries.forEach((entry, i) => {
    const blob = repository?.[`b${i}`];
    if (
      !blob ||
      typeof blob.text !== "string" ||
      blob.isBinary ||
      blob.isTruncated ||
      (blob.oid !== undefined && blob.oid !== entry.sha) ||
      (typeof blob.byteSize === "number" && blob.byteSize !== entry.size)
    ) {
      missing.push(entry);
      return;
    }
    notes.push(liveNoteFromRaw(entry.path, entry.sha, blob.text));
  });
  if (!notes.length && payload.errors?.length) {
    const first = payload.errors[0];
    const kind: GithubErrorKind =
      first?.type === "RATE_LIMITED"
        ? "rate_limit"
        : first?.type === "FORBIDDEN"
          ? "forbidden"
          : first?.type === "NOT_FOUND"
            ? "not_found"
            : "http";
    throw new GithubError(
      `GitHub GraphQL batch failed${first?.message ? `: ${first.message}` : ""}.`,
      kind,
    );
  }
  if (!repository && !notes.length)
    throw new GithubError(
      "GitHub GraphQL batch returned no repository data.",
      "http",
    );
  return { notes, missing };
}

export interface CreatedLink {
  number: number;
  url: string;
}

/* ---------- uncertainty inbox (GitHub Issues) ---------- */

/**
 * The Inbox is GitHub Issues with one of these labels. Issues are the
 * source of truth: the panel keeps no copy beyond the offline outbox
 * queue for captures made while disconnected.
 */
export type InboxKind = "uncertainty" | "lookup-later" | "search-miss";
export const INBOX_KINDS: InboxKind[] = ["uncertainty", "lookup-later", "search-miss"];
export const PRIORITY_LABEL = "priority-high";

export interface CaptureDraft {
  kind: InboxKind;
  question: string;
  context?: string;
  priorityHigh?: boolean;
  noteTitle?: string | null;
  notePath?: string | null;
  specialty?: string | null;
}

export interface InboxIssue {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  stateReason: string | null;
  labels: string[];
  kind: InboxKind;
  priorityHigh: boolean;
  specialty: string | null;
  comments: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  url: string;
  linkedNotePath: string | null;
  linkedNoteTitle: string | null;
}

export interface IssueComment {
  id: number;
  body: string;
  createdAt: string;
  url: string;
  author: string;
}

interface LabelDef {
  name: string;
  color: string;
  description: string;
}

const LABEL_DEFS: Record<string, LabelDef> = {
  uncertainty: {
    name: "uncertainty",
    color: "d97a16",
    description: "Clinical uncertainty captured in the Clinical Notes panel",
  },
  "lookup-later": {
    name: "lookup-later",
    color: "2f7fc4",
    description: "Look this up later (Clinical Notes panel)",
  },
  "search-miss": {
    name: "search-miss",
    color: "8a5fc0",
    description: "Lookup search with no matching note — breadth signal",
  },
  [PRIORITY_LABEL]: {
    name: PRIORITY_LABEL,
    color: "d64545",
    description: "Affects a decision this week",
  },
  "evidence-flag": {
    name: "evidence-flag",
    color: "c98a12",
    description: "Possible evidence update accepted in the Clinical Notes panel",
  },
  "needs-update": {
    name: "needs-update",
    color: "b7791f",
    description: "Note marked as needing an update during review",
  },
};

export function specialtyLabel(specialty: string | null | undefined): string | null {
  const slug = slugify(specialty ?? "");
  return slug ? `specialty:${slug}` : null;
}

function labelDef(name: string): LabelDef {
  return (
    LABEL_DEFS[name] ?? {
      name,
      color: "6b7178",
      description: name.startsWith("specialty:")
        ? `Specialty: ${name.slice("specialty:".length)}`
        : "Clinical Notes panel",
    }
  );
}

/** Labels for a capture: kind, specialty if known, priority if set. */
export function labelsForCapture(draft: CaptureDraft): string[] {
  const labels: string[] = [draft.kind];
  const specialty = specialtyLabel(draft.specialty);
  if (specialty) labels.push(specialty);
  if (draft.priorityHigh) labels.push(PRIORITY_LABEL);
  return labels;
}

/* Labels already confirmed this session, keyed by token, so repeat
   captures don't re-POST every label. Creating an existing label is a
   422, which ensureLabels treats as success. */
const ensuredLabels = new Set<string>();

export async function ensureLabels(
  conn: GithubConnection,
  names: string[],
): Promise<void> {
  const missing = [...new Set(names)].filter(
    (name) => !ensuredLabels.has(`${conn.token}:${name}`),
  );
  await Promise.all(
    missing.map(async (name) => {
      try {
        await gh(conn.token, `/repos/${GH_REPO}/labels`, {
          method: "POST",
          body: labelDef(name),
        });
      } catch (e) {
        // 422 = label already exists. Anything else (auth, rate limit,
        // network) is real and should stop the capture honestly.
        if (!(e instanceof GithubError) || e.status !== 422) throw e;
      }
      ensuredLabels.add(`${conn.token}:${name}`);
    }),
  );
}

export function inboxIssueTitle(draft: CaptureDraft): string {
  const question = draft.question.trim().replace(/\s+/g, " ");
  const title =
    draft.kind === "search-miss"
      ? `Search miss: ${question}`
      : draft.kind === "lookup-later"
        ? `Look up: ${question}`
        : question;
  return title.length > 160 ? `${title.slice(0, 159).trimEnd()}…` : title;
}

const LINKED_NOTE_MARKER =
  /<!--\s*clinical-notes:linked-note\s+path="([^"]*)"(?:\s+title="([^"]*)")?\s*-->/;

function markerAttr(value: string): string {
  return value.replace(/"/g, "&quot;");
}

/** Structured issue body: question, context, linked note, resolution bar. */
export function inboxIssueBody(draft: CaptureDraft, capturedOn: string): string {
  const lines: string[] = [];
  if (draft.kind === "search-miss") {
    lines.push("## Search miss", "");
    lines.push(
      `Lookup search for **${draft.question.trim()}** found no matching note.`,
      "",
      "This is a breadth signal: a candidate for a new note, an alias, or a rename.",
      "",
    );
  } else {
    lines.push("## Question", "", draft.question.trim(), "");
  }
  lines.push("## Context", "");
  lines.push(
    draft.context?.trim()
      ? draft.context.trim()
      : "_No context added. Add what you did meanwhile as a comment if it matters._",
    "",
  );
  lines.push("## Linked note", "");
  if (draft.notePath) {
    const url = `https://github.com/${GH_REPO}/blob/main/${encodePath(draft.notePath)}`;
    lines.push(
      `[${draft.noteTitle || draft.notePath}](${url}) · \`${draft.notePath}\``,
      "",
    );
  } else {
    lines.push("_No linked note yet. Link one when the answer lands._", "");
  }
  lines.push(
    "## What would resolve this",
    "",
    "- [ ] Answer recorded (comment, with source if there is one)",
    "- [ ] Note updated if the answer changes it, or closed as answered with no note change",
    "",
    "---",
    `Captured in the Clinical Notes panel on ${capturedOn}. De-identified — no patient details.`,
  );
  if (draft.notePath) {
    lines.push(
      `<!-- clinical-notes:linked-note path="${markerAttr(draft.notePath)}" title="${markerAttr(draft.noteTitle ?? "")}" -->`,
    );
  }
  return lines.join("\n");
}

/** Comment body when a capture is appended to a similar open issue. */
export function captureCommentBody(draft: CaptureDraft, capturedOn: string): string {
  const lines = [
    `**Added from the Clinical Notes panel (${capturedOn}):**`,
    "",
    draft.question.trim(),
  ];
  if (draft.context?.trim()) lines.push("", draft.context.trim());
  if (draft.notePath)
    lines.push("", `Linked note: \`${draft.notePath}\``);
  if (draft.priorityHigh) lines.push("", "Marked high priority on capture.");
  return lines.join("\n");
}

/** Linked note from an issue body: marker first, then the visible lines. */
export function parseLinkedNote(body: string): {
  path: string | null;
  title: string | null;
} {
  const marker = body.match(LINKED_NOTE_MARKER);
  if (marker?.[1])
    return {
      path: marker[1].replace(/&quot;/g, '"'),
      title: (marker[2] ?? "").replace(/&quot;/g, '"') || null,
    };
  const labelled = body.match(/\[([^\]]+)\]\([^)]*\)\s*·\s*`([^`]+)`/);
  if (labelled?.[2]) return { path: labelled[2], title: labelled[1] ?? null };
  const plain = body.match(/^- Note:\s*`([^`]+)`/m);
  if (plain?.[1]) return { path: plain[1], title: null };
  const linked = body.match(/^Linked note:\s*`([^`]+)`/m);
  if (linked?.[1]) return { path: linked[1], title: null };
  return { path: null, title: null };
}

/** Issue body for display: drop the machine-readable marker comment. */
export function displayIssueBody(body: string): string {
  return body.replace(LINKED_NOTE_MARKER, "").trim();
}

interface RawIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  state_reason?: string | null;
  labels: ({ name?: string } | string)[];
  comments: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  html_url: string;
  pull_request?: unknown;
}

function toInboxIssue(raw: RawIssue): InboxIssue | null {
  if (raw.pull_request) return null;
  const labels = raw.labels
    .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
    .filter(Boolean);
  const kind = INBOX_KINDS.find((k) => labels.includes(k));
  if (!kind) return null;
  const body = raw.body ?? "";
  const linked = parseLinkedNote(body);
  const specialty = labels.find((l) => l.startsWith("specialty:"));
  return {
    number: raw.number,
    title: raw.title,
    body,
    state: raw.state === "closed" ? "closed" : "open",
    stateReason: raw.state_reason ?? null,
    labels,
    kind,
    priorityHigh: labels.includes(PRIORITY_LABEL),
    specialty: specialty ? specialty.slice("specialty:".length) : null,
    comments: raw.comments ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    closedAt: raw.closed_at,
    url: raw.html_url,
    linkedNotePath: linked.path,
    linkedNoteTitle: linked.title,
  };
}

/** Priority first, then oldest first — the weekly-session agenda order. */
export function sortInboxIssues(issues: InboxIssue[]): InboxIssue[] {
  return issues.slice().sort((a, b) => {
    if (a.state !== b.state) return a.state === "open" ? -1 : 1;
    if (a.state === "closed")
      return (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt);
    if (a.priorityHigh !== b.priorityHigh) return a.priorityHigh ? -1 : 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

const SIMILAR_STOPWORDS = new Set([
  "the", "a", "an", "of", "in", "on", "for", "to", "and", "or", "is", "are",
  "with", "what", "when", "how", "should", "does", "do", "search", "miss",
  "look", "up", "uncertainty",
]);

function similarTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[’]/g, "'")
      .split(/[^a-z0-9']+/)
      .map((t) => t.replace(/^'+|'+$/g, ""))
      .filter((t) => t.length > 2 && !SIMILAR_STOPWORDS.has(t)),
  );
}

/**
 * Open issues whose titles look like the same question, for the capture
 * duplicate hint. Token overlap against the smaller title, so a short
 * question still matches a longer existing title.
 */
export function similarOpenIssues(
  question: string,
  issues: InboxIssue[],
  limit = 3,
): InboxIssue[] {
  const mine = similarTokens(question);
  if (mine.size === 0) return [];
  const scored: { issue: InboxIssue; score: number }[] = [];
  for (const issue of issues) {
    if (issue.state !== "open") continue;
    const theirs = similarTokens(issue.title);
    if (theirs.size === 0) continue;
    let overlap = 0;
    for (const token of mine) if (theirs.has(token)) overlap++;
    const score = overlap / Math.min(mine.size, theirs.size);
    if (overlap >= 2 && score >= 0.5) scored.push({ issue, score });
    else if (mine.size === 1 && overlap === 1) scored.push({ issue, score: 0.5 });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.issue.createdAt.localeCompare(b.issue.createdAt))
    .slice(0, limit)
    .map((s) => s.issue);
}

export async function createIssue(
  conn: GithubConnection,
  title: string,
  body: string,
  labels?: string[],
): Promise<CreatedLink> {
  if (labels?.length) await ensureLabels(conn, labels);
  const issue = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/issues`,
    { method: "POST", body: { title, body, ...(labels?.length ? { labels } : {}) } },
  );
  return { number: issue.number, url: issue.html_url };
}

/** Capture straight to GitHub: labels ensured, structured body, title from the question. */
export async function createInboxIssue(
  conn: GithubConnection,
  draft: CaptureDraft,
): Promise<CreatedLink> {
  return createIssue(
    conn,
    inboxIssueTitle(draft),
    inboxIssueBody(draft, todayLocal()),
    labelsForCapture(draft),
  );
}

/**
 * All inbox issues (open and closed), one labelled query per kind —
 * GitHub's labels parameter is AND, so a single query cannot ask for
 * "any of these". Pull requests are excluded.
 */
export async function listInboxIssues(
  conn: GithubConnection,
): Promise<InboxIssue[]> {
  const perKind = await Promise.all(
    INBOX_KINDS.map(async (kind) => {
      const found: RawIssue[] = [];
      for (let page = 1; page <= 5; page++) {
        const batch = await gh<RawIssue[]>(
          conn.token,
          `/repos/${GH_REPO}/issues?state=all&labels=${encodeURIComponent(kind)}&per_page=100&page=${page}&sort=created&direction=asc`,
        );
        found.push(...batch);
        if (batch.length < 100) break;
      }
      return found;
    }),
  );
  const byNumber = new Map<number, InboxIssue>();
  for (const raw of perKind.flat()) {
    const issue = toInboxIssue(raw);
    if (issue && !byNumber.has(issue.number)) byNumber.set(issue.number, issue);
  }
  return sortInboxIssues([...byNumber.values()]);
}

export async function listIssueComments(
  conn: GithubConnection,
  issueNumber: number,
): Promise<IssueComment[]> {
  const raw = await gh<
    {
      id: number;
      body: string | null;
      created_at: string;
      html_url: string;
      user?: { login?: string } | null;
    }[]
  >(
    conn.token,
    `/repos/${GH_REPO}/issues/${issueNumber}/comments?per_page=100`,
  );
  return raw.map((c) => ({
    id: c.id,
    body: c.body ?? "",
    createdAt: c.created_at,
    url: c.html_url,
    author: c.user?.login ?? "",
  }));
}

export async function addIssueComment(
  conn: GithubConnection,
  issueNumber: number,
  body: string,
): Promise<IssueComment> {
  const raw = await gh<{
    id: number;
    body: string | null;
    created_at: string;
    html_url: string;
    user?: { login?: string } | null;
  }>(conn.token, `/repos/${GH_REPO}/issues/${issueNumber}/comments`, {
    method: "POST",
    body: { body },
  });
  return {
    id: raw.id,
    body: raw.body ?? body,
    createdAt: raw.created_at,
    url: raw.html_url,
    author: raw.user?.login ?? "",
  };
}

/** Close as completed (answered), optionally adding the priority label first. */
export async function closeIssue(
  conn: GithubConnection,
  issueNumber: number,
): Promise<void> {
  await gh(conn.token, `/repos/${GH_REPO}/issues/${issueNumber}`, {
    method: "PATCH",
    body: { state: "closed", state_reason: "completed" },
  });
}

export async function reopenIssue(
  conn: GithubConnection,
  issueNumber: number,
): Promise<void> {
  await gh(conn.token, `/repos/${GH_REPO}/issues/${issueNumber}`, {
    method: "PATCH",
    body: { state: "open" },
  });
}

/** Add labels to an existing issue (e.g. priority-high on append). */
export async function addIssueLabels(
  conn: GithubConnection,
  issueNumber: number,
  labels: string[],
): Promise<void> {
  if (!labels.length) return;
  await ensureLabels(conn, labels);
  await gh(conn.token, `/repos/${GH_REPO}/issues/${issueNumber}/labels`, {
    method: "POST",
    body: { labels },
  });
}

/** Create a panel branch from the base branch; same-day repeats get a timed suffix. */
async function createPanelBranch(
  conn: GithubConnection,
  baseBranchName: string,
): Promise<string> {
  const ref = await gh<{ object: { sha: string } }>(
    conn.token,
    `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
  );
  try {
    await gh(conn.token, `/repos/${GH_REPO}/git/refs`, {
      method: "POST",
      body: { ref: `refs/heads/${baseBranchName}`, sha: ref.object.sha },
    });
    return baseBranchName;
  } catch (e) {
    if (!(e instanceof GithubError) || e.status !== 422) throw e;
    const suffix = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
    const branch = `${baseBranchName}-${suffix}`;
    await gh(conn.token, `/repos/${GH_REPO}/git/refs`, {
      method: "POST",
      body: { ref: `refs/heads/${branch}`, sha: ref.object.sha },
    });
    return branch;
  }
}

/** Fetch one repo file's raw text + blob SHA from a branch (default: base). */
export async function fetchRepoFile(
  conn: GithubConnection,
  path: string,
  ref?: string,
): Promise<{ raw: string; sha: string }> {
  const file = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref ?? conn.baseBranch)}`,
  );
  return { raw: decodeBase64Utf8(file.content), sha: file.sha };
}

export interface NoteSnapshot {
  raw: string;
  /** Base-branch version at snapshot time (the merge ancestor). */
  mainRaw: string;
  /** Blob SHA of the note file the snapshot text came from. */
  blobSha: string;
  /** Head commit SHA of the base branch when the snapshot was taken. */
  baseCommitSha: string;
  /** Blob SHA of the note file on the base branch at snapshot time. */
  mainBlobSha: string;
  /**
   * When an update PR for this note is already open, the snapshot is
   * that PR's version (so a follow-up edit builds on it, Phase 3) and
   * these name its branch; otherwise null and raw is the base version.
   */
  branch: string | null;
  prNumber: number | null;
  prUrl: string | null;
}

/* ---------- panel pull requests (editor Phase 3) ---------- */

export interface PanelPullRequest {
  number: number;
  url: string;
  branch: string;
  body: string;
  updatedAt: string;
}

export interface PullRequestState {
  number: number;
  url: string;
  state: string;
  merged: boolean;
  mergeable: boolean | null;
  mergeableState: string | null;
  branch: string;
  body: string;
}

/** Branch for a note edit session; follow-ups reuse the open PR's. */
export function panelEditBranch(slug: string, date: string): string {
  return `panel/edit-${slug}-${date}`;
}

function panelBranchPattern(slug: string): RegExp {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // panel/edit-… is current; panel/update-… is the pre-Phase-3 name,
  // still recognised so an older open PR is reused, not duplicated.
  return new RegExp(`^panel/(?:edit|update)-${escaped}-\\d{4}-\\d{2}-\\d{2}`);
}

interface RawPull {
  number: number;
  html_url: string;
  body?: string | null;
  updated_at?: string;
  head?: { ref?: string; repo?: { full_name?: string } | null } | null;
}

/**
 * Open panel update PRs for one note, newest first. Matched by branch
 * name, and by the note path in the PR body when present (two notes
 * can share a title slug in different folders).
 */
export async function listOpenPanelPullRequests(
  conn: GithubConnection,
  slug: string,
  repoPath?: string,
): Promise<PanelPullRequest[]> {
  const pattern = panelBranchPattern(slug);
  const found: PanelPullRequest[] = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<RawPull[]>(
      conn.token,
      `/repos/${GH_REPO}/pulls?state=open&per_page=100&page=${page}`,
    );
    for (const pr of batch) {
      const branch = pr.head?.ref ?? "";
      if (!pattern.test(branch)) continue;
      if (pr.head?.repo?.full_name && pr.head.repo.full_name !== GH_REPO)
        continue;
      const body = pr.body ?? "";
      if (repoPath && body && !body.includes(repoPath)) continue;
      found.push({
        number: pr.number,
        url: pr.html_url,
        branch,
        body,
        updatedAt: pr.updated_at ?? "",
      });
    }
    if (batch.length < 100) break;
  }
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function fetchPullRequest(
  conn: GithubConnection,
  number: number,
): Promise<PullRequestState> {
  const pr = await gh<{
    number: number;
    html_url: string;
    state: string;
    merged?: boolean;
    mergeable?: boolean | null;
    mergeable_state?: string | null;
    body?: string | null;
    head?: { ref?: string } | null;
  }>(conn.token, `/repos/${GH_REPO}/pulls/${number}`);
  return {
    number: pr.number,
    url: pr.html_url,
    state: pr.state,
    merged: pr.merged === true,
    mergeable: pr.mergeable ?? null,
    mergeableState: pr.mergeable_state ?? null,
    branch: pr.head?.ref ?? "",
    body: pr.body ?? "",
  };
}

/** Head commit SHA of a branch, or null when the branch does not exist. */
async function fetchBranchHead(
  conn: GithubConnection,
  branch: string,
): Promise<string | null> {
  try {
    const ref = await gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${branch
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`,
    );
    return ref.object.sha;
  } catch (e) {
    if (e instanceof GithubError && e.status === 404) return null;
    throw e;
  }
}

/**
 * Open-for-edit snapshot (editor Phase 1, branch-aware in Phase 3):
 * the note plus the SHAs a draft records as its base. When an update
 * PR for the note is already open, the snapshot is the PR branch's
 * version so follow-up edits build on it and save back to the same
 * PR; the base-branch blob SHA is still recorded so a change to the
 * note on the base branch stops the save instead of overwriting it.
 * Read-only. PR discovery failing never blocks editing the base
 * version — the save path re-checks and stops there if needed.
 */
export async function fetchNoteSnapshot(
  conn: GithubConnection,
  path: string,
  slug?: string,
): Promise<NoteSnapshot> {
  const [file, ref] = await Promise.all([
    fetchRepoFile(conn, path),
    gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
    ),
  ]);
  const base: NoteSnapshot = {
    raw: file.raw,
    mainRaw: file.raw,
    blobSha: file.sha,
    baseCommitSha: ref.object.sha,
    mainBlobSha: file.sha,
    branch: null,
    prNumber: null,
    prUrl: null,
  };
  if (!slug) return base;
  let open: PanelPullRequest[] = [];
  try {
    open = await listOpenPanelPullRequests(conn, slug, path);
  } catch {
    return base;
  }
  const pr = open[0];
  if (!pr) return base;
  const branchFile = await fetchRepoFile(conn, path, pr.branch);
  return {
    ...base,
    raw: branchFile.raw,
    blobSha: branchFile.sha,
    branch: pr.branch,
    prNumber: pr.number,
    prUrl: pr.url,
  };
}

/**
 * Done: branch panel/review-<slug>-<date> from the base branch, update the
 * note's frontmatter via the Contents API, then open a pull request.
 */
export async function createReviewPullRequest(
  conn: GithubConnection,
  note: { title: string; slug: string; repoPath: string },
  evidenceLastChecked: string,
  reviewDue: string,
): Promise<CreatedLink> {
  const branch = await createPanelBranch(
    conn,
    `panel/review-${slugify(note.title) || note.slug}-${evidenceLastChecked}`,
  );

  const file = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}?ref=${encodeURIComponent(branch)}`,
  );
  const raw = decodeBase64Utf8(file.content);
  const updated = updateReviewFrontmatter(raw, evidenceLastChecked, reviewDue);
  await gh(conn.token, `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}`, {
    method: "PUT",
    body: {
      message: `Review ${note.title}: evidence checked ${evidenceLastChecked}, review due ${reviewDue}`,
      content: encodeBase64Utf8(updated),
      sha: file.sha,
      branch,
    },
  });

  const pr = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/pulls`,
    {
      method: "POST",
      body: {
        title: `Review: ${note.title} — evidence checked ${evidenceLastChecked}`,
        head: branch,
        base: conn.baseBranch,
        body: [
          `Reviewed in the Clinical Notes panel on ${evidenceLastChecked}.`,
          "",
          `- Note: \`${note.repoPath}\``,
          `- \`evidence_last_checked\` → ${evidenceLastChecked}`,
          `- \`review_due\` → ${reviewDue}`,
          "",
          "Frontmatter only; clinical content unchanged. Merge to apply.",
        ].join("\n"),
      },
    },
  );
  return { number: pr.number, url: pr.html_url };
}

/**
 * Append a reference to a note's References/Evidence section (created
 * if absent) on a branch, then open a PR. Never commits to main.
 * Returns the PR link; if the reference is already in the note,
 * returns alreadyPresent with no branch/PR created.
 */
export function appendReferenceToNote(raw: string, reference: string): { text: string; alreadyPresent: boolean } {
  const doi = reference.match(/10\.\d{4,9}\/[^\s)\]}>"']+/)?.[0];
  if (doi && raw.includes(doi)) return { text: raw, alreadyPresent: true };
  // Web-guideline references carry no DOI: the link target is the identity.
  const link = reference.match(/\]\((https?:\/\/[^)\s]+)\)/)?.[1];
  if (link && raw.includes(link)) return { text: raw, alreadyPresent: true };
  const heading = raw.match(/^#{1,3}\s+(References|Evidence|Reference|Bibliography)\s*$/im);
  if (heading && heading.index !== undefined) {
    const insertAt = heading.index + heading[0].length;
    const after = raw.slice(insertAt);
    const nextHeading = after.search(/\n#{1,3}\s+/);
    const sectionEnd = nextHeading === -1 ? raw.length : insertAt + nextHeading;
    const before = raw.slice(0, sectionEnd).replace(/\s+$/, "");
    const rest = raw.slice(sectionEnd);
    return { text: `${before}\n${reference}\n${rest.startsWith("\n") ? rest : `\n${rest}`}`, alreadyPresent: false };
  }
  const trimmed = raw.replace(/\s+$/, "");
  return { text: `${trimmed}\n\n## References\n\n${reference}\n`, alreadyPresent: false };
}

/** Append many references at once (citation basket), skipping any
 *  already in the note. Counts what was added vs skipped. */
export function appendReferencesToNote(
  raw: string,
  references: string[],
): { text: string; added: number; skipped: number } {
  let text = raw;
  let added = 0;
  let skipped = 0;
  for (const reference of references) {
    const next = appendReferenceToNote(text, reference);
    if (next.alreadyPresent) skipped++;
    else {
      text = next.text;
      added++;
    }
  }
  return { text, added, skipped };
}

export async function createCitePullRequest(
  conn: GithubConnection,
  note: { title: string; slug: string; repoPath: string },
  reference: string | string[],
  citationTitle: string,
): Promise<CreatedLink & { alreadyPresent?: boolean; added?: number; skipped?: number }> {
  // Read current file first: duplicate check before creating a branch.
  const current = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}?ref=${encodeURIComponent(conn.baseBranch)}`,
  );
  const raw = decodeBase64Utf8(current.content);
  const references = Array.isArray(reference) ? reference : [reference];
  const { text: updated, added, skipped } = appendReferencesToNote(raw, references);
  if (added === 0)
    return { number: 0, url: "", alreadyPresent: true, added: 0, skipped };

  const date = todayLocal();
  const branch = await createPanelBranch(
    conn,
    `panel/cite-${slugify(note.title) || note.slug}-${date}`,
  );
  const file = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}?ref=${encodeURIComponent(branch)}`,
  );
  await gh(conn.token, `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}`, {
    method: "PUT",
    body: {
      message: `Cite in ${note.title}: ${citationTitle.slice(0, 120)}`,
      content: encodeBase64Utf8(updated),
      sha: file.sha,
      branch,
    },
  });
  const pr = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/pulls`,
    {
      method: "POST",
      body: {
        title: `Cite: ${note.title} — ${citationTitle.slice(0, 100)}`,
        head: branch,
        base: conn.baseBranch,
        body: [
          `Reference added from the Clinical Notes Evidence search on ${date}.`,
          "",
          `- Note: \`${note.repoPath}\``,
          "",
          references.join("\n"),
          ...(skipped > 0
            ? ["", `${skipped} reference(s) already in the note were skipped.`]
            : []),
          "",
          "Merge to apply; edit or close if not wanted.",
        ].join("\n"),
      },
    },
  );
  return { number: pr.number, url: pr.html_url, added, skipped };
}

/* ---------- review-loop update PR: safe atomic commit (Phase 3) ---------- */

/**
 * A named stop: nothing was submitted and the caller's draft/queue row
 * must be kept. Raised when saving would silently overwrite someone
 * else's version and no safe merge can be offered.
 */
export class UpdateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpdateConflictError";
  }
}

/**
 * The note changed underneath the edit (Phase 4): nothing was
 * submitted, the draft/queue row is kept, and the caller shows the
 * three-way merge in `merge` — clean merges and conflict choices are
 * reviewed before the normal atomic commit runs again.
 */
export class UpdateMergeNeededError extends UpdateConflictError {
  readonly merge: MergeContext;
  constructor(message: string, merge: MergeContext) {
    super(message);
    this.name = "UpdateMergeNeededError";
    this.merge = merge;
  }
}

/** The branch moved between the pre-commit check and the ref update. */
class RefRejectedError extends Error {}

export interface UpdateSnapshotBase {
  /** Base-branch head when editing opened. */
  baseCommitSha?: string | null;
  /** Blob SHA of the version editing started from (base or PR branch). */
  blobSha?: string | null;
  /** Blob SHA of the note on the base branch when editing opened. */
  mainBlobSha?: string | null;
  /** PR branch the snapshot came from, when editing an open PR. */
  branch?: string | null;
}

export interface UpdatePullRequestInput {
  note: { title: string; slug: string; repoPath: string };
  outcome: "updated" | "no-change";
  /** Edited body (frontmatter stripped); null keeps the current body. */
  editedBody: string | null;
  /** Body the edit started from; a mismatch on submit needs a merge. */
  baseBody: string | null;
  /** Full snapshot text editing started from (merge base), when known. */
  baseRaw?: string | null;
  /** Base-branch text when editing opened (merge ancestor for PR edits). */
  ancestorRaw?: string | null;
  /** Merged property values that must survive the rebuild exactly. */
  frontmatterOverrides?: FrontmatterOverrides | null;
  /** This save is a reviewed three-way merge with a newer version. */
  combinedWithNewer?: boolean;
  /** Exact reviewed note text (malformed-frontmatter merge): commit
   *  this verbatim instead of rebuilding body + properties. */
  exactNoteText?: string | null;
  /** Snapshot the edit started from, for the pre-commit check. */
  baseSnapshot?: UpdateSnapshotBase | null;
  references: string[];
  /** Cited source labels merged into evidence_sources. */
  evidenceSourceAdditions: string[];
  practiceChange: string;
  checkedDate: string;
  reviewDue: string;
  volatility: string;
  depth: string;
  specialty: string;
  setActive: boolean;
  /**
   * New image files to land in the same commit as the note (Phase 5
   * fills this from the picker; the slot is wired now so images can
   * never arrive in a separate commit from the note referencing them).
   */
  pendingImages?: { path: string; contentBase64: string }[];
}

export interface UpdatePullRequestResult extends CreatedLink {
  branch: string;
  addedRefs: number;
  skippedRefs: number;
  logUpdated: boolean;
  logError: string | null;
  frontmatterChanges: FrontmatterChange[];
  /** The commit landed on an already-open PR instead of opening one. */
  reusedPr: boolean;
  /** The base branch moved while editing, but this note had not. */
  baseMoved: boolean;
  /** GitHub's merge check after saving; null when still computing. */
  mergeable: boolean | null;
  mergeableState: string | null;
  commitSha: string;
  /** Everything was already in the open PR; no new commit was made. */
  alreadyInPr: boolean;
}

/**
 * The exact note text this update proposes on a given base version:
 * edited body, references, frontmatter choices, then any merged
 * property overrides. Shared by the commit path and the merge's
 * "mine" side, so what is merged is what would have been committed.
 */
export function buildProposedNote(
  raw: string,
  input: UpdatePullRequestInput,
): BuiltNoteUpdate {
  if (input.exactNoteText != null) {
    return {
      text: input.exactNoteText,
      addedRefs: 0,
      skippedRefs: 0,
      frontmatterChanges: [],
    };
  }
  const parsed = parseFrontmatter(raw);
  const built = buildUpdatedNote(raw, {
    editedBody: input.outcome === "updated" ? input.editedBody : null,
    references: input.outcome === "updated" ? input.references : [],
    frontmatter: {
      id: parsed.fields.id || slugify(input.note.title) || input.note.slug,
      specialty: parsed.fields.specialty || input.specialty || undefined,
      depth: input.depth || undefined,
      volatility: input.volatility || undefined,
      status: input.setActive ? "active" : null,
      evidenceSources: mergeEvidenceSources(
        parsed.lists.evidence_sources ?? [],
        input.outcome === "updated" ? input.evidenceSourceAdditions : [],
      ),
      evidenceLastChecked: input.checkedDate,
      reviewDue: input.reviewDue,
    },
  });
  if (!input.frontmatterOverrides) return built;
  return {
    ...built,
    text: applyFrontmatterOverrides(built.text, input.frontmatterOverrides),
  };
}

function lineChangeCounts(
  before: string,
  after: string,
): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const change of diffLines(before, after)) {
    if (!change.added && !change.removed) continue;
    const lines = change.value.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    if (change.added) added += lines.length;
    else removed += lines.length;
  }
  return { added, removed };
}

/**
 * One atomic commit via the Git Data API: blobs → tree (based on the
 * parent commit's tree) → commit → ref. A new branch is created
 * pointing at the finished commit, an existing branch is advanced
 * with force:false — never the base branch, never a force push, and
 * a failure part-way leaves no half-written files behind.
 * Entries may add content, reuse an existing blob SHA (rename/move/
 * duplicate), or delete a path (sha: null, no content).
 */
export interface AtomicTreeEntry {
  path: string;
  sha?: string | null;
  contentBase64?: string;
}

async function atomicCommitEntries(
  conn: GithubConnection,
  opts: {
    branch: string;
    branchExists: boolean;
    parentSha: string;
    entries: AtomicTreeEntry[];
    message: string;
  },
): Promise<string> {
  if (opts.branch === conn.baseBranch)
    throw new Error("Refusing to commit directly to the base branch.");
  const blobs = await Promise.all(
    opts.entries.map((entry) =>
      entry.contentBase64 !== undefined
        ? gh<{ sha: string }>(conn.token, `/repos/${GH_REPO}/git/blobs`, {
            method: "POST",
            body: { content: entry.contentBase64, encoding: "base64" },
          })
        : Promise.resolve(null),
    ),
  );
  const parent = await gh<{ sha: string; tree: { sha: string } }>(
    conn.token,
    `/repos/${GH_REPO}/git/commits/${opts.parentSha}`,
  );
  const tree = await gh<{ sha: string }>(
    conn.token,
    `/repos/${GH_REPO}/git/trees`,
    {
      method: "POST",
      body: {
        base_tree: parent.tree.sha,
        tree: opts.entries.map((entry, i) => ({
          path: entry.path,
          mode: "100644",
          type: "blob",
          sha:
            entry.contentBase64 !== undefined
              ? (blobs[i]?.sha ?? null)
              : (entry.sha ?? null),
        })),
      },
    },
  );
  const commit = await gh<{ sha: string }>(
    conn.token,
    `/repos/${GH_REPO}/git/commits`,
    {
      method: "POST",
      body: {
        message: opts.message,
        tree: tree.sha,
        parents: [opts.parentSha],
      },
    },
  );
  try {
    if (opts.branchExists) {
      await gh(
        conn.token,
        `/repos/${GH_REPO}/git/refs/heads/${opts.branch
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
        { method: "PATCH", body: { sha: commit.sha, force: false } },
      );
    } else {
      await gh(conn.token, `/repos/${GH_REPO}/git/refs`, {
        method: "POST",
        body: { ref: `refs/heads/${opts.branch}`, sha: commit.sha },
      });
    }
  } catch (e) {
    if (e instanceof GithubError && (e.status === 422 || e.status === 409))
      throw new RefRejectedError(e.message);
    throw e;
  }
  return commit.sha;
}

async function atomicCommit(
  conn: GithubConnection,
  opts: {
    branch: string;
    branchExists: boolean;
    parentSha: string;
    files: { path: string; contentBase64: string }[];
    message: string;
  },
): Promise<string> {
  return atomicCommitEntries(conn, {
    branch: opts.branch,
    branchExists: opts.branchExists,
    parentSha: opts.parentSha,
    entries: opts.files.map((f) => ({
      path: f.path,
      contentBase64: f.contentBase64,
    })),
    message: opts.message,
  });
}

/** Poll GitHub's merge check briefly; it computes asynchronously. */
async function pollMergeable(
  conn: GithubConnection,
  prNumber: number,
): Promise<{ mergeable: boolean | null; mergeableState: string | null }> {
  let last: { mergeable: boolean | null; mergeableState: string | null } = {
    mergeable: null,
    mergeableState: null,
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const pr = await fetchPullRequest(conn, prNumber);
      last = { mergeable: pr.mergeable, mergeableState: pr.mergeableState };
    } catch {
      return last; // the PR is confirmed; a failed check never undoes it
    }
    if (last.mergeable !== null) return last;
    if (attempt < 3)
      await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return last;
}

interface UpdateAttemptContext {
  input: UpdatePullRequestInput;
  slugPart: string;
}

async function attemptUpdatePullRequest(
  conn: GithubConnection,
  { input, slugPart }: UpdateAttemptContext,
): Promise<UpdatePullRequestResult> {
  const { note } = input;
  const snapshot = input.baseSnapshot ?? null;

  /* Pre-commit check: current base head + note, and any open PR. */
  const [mainRef, mainFile, openPrs] = await Promise.all([
    gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
    ),
    fetchRepoFile(conn, note.repoPath),
    listOpenPanelPullRequests(conn, slugPart, note.repoPath),
  ]);
  const mainSha = mainRef.object.sha;
  const baseMoved = Boolean(
    snapshot?.baseCommitSha && snapshot.baseCommitSha !== mainSha,
  );
  const expectedMainBlob =
    snapshot?.mainBlobSha ?? (snapshot?.branch ? null : snapshot?.blobSha);
  const editingBranch = Boolean(snapshot?.branch);
  let mainChanged = Boolean(
    expectedMainBlob && expectedMainBlob !== mainFile.sha,
  );
  if (
    !expectedMainBlob &&
    !editingBranch &&
    input.baseBody != null &&
    parseFrontmatter(mainFile.raw).body.trim() !== input.baseBody.trim()
  )
    mainChanged = true;
  if (
    !expectedMainBlob &&
    editingBranch &&
    input.ancestorRaw != null &&
    parseFrontmatter(mainFile.raw).body.trim() !==
      parseFrontmatter(input.ancestorRaw).body.trim()
  )
    mainChanged = true;

  /* Branch: reuse the open PR's, else panel/edit-<slug>-<date>. */
  const existingPr = openPrs[0] ?? null;
  let branch: string;
  let branchExists: boolean;
  let parentSha: string;
  if (existingPr) {
    branch = existingPr.branch;
    branchExists = true;
    const head = await fetchBranchHead(conn, branch);
    if (!head)
      throw new UpdateConflictError(
        `Stopped — the branch for open PR #${existingPr.number} no longer exists on GitHub, so nothing was submitted and your draft is kept. Close that PR on GitHub, then save again to open a fresh one.`,
      );
    parentSha = head;
  } else {
    const candidate = panelEditBranch(slugPart, input.checkedDate);
    const candidateHead = await fetchBranchHead(conn, candidate);
    if (candidateHead === null) {
      branch = candidate;
      branchExists = false;
      parentSha = mainSha;
    } else {
      // A same-day branch with no open PR: either an earlier save
      // committed but its PR creation failed (reuse it — the retry
      // below only commits what differs), or its PR was merged/closed
      // (never resurrect it; start a fresh timed branch).
      const owner = GH_REPO.split("/")[0] ?? "";
      const branchPrs = await gh<RawPull[]>(
        conn.token,
        `/repos/${GH_REPO}/pulls?state=all&per_page=10&head=${encodeURIComponent(`${owner}:${candidate}`)}`,
      );
      if (branchPrs.length > 0) {
        const suffix = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        branch = `${candidate}-${suffix}`;
        branchExists = false;
        parentSha = mainSha;
      } else {
        branch = candidate;
        branchExists = true;
        parentSha = candidateHead;
      }
    }
  }

  /* The version being saved over: the PR branch's when reusing (its
     frontmatter/references/log line are already there), otherwise
     the current base version. */
  let buildBaseRaw = mainFile.raw;
  let branchNoteRaw: string | null = null;
  let branchFileSha: string | null = null;
  let branchChanged = false;
  if (branchExists) {
    const branchFile = await fetchRepoFile(conn, note.repoPath, branch);
    branchNoteRaw = branchFile.raw;
    branchFileSha = branchFile.sha;
    buildBaseRaw = branchFile.raw;
    if (snapshot?.branch === branch && snapshot.blobSha) {
      branchChanged = snapshot.blobSha !== branchFile.sha;
    } else if (
      input.baseBody != null &&
      parseFrontmatter(branchFile.raw).body.trim() !== input.baseBody.trim()
    ) {
      // An open PR / earlier save whose changes are not in the
      // version edited. A body edit must merge with it; a
      // references/frontmatter-only update builds on it directly,
      // preserving its body exactly, so no merge is needed.
      branchChanged = input.editedBody != null;
    }
  }

  /* Phase 4: the file changed since the snapshot — offer the
     three-way merge instead of stopping. Nothing is submitted and
     the draft/queue row is kept until the merged result is reviewed
     and saved through this same path. */
  if (mainChanged || branchChanged) {
    const baseBody =
      input.baseBody ??
      (input.baseRaw
        ? parseFrontmatter(input.baseRaw).body.trim()
        : null);
    if (baseBody === null)
      throw new UpdateConflictError(
        `Stopped — ${note.title} changed on GitHub since you opened the editor, so nothing was submitted and your draft is kept. Reopen the note to see the current version, then re-apply your edit.`,
      );
    if (editingBranch && mainChanged && !input.ancestorRaw)
      throw new UpdateConflictError(
        `Stopped — ${note.title} changed on GitHub since this draft started, and the draft does not record the version it branched from, so combining automatically could drop changes. Nothing was submitted and your draft is kept; copy your edit into the current version to continue.`,
      );
    const bodyOnly = !input.baseRaw;
    const mineBody =
      input.outcome === "updated" && input.editedBody != null
        ? input.editedBody
        : baseBody;
    const mineRaw = bodyOnly
      ? appendReferencesToNote(
          mineBody,
          input.outcome === "updated" ? input.references : [],
        ).text
      : buildProposedNote(input.baseRaw as string, input).text;
    const merge: MergeContext = {
      baseRaw: input.baseRaw ?? baseBody,
      mineRaw,
      mainRaw: bodyOnly
        ? parseFrontmatter(mainFile.raw).body.trim()
        : mainFile.raw,
      branchRaw:
        branchNoteRaw === null
          ? null
          : bodyOnly
            ? parseFrontmatter(branchNoteRaw).body.trim()
            : branchNoteRaw,
      ancestorRaw: input.ancestorRaw
        ? bodyOnly
          ? parseFrontmatter(input.ancestorRaw).body.trim()
          : input.ancestorRaw
        : editingBranch
          ? null
          : (input.baseRaw ?? baseBody),
      bodyOnly,
      editingBranch,
      mainChanged,
      branchChanged,
      branch: branchExists ? branch : null,
      prNumber: existingPr?.number ?? null,
      prUrl: existingPr?.url ?? null,
      snapshot: {
        baseCommitSha: mainSha,
        blobSha: branchFileSha ?? mainFile.sha,
        mainBlobSha: mainFile.sha,
        branch: branchExists ? branch : null,
      },
    };
    throw new UpdateMergeNeededError(
      existingPr && branchChanged && !mainChanged
        ? `Stopped — there is already an open update PR (#${existingPr.number}) for ${note.title} with changes that are not in the version you edited, so nothing was submitted and your draft is kept. Combine the versions to continue.`
        : `Stopped — ${note.title} changed on GitHub since you opened the editor, so nothing was submitted and your draft is kept. Combine the versions to continue.`,
      merge,
    );
  }

  const built = buildProposedNote(buildBaseRaw, input);

  /* Practice log: append to the branch's copy when reusing, so the
     earlier line survives; a fetch failure never blocks the PR. */
  const practiceChange = input.practiceChange.trim();
  let logText: string | null = null;
  let logCurrentRaw: string | null = null;
  let logError: string | null = null;
  let logAlreadyPresent = false;
  if (practiceChange) {
    let log: { raw: string; sha: string } | null = null;
    try {
      log = await fetchRepoFile(
        conn,
        PRACTICE_LOG_PATH,
        branchExists ? branch : undefined,
      );
    } catch (e) {
      if (branchExists && e instanceof GithubError && e.status === 404) {
        try {
          log = await fetchRepoFile(conn, PRACTICE_LOG_PATH);
        } catch (e2) {
          logError =
            e2 instanceof Error
              ? e2.message
              : "Could not fetch the practice log.";
        }
      } else {
        logError =
          e instanceof Error ? e.message : "Could not fetch the practice log.";
      }
    }
    if (log) {
      logCurrentRaw = log.raw;
      const bullet = `- [[${note.title}]]: ${practiceChange}`;
      if (log.raw.includes(bullet)) {
        logAlreadyPresent = true;
      } else {
        logText = appendPracticeChange(
          log.raw,
          input.checkedDate,
          note.title,
          practiceChange,
        );
      }
    }
  }
  const logUpdated = logAlreadyPresent || logText !== null;

  /* One commit with everything that differs. */
  const files: { path: string; contentBase64: string }[] = [];
  if (!branchExists || branchNoteRaw !== built.text)
    files.push({
      path: note.repoPath,
      contentBase64: encodeBase64Utf8(built.text),
    });
  if (logText !== null && logText !== logCurrentRaw)
    files.push({
      path: PRACTICE_LOG_PATH,
      contentBase64: encodeBase64Utf8(logText),
    });
  for (const image of input.pendingImages ?? [])
    files.push({ path: image.path, contentBase64: image.contentBase64 });

  const counts = lineChangeCounts(buildBaseRaw, built.text);
  const summaryLines = [
    `- Note: \`${note.repoPath}\``,
    `- Changes: +${counts.added} −${counts.removed} lines`,
    ...built.frontmatterChanges.map(
      (c) => `- \`${c.key}\`: ${c.from ?? "(added)"} → ${c.to}`,
    ),
    ...(built.addedRefs > 0
      ? ["", `References added (${built.addedRefs}):`, "", ...input.references]
      : []),
    ...(built.skippedRefs > 0
      ? ["", `${built.skippedRefs} reference(s) already in the note were skipped.`]
      : []),
    ...(practiceChange
      ? [
          "",
          `Practice change: ${practiceChange}`,
          logAlreadyPresent
            ? `Already in \`${PRACTICE_LOG_PATH}\` in this PR.`
            : logText !== null
              ? `Appended to \`${PRACTICE_LOG_PATH}\` in this PR.`
              : `Not appended to \`${PRACTICE_LOG_PATH}\` — fetching it failed (${logError ?? "unknown error"}), so the line is recorded here instead.`,
        ]
      : []),
    "",
    `- Based on: ${conn.baseBranch} (${mainSha.slice(0, 7)})`,
    ...(input.combinedWithNewer
      ? [
          `The note changed on GitHub while this was being edited; the versions were combined and reviewed in the panel before saving.`,
        ]
      : []),
    ...(baseMoved
      ? [
          `Other changes landed on ${conn.baseBranch} while this was being edited, but this note itself had not changed, so the update is based on the latest version.`,
        ]
      : []),
  ];

  let commitSha = parentSha;
  if (files.length > 0) {
    commitSha = await atomicCommit(conn, {
      branch,
      branchExists,
      parentSha,
      files,
      message:
        input.outcome === "updated"
          ? `Update ${note.title}: evidence checked ${input.checkedDate}, review due ${input.reviewDue}`
          : `Review ${note.title}: no change needed, evidence checked ${input.checkedDate}, review due ${input.reviewDue}`,
    });
  }

  const finish = async (
    pr: { number: number; url: string },
    reusedPr: boolean,
    alreadyInPr: boolean,
  ): Promise<UpdatePullRequestResult> => {
    const merge = await pollMergeable(conn, pr.number);
    return {
      number: pr.number,
      url: pr.url,
      branch,
      addedRefs: built.addedRefs,
      skippedRefs: built.skippedRefs,
      logUpdated,
      logError,
      frontmatterChanges: built.frontmatterChanges,
      reusedPr,
      baseMoved,
      mergeable: merge.mergeable,
      mergeableState: merge.mergeableState,
      commitSha,
      alreadyInPr,
    };
  };

  if (existingPr) {
    if (files.length === 0)
      return finish(existingPr, true, true);
    // Record the follow-up in the PR body; the commit already updated
    // the PR, so a failed body edit never fails the save.
    try {
      await gh(conn.token, `/repos/${GH_REPO}/pulls/${existingPr.number}`, {
        method: "PATCH",
        body: {
          body: [
            existingPr.body.trimEnd(),
            "",
            "---",
            "",
            `Follow-up update on ${input.checkedDate}:`,
            "",
            ...summaryLines,
          ]
            .join("\n")
            .trim(),
        },
      });
    } catch {
      /* PR link is still confirmed below */
    }
    return finish(existingPr, true, false);
  }

  const prBody = [
    input.outcome === "updated"
      ? `Updated in the Clinical Notes panel on ${input.checkedDate}.`
      : `Reviewed in the Clinical Notes panel on ${input.checkedDate} — no change needed.`,
    "",
    ...summaryLines,
    "",
    "Merge to apply; edit or close if not wanted. Nothing was committed to the base branch.",
  ].join("\n");
  try {
    const pr = await gh<{ number: number; html_url: string }>(
      conn.token,
      `/repos/${GH_REPO}/pulls`,
      {
        method: "POST",
        body: {
          title:
            input.outcome === "updated"
              ? `Update: ${note.title} — evidence checked ${input.checkedDate}`
              : `Review: ${note.title} — no change, evidence checked ${input.checkedDate}`,
          head: branch,
          base: conn.baseBranch,
          body: prBody,
        },
      },
    );
    return finish({ number: pr.number, url: pr.html_url }, false, false);
  } catch (e) {
    // Someone opened the PR between the check and now: reuse it.
    if (e instanceof GithubError && e.status === 422) {
      const nowOpen = await listOpenPanelPullRequests(
        conn,
        slugPart,
        note.repoPath,
      ).catch(() => []);
      const raced = nowOpen.find((pr) => pr.branch === branch) ?? nowOpen[0];
      if (raced) return finish(raced, true, false);
    }
    throw e;
  }
}

/**
 * The loop closer (Phase 3 safe commit + Phase 4 merge): pre-commit
 * check against the draft snapshot, then ONE atomic Git Data commit —
 * note, practice-log line and any pending images together — on
 * panel/edit-<slug>-<date>, reusing the same branch and open PR for
 * follow-up edits. The note changing underneath the edit raises
 * UpdateMergeNeededError with the three-way merge context and nothing
 * submitted; the reviewed combined version saves through this same
 * function. A ref rejection re-runs the whole check once, then stops
 * named. Never commits to the base branch, never forces. Offline
 * queue rows sync through this same function, so they get the same
 * checks and the same merge flow.
 */
export async function createUpdatePullRequest(
  conn: GithubConnection,
  input: UpdatePullRequestInput,
): Promise<UpdatePullRequestResult> {
  const slugPart = slugify(input.note.title) || input.note.slug;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await attemptUpdatePullRequest(conn, { input, slugPart });
    } catch (e) {
      if (!(e instanceof RefRejectedError)) throw e;
      if (attempt === 1)
        throw new UpdateConflictError(
          `Stopped — ${input.note.title} changed on GitHub at the same moment you saved, so nothing was submitted and your draft is kept. Reopen the note and save again.`,
        );
      // Loop back through the pre-commit check once with fresh state.
    }
  }
  throw new Error("Could not submit. Try again.");
}

/* ---------- Files Phase 2/3: staged ops (+ link rewrites) -> one atomic PR ---------- */

export interface FilesTreeEntry {
  path: string;
  /** Blob SHA to reuse; null with no content deletes the path. */
  sha: string | null;
  content?: string;
  fromPath?: string;
  /** Expected blob SHA of the origin file on the target tree; a
   * mismatch means the vault moved since staging — stop, never force. */
  baseSha?: string;
  /** Content intentionally replaces an existing file (staged edit /
   * link rewrite); without it, existing different content clashes. */
  overwrite?: boolean;
}

export interface FilesPullRequestResult extends CreatedLink {
  branch: string;
  reusedPr: boolean;
  commitSha: string;
  entriesApplied: number;
}

export function panelFilesBranch(date: string): string {
  return `panel/files-${date}`;
}

/** Open panel/files-* PRs, newest first (branch reuse discovery). */
export async function listOpenFilesPullRequests(
  conn: GithubConnection,
): Promise<PanelPullRequest[]> {
  const found: PanelPullRequest[] = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<RawPull[]>(
      conn.token,
      `/repos/${GH_REPO}/pulls?state=open&per_page=100&page=${page}`,
    );
    for (const pr of batch) {
      const branch = pr.head?.ref ?? "";
      if (!/^panel\/files-\d{4}-\d{2}-\d{2}/.test(branch)) continue;
      if (pr.head?.repo?.full_name && pr.head.repo.full_name !== GH_REPO)
        continue;
      found.push({
        number: pr.number,
        url: pr.html_url,
        branch,
        body: pr.body ?? "",
        updatedAt: pr.updated_at ?? "",
      });
    }
    if (batch.length < 100) break;
  }
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Recursive tree of a ref as path -> blob SHA. */
async function fetchTreeMap(
  conn: GithubConnection,
  ref: string,
): Promise<Map<string, string>> {
  const result = await gh<TreeResponse>(
    conn.token,
    `/repos/${GH_REPO}/git/trees/${ref
      .split("/")
      .map(encodeURIComponent)
      .join("/")}?recursive=1`,
  );
  if (result.truncated)
    throw new UpdateConflictError(
      "Stopped — GitHub truncated the vault tree, so the staged changes could not be verified safely. Nothing was submitted; your staged changes are kept.",
    );
  const map = new Map<string, string>();
  for (const item of result.tree)
    if (item.type === "blob") map.set(item.path, item.sha);
  return map;
}

async function attemptFilesPullRequest(
  conn: GithubConnection,
  input: {
    entries: FilesTreeEntry[];
    summaryLines: string[];
    date: string;
    reuseBranch?: string | null;
  },
): Promise<FilesPullRequestResult> {
  const [mainRef, openPrs] = await Promise.all([
    gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
    ),
    listOpenFilesPullRequests(conn),
  ]);
  const mainSha = mainRef.object.sha;

  /* Branch: the recorded open PR's, else any open files PR, else
     panel/files-<date> (timed suffix if a merged/closed one exists). */
  let existingPr =
    openPrs.find((pr) => pr.branch === input.reuseBranch) ??
    (input.reuseBranch ? null : (openPrs[0] ?? null));
  let branch: string;
  let branchExists: boolean;
  let parentSha: string;
  if (existingPr) {
    branch = existingPr.branch;
    branchExists = true;
    const head = await fetchBranchHead(conn, branch);
    if (!head)
      throw new UpdateConflictError(
        `Stopped — the branch for open PR #${existingPr.number} no longer exists on GitHub, so nothing was submitted and your staged changes are kept. Close that PR on GitHub, then review again to open a fresh one.`,
      );
    parentSha = head;
  } else {
    const candidate = input.reuseBranch ?? panelFilesBranch(input.date);
    const candidateHead = await fetchBranchHead(conn, candidate);
    if (candidateHead === null) {
      branch = candidate;
      branchExists = false;
      parentSha = mainSha;
    } else {
      const owner = GH_REPO.split("/")[0] ?? "";
      const branchPrs = await gh<RawPull[]>(
        conn.token,
        `/repos/${GH_REPO}/pulls?state=all&per_page=10&head=${encodeURIComponent(`${owner}:${candidate}`)}`,
      );
      if (branchPrs.length > 0) {
        const suffix = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        branch = `${panelFilesBranch(input.date)}-${suffix}`;
        branchExists = false;
        parentSha = mainSha;
        existingPr = null;
      } else {
        // Commit landed earlier but PR creation failed: reuse.
        branch = candidate;
        branchExists = true;
        parentSha = candidateHead;
      }
    }
  }

  /* Verify entries against the tree they will land on. Already-applied
     entries drop out (idempotent retry); genuine clashes stop named. */
  const targetTree = await fetchTreeMap(
    conn,
    branchExists ? branch : conn.baseBranch,
  );
  const atomic: AtomicTreeEntry[] = [];
  const conflicts: string[] = [];
  for (const entry of input.entries) {
    // A rename staged offline may carry sha:null + fromPath (blob
    // unknown until sync); only a bare sha:null is a delete.
    const isDelete =
      entry.sha === null && entry.content === undefined && !entry.fromPath;
    if (isDelete) {
      if (targetTree.has(entry.path))
        atomic.push({ path: entry.path, sha: null });
      continue;
    }
    const existingSha = targetTree.get(entry.path);
    if (entry.content !== undefined) {
      if (existingSha !== undefined) {
        let same = false;
        try {
          const current = await fetchRepoFile(
            conn,
            entry.path,
            branchExists ? branch : undefined,
          );
          same = current.raw === entry.content;
        } catch {
          same = false;
        }
        if (same) continue; // already applied (idempotent retry)
        // A guarded overwrite (link rewrite / staged edit) may
        // replace the file only while it is still the version the
        // rewrite was computed from.
        if (
          entry.overwrite &&
          (!entry.baseSha || entry.baseSha === existingSha)
        ) {
          atomic.push({
            path: entry.path,
            contentBase64: encodeBase64Utf8(entry.content),
          });
        } else conflicts.push(entry.path);
        continue;
      }
      // Renamed-and-rewritten file: the source must still be the
      // version the rewrite was computed from.
      if (
        entry.fromPath &&
        entry.baseSha &&
        targetTree.get(entry.fromPath) !== entry.baseSha
      ) {
        conflicts.push(entry.fromPath);
        continue;
      }
      atomic.push({
        path: entry.path,
        contentBase64: encodeBase64Utf8(entry.content),
      });
      continue;
    }
    const sha =
      entry.sha ??
      (entry.fromPath ? (targetTree.get(entry.fromPath) ?? null) : null);
    if (!sha) {
      conflicts.push(entry.fromPath ?? entry.path);
      continue;
    }
    if (existingSha !== undefined) {
      if (existingSha === sha) continue; // already applied
      // Guarded replace: the add lands on a path whose file moved
      // away in the same batch (trash-then-recreate and friends);
      // baseSha names the file being replaced on the target tree.
      if (entry.overwrite && entry.baseSha === existingSha) {
        if (
          entry.fromPath &&
          entry.fromPath !== entry.path &&
          targetTree.get(entry.fromPath) !== sha
        ) {
          conflicts.push(entry.fromPath);
          continue;
        }
        atomic.push({ path: entry.path, sha });
      } else conflicts.push(entry.path);
      continue;
    }
    // Rename/duplicate source changed or vanished since staging:
    // reusing the old blob would silently revert it — stop named.
    if (entry.fromPath && targetTree.get(entry.fromPath) !== sha) {
      conflicts.push(entry.fromPath);
      continue;
    }
    atomic.push({ path: entry.path, sha });
  }
  if (conflicts.length)
    throw new UpdateConflictError(
      `Stopped — the vault changed since these changes were staged (${conflicts
        .slice(0, 5)
        .join(", ")}${conflicts.length > 5 ? ` +${conflicts.length - 5} more` : ""}). Nothing was submitted and your staged changes are kept; refresh the vault, check the tree, then review again.`,
    );

  const summary = [
    ...input.summaryLines.map((line) => `- ${line}`),
    "",
    `- Based on: ${conn.baseBranch} (${mainSha.slice(0, 7)})`,
  ];
  let commitSha = parentSha;
  if (atomic.length) {
    commitSha = await atomicCommitEntries(conn, {
      branch,
      branchExists,
      parentSha,
      entries: atomic,
      message: `Files: ${input.summaryLines.length} staged change${input.summaryLines.length === 1 ? "" : "s"} (${input.date})`,
    });
  }

  if (existingPr) {
    if (atomic.length) {
      try {
        await gh(conn.token, `/repos/${GH_REPO}/pulls/${existingPr.number}`, {
          method: "PATCH",
          body: {
            body: [
              existingPr.body.trimEnd(),
              "",
              "---",
              "",
              `Follow-up file changes on ${input.date}:`,
              "",
              ...summary,
            ]
              .join("\n")
              .trim(),
          },
        });
      } catch {
        /* the commit already updated the PR */
      }
    }
    return {
      number: existingPr.number,
      url: existingPr.url,
      branch,
      reusedPr: true,
      commitSha,
      entriesApplied: atomic.length,
    };
  }

  const pr = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/pulls`,
    {
      method: "POST",
      body: {
        title: `Files: ${input.summaryLines.length} change${input.summaryLines.length === 1 ? "" : "s"} — ${input.date}`,
        head: branch,
        base: conn.baseBranch,
        body: [
          `File changes staged in the Clinical Notes panel on ${input.date}.`,
          "",
          ...summary,
          "",
          "Merge to apply; edit or close if not wanted. Nothing was committed to the base branch.",
        ].join("\n"),
      },
    },
  );
  return {
    number: pr.number,
    url: pr.html_url,
    branch,
    reusedPr: false,
    commitSha,
    entriesApplied: atomic.length,
  };
}

/**
 * Staged file ops as ONE atomic Git Data commit on panel/files-<date>,
 * reusing the open files PR's branch for follow-up batches. Entries
 * are verified against the target tree first; a vault that moved
 * underneath the staging stops named with nothing submitted. Never
 * commits to the base branch, never forces. Offline queue rows sync
 * through this same function.
 */
export async function createFilesPullRequest(
  conn: GithubConnection,
  input: {
    entries: FilesTreeEntry[];
    summaryLines: string[];
    date: string;
    reuseBranch?: string | null;
  },
): Promise<FilesPullRequestResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await attemptFilesPullRequest(conn, input);
    } catch (e) {
      if (!(e instanceof RefRejectedError)) throw e;
      if (attempt === 1)
        throw new UpdateConflictError(
          "Stopped — the files branch changed on GitHub at the same moment you submitted, so nothing was submitted and your staged changes are kept. Review again to retry.",
        );
    }
  }
  throw new Error("Could not submit. Try again.");
}
