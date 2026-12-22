/* Parsing queued update_pr outbox rows (offline Update submissions).
 * Pure, so the queue payload shape — including the Phase 3 snapshot
 * base the sync re-checks before opening the PR — is unit-tested. */
import type { FrontmatterOverrides } from "../editor/merge";
import type { UpdateSnapshotBase } from "../../github/update-pr";

/** Structural slice of an outbox row, so this stays pure/testable. */
export interface PendingRow {
  id: number;
  kind: string;
  noteSlug: string;
  noteTitle: string;
  detail: Record<string, unknown>;
}

export interface QueuedUpdate {
  pendingId: number;
  noteSlug: string;
  noteTitle: string;
  notePath: string;
  outcome: "updated" | "no-change";
  editedBody: string | null;
  baseBody: string | null;
  baseRaw: string | null;
  ancestorRaw: string | null;
  frontmatterOverrides: FrontmatterOverrides | null;
  combinedWithNewer: boolean;
  exactNoteText: string | null;
  baseSnapshot: UpdateSnapshotBase | null;
  references: string[];
  evidenceSourceAdditions: string[];
  practiceChange: string;
  reviewDue: string;
  reviewDueEdited: boolean;
  /** False for plain edits/captures: sync must not bump the dates.
   *  Rows queued before the flag default true (review outcomes). */
  bumpReviewDates: boolean;
  volatility: string;
  depth: string;
  specialty: string;
  setActive: boolean;
  /** Images queued with the update; same atomic commit on sync. */
  pendingImages: { path: string; contentBase64: string }[];
}

function overridesOf(value: unknown): FrontmatterOverrides | null {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return null;
  const overrides: FrontmatterOverrides = {};
  for (const [key, lines] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (lines === null) overrides[key] = null;
    else if (
      Array.isArray(lines) &&
      lines.every((line) => typeof line === "string")
    )
      overrides[key] = lines as string[];
    else return null;
  }
  return Object.keys(overrides).length ? overrides : null;
}

function snapshotOf(value: unknown): UpdateSnapshotBase | null {
  if (!value || typeof value !== "object") return null;
  const s = value as Record<string, unknown>;
  const str = (v: unknown): string | null =>
    typeof v === "string" && v ? v : null;
  const snapshot: UpdateSnapshotBase = {
    baseCommitSha: str(s.baseCommitSha),
    blobSha: str(s.blobSha),
    mainBlobSha: str(s.mainBlobSha),
    branch: str(s.branch),
  };
  return snapshot.baseCommitSha ||
    snapshot.blobSha ||
    snapshot.mainBlobSha ||
    snapshot.branch
    ? snapshot
    : null;
}

export function queuedUpdate(p: PendingRow): QueuedUpdate | null {
  if (p.kind !== "update_pr") return null;
  const update = p.detail.update;
  if (!update || typeof update !== "object") return null;
  const u = update as Record<string, unknown>;
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    pendingId: p.id,
    noteSlug: p.noteSlug,
    noteTitle: p.noteTitle,
    notePath:
      typeof p.detail.repoPath === "string" ? p.detail.repoPath : "",
    outcome: u.outcome === "no-change" ? "no-change" : "updated",
    editedBody: typeof u.editedBody === "string" ? u.editedBody : null,
    baseBody: typeof u.baseBody === "string" ? u.baseBody : null,
    baseRaw: typeof u.baseRaw === "string" ? u.baseRaw : null,
    ancestorRaw: typeof u.ancestorRaw === "string" ? u.ancestorRaw : null,
    frontmatterOverrides: overridesOf(u.frontmatterOverrides),
    combinedWithNewer: u.combinedWithNewer === true,
    exactNoteText: typeof u.exactNoteText === "string" ? u.exactNoteText : null,
    baseSnapshot: snapshotOf(u.snapshot),
    references: strings(u.references),
    evidenceSourceAdditions: strings(u.evidenceSourceAdditions),
    practiceChange:
      typeof u.practiceChange === "string" ? u.practiceChange : "",
    reviewDue: typeof u.reviewDue === "string" ? u.reviewDue : "",
    reviewDueEdited: u.reviewDueEdited === true,
    bumpReviewDates: u.bumpReviewDates !== false,
    volatility: typeof u.volatility === "string" ? u.volatility : "medium",
    depth: typeof u.depth === "string" ? u.depth : "core",
    specialty: typeof u.specialty === "string" ? u.specialty : "",
    setActive: u.setActive === true,
    pendingImages: (Array.isArray(u.pendingImages) ? u.pendingImages : [])
      .filter(
        (i): i is { path: string; contentBase64: string } =>
          Boolean(i) &&
          typeof i === "object" &&
          typeof (i as Record<string, unknown>).path === "string" &&
          /^assets\/[A-Za-z0-9._-]+$/.test(
            (i as Record<string, unknown>).path as string,
          ) &&
          typeof (i as Record<string, unknown>).contentBase64 === "string" &&
          ((i as Record<string, unknown>).contentBase64 as string).length > 0,
      )
      .map((i) => ({ path: i.path, contentBase64: i.contentBase64 })),
  };
}
