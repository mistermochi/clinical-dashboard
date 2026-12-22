/* Review queue scoring — deterministic, on-device, transparent.
 *
 * Every note scores 0–100 from four named components, and every point
 * carries a "why" badge, so the queue order is never a black box:
 *
 *   Stale (0–40)      never evidence-checked 22, or checked >24mo ago 18 /
 *                     >12mo 12 / >6mo 6; plus review_due passed 10–18
 *                     (by how overdue), due within 30d 8 / 90d 4, or no
 *                     review date 6. Component capped at 40.
 *   Volatility (0–10) high 10, medium (or unknown, the default) 4, low 0.
 *   Stub (0–25)       body lines <10: 15, <30: 12, <60: 7, <100: 3;
 *                     depth stub +6; missing standard sections for the
 *                     note type +2 each (cap 8). Component capped at 25.
 *   Weak (0–25)       open uncertainties 6 each (cap 18), priority-high
 *                     +4, status to-verify 8 / to-review 6 / draft 6,
 *                     matching search misses 5 each (cap 10), pending
 *                     possible-update flag 8, outcome needs-update 8 /
 *                     uncertain 4. Component capped at 25.
 *
 * Notes whose body has not been indexed yet are scored only on what is
 * known (uncertainties, search misses) and badged "Not indexed yet" —
 * unknown frontmatter is never treated as missing frontmatter.
 */
import { dueLabel } from "../../app/helpers";
import { type DisplayNote } from "../../app/types";
import type { InboxIssue } from "../../github/inbox";

export type QueueLens = "all" | "stale" | "stubs" | "weak" | "snoozed";

export interface QueueEntry {
  note: DisplayNote;
  score: number;
  stale: number;
  volatilityPoints: number;
  stub: number;
  weak: number;
  badges: string[];
  /** Body/frontmatter known (indexed or saved pilot), not just a title. */
  known: boolean;
  lines: number | null;
  missingSections: string[];
  openUncertainties: number;
  inStale: boolean;
  inStubs: boolean;
  inWeak: boolean;
}

const STANDARD_SECTIONS: Record<string, { label: string; match: RegExp }[]> = {
  condition: [
    { label: "Presentation", match: /presentation|clinical features|symptoms|history/i },
    { label: "Diagnosis", match: /diagnosis|investigations|workup|assessment/i },
    { label: "Management", match: /management|treatment|therapy/i },
    { label: "Red flags", match: /red flags?|when to refer|referral|complications/i },
    { label: "References", match: /references|evidence|bibliography/i },
  ],
  presentation: [
    { label: "Differential", match: /differential|causes/i },
    { label: "Red flags", match: /red flags?|danger|emergency/i },
    { label: "History", match: /history|questions/i },
    { label: "Examination", match: /examination|exam\b|signs/i },
    { label: "Investigations", match: /investigations|tests|workup/i },
    { label: "Management", match: /management|treatment|referral/i },
  ],
  investigation: [
    { label: "Indications", match: /indications|when to order|uses/i },
    { label: "Interpretation", match: /interpretation|results|reading/i },
    { label: "Reference range", match: /reference range|normal range|cut-?offs?/i },
    { label: "Pitfalls", match: /pitfalls|limitations|false (positive|negative)/i },
  ],
  treatment: [
    { label: "Indications", match: /indications|uses/i },
    { label: "Dosing", match: /dose|dosing|regimen|administration/i },
    { label: "Contraindications", match: /contraindications|cautions|avoid/i },
    { label: "Adverse effects", match: /adverse|side effects|toxicity/i },
    { label: "Monitoring", match: /monitoring|follow-?up/i },
  ],
};

export function bodyLines(body: string | undefined): number | null {
  if (body === undefined) return null;
  return body.split(/\r?\n/).filter((line) => line.trim()).length;
}

