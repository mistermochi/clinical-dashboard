// Uncertainty inbox on GitHub Issues (split from github.ts).

import { GH_REPO, slugify, todayLocal, type CreatedLink, type GithubConnection } from "./base";
import { GithubError } from "./errors";
import { encodePath, gh } from "./transport";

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