export function missingStandardSections(note: DisplayNote): string[] {
  const expected = STANDARD_SECTIONS[note.noteType];
  if (!expected || note.body === undefined) return [];
  const headings = [...note.body.matchAll(/^#{1,4}\s+(.+)$/gm)]
    .map((m) => (m[1] ?? "").trim())
    .join("\n");
  // A short note with no headings at all is a stub by lines; section
  // points only apply once there is structure to judge.
  if (!headings) return [];
  return expected.filter((s) => !s.match.test(headings)).map((s) => s.label);
}

/* Body-derived stub signals, cached per note version: the queue is
 * re-scored on every indexing batch and inbox refresh, and splitting
 * + heading-scanning every body each time dominated that cost. The
 * cached entry is keyed by path and validated against the exact body
 * text, so an edited body always re-scores from its new content. */
const bodyStatsCache = new Map<
  string,
  { body: string | undefined; noteType: string; lines: number | null; missing: string[] }
>();
export function bodyStats(note: DisplayNote): {
  lines: number | null;
  missing: string[];
} {
  const cached = bodyStatsCache.get(note.repoPath);
  if (cached && cached.body === note.body && cached.noteType === note.noteType)
    return cached;
  const stats = {
    body: note.body,
    noteType: note.noteType,
    lines: bodyLines(note.body),
    missing: missingStandardSections(note),
  };
  while (bodyStatsCache.size >= 900) {
    const oldest = bodyStatsCache.keys().next().value;
    if (oldest === undefined) break;
    bodyStatsCache.delete(oldest);
  }
  bodyStatsCache.set(note.repoPath, stats);
  return stats;
}

function daysBetween(fromIsoDate: string, to: Date): number {
  const from = new Date(`${fromIsoDate}T00:00:00`);
  return Math.floor((to.getTime() - from.getTime()) / 86_400_000);
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** A search miss counts against a note when the missed query names it. */
export function searchMissMatchesNote(query: string, note: DisplayNote): boolean {
  const q = norm(query);
  if (!q) return false;
  const names = [note.title, ...note.aliases].map(norm).filter(Boolean);
  return names.some(
    (name) => name === q || name.includes(q) || q.includes(name),
  );
}

export interface QueueSignals {
  issues: InboxIssue[] | null;
  /** Search-miss queries from the Inbox and the offline sync queue. */
  searchMisses: string[];
  /** Queued offline captures linked to a note path. */
  queuedByPath: ReadonlyMap<string, number>;
  today?: Date;
}

export function scoreNote(note: DisplayNote, signals: QueueSignals): QueueEntry {
  const today = signals.today ?? new Date();
  const known = note.bodyLoaded || note.id > 0;
  const badges: string[] = [];
  let stale = 0;
  let stub = 0;
  let weak = 0;

  const volatility = note.volatility || "medium";
  const volatilityPoints =
    volatility === "high" ? 10 : volatility === "low" ? 0 : 4;
  if (known && volatility === "high") badges.push("High volatility");

  const { lines, missing } = bodyStats(note);

  if (known) {
    if (!note.evidenceLastChecked) {
      stale += 22;
      badges.push("Never evidence-checked");
    } else {
      const ageDays = daysBetween(note.evidenceLastChecked, today);
      if (ageDays > 730) stale += 18;
      else if (ageDays > 365) stale += 12;
      else if (ageDays > 182) stale += 6;
      if (ageDays > 182)
        badges.push(`Checked ${dueLabel(note.evidenceLastChecked)}`);
    }
    if (note.reviewDue) {
      const untilDue = -daysBetween(note.reviewDue, today);
      if (untilDue < -180) stale += 18;
      else if (untilDue < -30) stale += 14;
      else if (untilDue < 0) stale += 10;
      else if (untilDue <= 30) stale += 8;
      else if (untilDue <= 90) stale += 4;
      if (untilDue <= 90)
        badges.push(
          untilDue < 0
            ? `Review overdue ${dueLabel(note.reviewDue)}`
            : `Review due ${dueLabel(note.reviewDue)}`,
        );
    } else {
      stale += 6;
      badges.push("No review date");
    }
    stale = Math.min(40, stale);

    if (lines !== null) {
      if (lines < 10) stub += 15;
      else if (lines < 30) stub += 12;
      else if (lines < 60) stub += 7;
      else if (lines < 100) stub += 3;
      if (lines < 30) badges.push(`Stub ${lines} lines`);
    }
    if (note.depth === "stub") {
      stub += 6;
      if (lines === null || lines >= 30) badges.push("Depth: stub");
    }
    if (missing.length) {
      stub += Math.min(8, missing.length * 2);
      badges.push(`Missing ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? "…" : ""}`);
    }
    stub = Math.min(25, stub);
  } else {
    badges.push("Not indexed yet");
  }

  const openIssues = (signals.issues ?? []).filter(
    (i) => i.state === "open" && i.linkedNotePath === note.repoPath,
  );
  const queued = signals.queuedByPath.get(note.repoPath) ?? 0;
  const openUncertainties =
    openIssues.length + note.uncertainties.length + queued;
  if (openUncertainties > 0) {
    weak += Math.min(18, openUncertainties * 6);
    badges.push(
      `${openUncertainties} ${openUncertainties === 1 ? "uncertainty" : "uncertainties"}`,
    );
  }
  if (openIssues.some((i) => i.priorityHigh)) {
    weak += 4;
    badges.push("Priority uncertainty");
  }
  const status = note.status.toLowerCase();
  if (status === "to-verify") {
    weak += 8;
    badges.push("To verify");
  } else if (status === "to-review") {
    weak += 6;
    badges.push("To review");
  } else if (status === "draft" || status === "incomplete") {
    weak += 6;
    badges.push(note.status);
  }
  const misses = signals.searchMisses.filter((q) =>
    searchMissMatchesNote(q, note),
  );
  if (misses.length) {
    weak += Math.min(10, misses.length * 5);
    badges.push(`Search miss: ${misses[0]}`);
  }
  if (note.flag) {
    weak += 8;
    badges.push("Possible update");
  }
  if (note.outcome === "needs_update") {
    weak += 8;
    badges.push("Needs update");
  } else if (note.outcome === "uncertain") {
    weak += 4;
    badges.push("Uncertain");
  }
  weak = Math.min(25, weak);

  return {
    note,
    score: stale + volatilityPoints + stub + weak,
    stale,
    volatilityPoints,
    stub,
    weak,
    badges,
    known,
    lines,
    missingSections: missing,
    openUncertainties,
    inStale: known && stale >= 14,
    inStubs: known && (stub >= 10 || (lines !== null && lines < 30) || note.depth === "stub"),
    inWeak: weak >= 6,
  };
}

export function scoreQueue(
  notes: DisplayNote[],
  signals: QueueSignals,
): QueueEntry[] {
  return notes
    .map((note) => scoreNote(note, signals))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.note.reviewDue || "9999-12-31").localeCompare(
          b.note.reviewDue || "9999-12-31",
        ) ||
        a.note.title.localeCompare(b.note.title),
    );
}

export function lensEntries(
  entries: QueueEntry[],
  lens: QueueLens,
  snoozedPaths: ReadonlySet<string>,
): QueueEntry[] {
  if (lens === "snoozed")
    return entries.filter((e) => snoozedPaths.has(e.note.repoPath));
  const active = entries.filter((e) => !snoozedPaths.has(e.note.repoPath));
  if (lens === "stale") return active.filter((e) => e.inStale);
  if (lens === "stubs") return active.filter((e) => e.inStubs);
  if (lens === "weak") return active.filter((e) => e.inWeak);
  return active;
}

/** Inferred depth for a note without pilot schema: stub when short or thin. */
export function inferDepth(note: DisplayNote): "stub" | "core" {
  if (note.depth === "stub" || note.depth === "core") return note.depth;
  const stats = bodyStats(note);
  if (stats.lines !== null && stats.lines < 30) return "stub";
  if (stats.missing.length >= 3) return "stub";
  return "core";
}
