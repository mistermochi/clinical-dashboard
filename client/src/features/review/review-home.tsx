/* Review home, two views:
 *   This week (default) — calm: the week's few notes, one plain reason
 *   each, one Start button, one quiet Queue entry. No scores, counts,
 *   filters or settings are ambient here.
 *   Queue — calm by default: lens chips + rows only. Filter covers
 *   search/specialty/type; Settings covers vault status, week target,
 *   scoring and legacy pilot batches. Rows keep Why, Evidence, Edit,
 *   Pin and a compact Snooze picker inline. */
import "./review.css";
import { dueLabel, instantLabel } from "../../app/helpers";
import { type DisplayNote, typeLabel } from "../../app/types";
import { Ic, IconArrow, IconCheck, IconChev, IconFlag, IconHelp } from "../../ui/icons";
import { Badge, Button, Chip, ConfirmButton, ListRow, Select, TextField } from "../../ui/primitives";
import { Study } from "../study/study";
import { type StudyBatch } from "../study/batches";
import { type QueueEntry, type QueueLens, lensEntries } from "./queue";
import { type ReviewStateApi, type WeekItem } from "./review-state";
import { useEffect, useMemo, useState, type ReactNode } from "react";

const LENSES: { id: QueueLens; label: string }[] = [
  { id: "all", label: "All" },
  { id: "stale", label: "Stale" },
  { id: "stubs", label: "Stubs" },
  { id: "weak", label: "Weak" },
  { id: "snoozed", label: "Snoozed" },
];

const WEEK_ICON: Record<WeekItem["status"], ReactNode> = {
  pending: (
    <Ic size={15}>
      <circle cx="12" cy="12" r="4" />
    </Ic>
  ),
  done: IconCheck,
  skipped: (
    <Ic size={15}>
      <path d="M5 12h14" />
    </Ic>
  ),
  "needs-work": IconFlag,
  uncertain: IconHelp,
};

/** One plain-language reason a note is queued — the most human signal,
 *  not the highest-scoring one. Full badges live in the Why disclosure. */
function reasonLine(entry: QueueEntry): string {
  const badges = entry.badges;
  const pick = (test: (b: string) => boolean) => badges.find(test);
  return (
    pick((b) => /uncertaint/i.test(b) && !/priority/i.test(b)) ??
    pick((b) => b === "Possible update") ??
    pick((b) => b === "Never evidence-checked") ??
    pick((b) => b.startsWith("Review overdue")) ??
    pick((b) => b.startsWith("Search miss")) ??
    pick((b) => b === "To verify" || b === "To review" || b === "Needs update") ??
    pick((b) => b.startsWith("Stub")) ??
    pick((b) => b.startsWith("Missing")) ??
    pick((b) => b.startsWith("Checked")) ??
    pick((b) => b.startsWith("Review due")) ??
    pick((b) => b !== "High volatility" && b !== "Not indexed yet") ??
    (entry.note.folderSpecialty || entry.note.specialty || "")
  );
}

export function ReviewHome({
  entries,
  review,
  connected,
  vaultTotal,
  indexedCount,
  indexing,
  liveLoadedAt,
  pendingUpdates,
  pendingUpdatePaths,
  updateSyncError,
  onSyncUpdates,
  batches,
  batchIdx,
  activeSlug,
  sessionComplete,
  onBatchIdx,
  onOpenNote,
  onEvidence,
  onEdit,
  goNotes,
  goGithub,
}: {
  entries: QueueEntry[];
  review: ReviewStateApi;
  connected: boolean;
  vaultTotal: number;
  indexedCount: number;
  indexing: boolean;
  liveLoadedAt: Date | null;
  pendingUpdates: number;
  pendingUpdatePaths: ReadonlySet<string>;
  updateSyncError: string | null;
  onSyncUpdates: () => void;
  batches: StudyBatch[];
  batchIdx: number;
  /** Slug open in the desktop right panel, highlighted in the queue. */
  activeSlug?: string | null;
  /** Week session just exhausted: land on the completion state. */
  sessionComplete?: boolean;
  onBatchIdx: (idx: number) => void;
  onOpenNote: (note: DisplayNote) => void;
  onEvidence: (note: DisplayNote) => void;
  onEdit: (note: DisplayNote) => void;
  goNotes: () => void;
  goGithub: () => void;
}) {
  const [view, setView] = useState<"week" | "queue">("week");
  useEffect(() => {
    if (sessionComplete) setView("week");
  }, [sessionComplete]);
  const [lens, setLens] = useState<QueueLens>("all");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [specialtyFilter, setSpecialtyFilter] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(30);
  const [whyFor, setWhyFor] = useState<string | null>(null);

  const entryByPath = useMemo(
    () => new Map(entries.map((e) => [e.note.repoPath, e])),
    [entries],
  );
  const specialties = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      const s = e.note.folderSpecialty || e.note.specialty;
      if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [entries]);
  const types = useMemo(
    () => [...new Set(entries.map((e) => e.note.noteType))].sort(),
    [entries],
  );

  const lensCounts = useMemo(() => {
    const counts = {} as Record<QueueLens, number>;
    for (const l of LENSES)
      counts[l.id] = lensEntries(entries, l.id, review.snoozedPaths).length;
    return counts;
  }, [entries, review.snoozedPaths]);

  const filtersActive =
    query.trim() !== "" || typeFilter !== "all" || specialtyFilter !== "all";

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lensEntries(entries, lens, review.snoozedPaths).filter((e) => {
      if (typeFilter !== "all" && e.note.noteType !== typeFilter) return false;
      const specialty = e.note.folderSpecialty || e.note.specialty;
      if (specialtyFilter !== "all" && specialty !== specialtyFilter)
        return false;
      if (
        q &&
        !`${e.note.title} ${e.note.aliases.join(" ")} ${specialty}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
  }, [entries, lens, review.snoozedPaths, query, typeFilter, specialtyFilter]);

  const week = review.state.weekSet;
  const nextWeek = week.find(
    (i) => i.status === "pending" && !i.path.startsWith(".trash/"),
  );
  const nextWeekNote = nextWeek
    ? entryByPath.get(nextWeek.path)?.note
    : undefined;

  /** Inline Pin + compact Snooze picker on each queue row. */
  const pinSnooze = (entry: QueueEntry) => {
    const note = entry.note;
    const inWeek = week.some((i) => i.path === note.repoPath);
    const snoozed = review.snoozedPaths.has(note.repoPath);
    return (
      <span className="review-row-right">
        {snoozed ? (
          <Chip small type="button" onClick={() => review.unsnooze(note.repoPath)}>
            Unsnooze
          </Chip>
        ) : (
          <>
            <Chip
              small
              type="button"
              aria-pressed={inWeek}
              onClick={() =>
                inWeek ? review.removeFromWeek(note.repoPath) : review.pinToWeek(note)
              }
            >
              {inWeek ? "Pinned" : "Pin"}
            </Chip>
            <Select
              className="review-snooze-select"
              aria-label={`Snooze ${note.title}`}
              value=""
              onChange={(e) => {
                const weeks = Number(e.target.value);
                if (weeks > 0) review.snooze(note, weeks);
              }}
            >
              <option value="">Snooze…</option>
              <option value="2">2 weeks</option>
              <option value="4">4 weeks</option>
              <option value="12">12 weeks</option>
            </Select>
          </>
        )}
      </span>
    );
  };

  /** Score & badges — strictly why the note is queued. */
  const whyPanel = (entry: QueueEntry) => (
    <div className="review-why">
      {entry.badges.length > 0 && (
        <span className="review-badges">
          {entry.badges.map((badge) => (
            <Badge key={badge}>{badge}</Badge>
          ))}
          {review.state.reviewed[entry.note.repoPath] &&
            (!entry.note.evidenceLastChecked ||
              entry.note.evidenceLastChecked <
                (review.state.reviewed[entry.note.repoPath]?.at.slice(0, 10) ?? "")) && (
              <Badge>
                {pendingUpdatePaths.has(entry.note.repoPath)
                  ? "Update queued — opens as PR on connect"
                  : "PR opened — awaiting merge"}
              </Badge>
            )}
          {review.state.sessions[entry.note.repoPath]?.outcome === "needs-work" && (
            <Badge>Needs more work</Badge>
          )}
        </span>
      )}
      <span className="review-breakdown">
        Score {entry.score} · Stale {entry.stale} · Stub {entry.stub} · Weak{" "}
        {entry.weak} · Volatility {entry.volatilityPoints}
      </span>
    </div>
  );

  if (view === "week") {
    return (
      <section aria-label="Review" className="review-week">
        <div className="review-week-head">
          <h2 className="review-h">This week</h2>
          <Button
            variant="text"
            quiet
            type="button"
            className="review-queue-entry"
            onClick={() => setView("queue")}
          >
            Queue {IconArrow}
          </Button>
        </div>
        {week.length > 0 && (
          <p className="review-week-progress">
            {review.weekDone} of {week.length} done
          </p>
        )}

        {week.length === 0 ? (
          <div className="review-calm-empty">
            <p>Nothing for this week.</p>
            <Button variant="text" quiet type="button" onClick={() => setView("queue")}>
              See queue
            </Button>
          </div>
        ) : !nextWeekNote ? (
          <div className="review-calm-empty" role="status">
            <p>Done for this week.</p>
            <Button variant="text" quiet type="button" onClick={() => setView("queue")}>
              See queue
            </Button>
          </div>
        ) : (
          <Button
            variant="primary"
            type="button"
            className="continue-btn review-start"
            onClick={() => onOpenNote(nextWeekNote)}
          >
            {review.weekDone === 0 ? "Start" : "Continue"} {IconArrow}
          </Button>
        )}

        {week.length > 0 && (
          <ul className="notes-list review-week-list">
            {week.map((item) => {
              const entry = entryByPath.get(item.path);
              const note = entry?.note;
              const reason =
                item.status === "done"
                  ? item.outcome === "no-change"
                    ? "No change needed"
                    : "Updated"
                  : item.status === "pending"
                    ? entry
                      ? reasonLine(entry)
                      : ""
                    : item.status.replace("-", " ");
              return (
                <li className="note-row" key={item.path}>
                  <ListRow
                    type="button"
                    className={note && note.slug === activeSlug ? "is-active" : undefined}
                    data-note-row={note ? note.slug : undefined}
                    aria-current={note && note.slug === activeSlug ? "page" : undefined}
                    onClick={() => note && onOpenNote(note)}
                    aria-label={`Open ${item.title}, ${item.status}`}
                  >
                    <span
                      className={`row-state${item.status === "done" ? " done-clear" : item.status === "needs-work" || item.status === "uncertain" ? " done-uncertain" : ""}`}
                      aria-hidden="true"
                    >
                      {WEEK_ICON[item.status]}
                    </span>
                    <span className="row-main">
                      <span className="row-title">{item.title}</span>
                      {reason && <span className="row-meta">{reason}</span>}
                    </span>
                    <span className="row-chev row-chev-right" aria-hidden="true">
                      {IconChev}
                    </span>
                  </ListRow>
                  {item.prUrl && (
                    <p className="review-pr-link">
                      <a href={item.prUrl} target="_blank" rel="noopener">
                        Pull request
                      </a>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section aria-label="Review queue">
      <div className="review-week-head">
        <h2 className="review-h">Queue</h2>
        <div className="review-head-controls">
          <Chip
            small
            type="button"
            aria-pressed={filtersActive}
            aria-expanded={filtersOpen}
            onClick={() =>
              setFiltersOpen((open) => {
                if (!open) setSettingsOpen(false);
                return !open;
              })
            }
          >
            Filter{filtersActive ? " · on" : ""}
          </Chip>
          <Chip
            small
            type="button"
            aria-pressed={settingsOpen}
            aria-expanded={settingsOpen}
            onClick={() =>
              setSettingsOpen((open) => {
                if (!open) setFiltersOpen(false);
                return !open;
              })
            }
          >
            Settings
          </Chip>
          <Button
            variant="text"
            quiet
            type="button"
            onClick={() => setView("week")}
          >
            This week
          </Button>
        </div>
      </div>

      {settingsOpen && (
      <div className="review-settings-panel" aria-label="Review settings">
        <p className="review-scope" role="status">
          {vaultTotal > 0 ? (
            <>
              {connected ? "" : "Cached index · "}
              {vaultTotal} notes · {indexedCount} indexed
              {indexing ? " · indexing…" : ""}
              {!connected && liveLoadedAt
                ? ` · saved ${instantLabel(liveLoadedAt.toISOString())}`
                : ""}
            </>
          ) : (
            <>
              Saved pilot notes only ·{" "}
              <Button variant="text" type="button" onClick={goGithub}>
                Connect GitHub for the whole vault
              </Button>
            </>
          )}
          {pendingUpdates > 0 && (
            <>
              {" · "}
              {pendingUpdates} update{pendingUpdates === 1 ? "" : "s"} queued
              {connected && (
                <Button variant="text" type="button" onClick={onSyncUpdates}>
                  Sync now
                </Button>
              )}
            </>
          )}
        </p>
        {updateSyncError && (
          <p className="evidence-error" role="alert">{updateSyncError}</p>
        )}

        <div className="review-week-settings">
          <span className="review-target" role="group" aria-label="Notes per week">
            <Chip
              small
              type="button"
              aria-label="Fewer notes per week"
              disabled={review.state.weeklyTarget <= 1}
              onClick={() =>
                review.setWeeklyTarget(review.state.weeklyTarget - 1, entries)
              }
            >
              −
            </Chip>
            <span aria-label={`${review.state.weeklyTarget} notes per week`}>
              {review.state.weeklyTarget} per week
            </span>
            <Chip
              small
              type="button"
              aria-label="More notes per week"
              disabled={review.state.weeklyTarget >= 10}
              onClick={() =>
                review.setWeeklyTarget(review.state.weeklyTarget + 1, entries)
              }
            >
              +
            </Chip>
          </span>
          {week.length > 0 &&
            (nextWeekNote ? (
              /* Replaces this week's set with no undo (audit P1-10). */
              <ConfirmButton
                variant="text"
                danger
                type="button"
                confirmLabel="Refresh set? Replaces this week — tap again"
                onConfirm={() => review.refreshWeekSet(entries)}
              >
                Refresh set
              </ConfirmButton>
            ) : (
              <Button
                variant="text"
                quiet
                type="button"
                onClick={() => review.refreshWeekSet(entries)}
              >
                {`Pin next ${review.state.weeklyTarget}`}
              </Button>
            ))}
        </div>

        <details className="review-scoring">
          <summary>Scoring</summary>
          <p>
            Score = Stale (0–40: never checked 22, old check 6–18, review due
            passed/near 4–18, no review date 6) + Stub (0–25: short body,
            depth stub, missing standard sections) + Weak (0–25: uncertainties,
            to-review/to-verify, search misses, possible-update flag) +
            Volatility (high 10, medium 4, low 0). Badges show every reason;
            notes not yet indexed score only on known signals.
          </p>
        </details>

        {batches.length > 0 && (
          <details className="review-pilot">
            <summary>Endo pilot batches</summary>
            <Study
              batches={batches}
              batchIdx={batchIdx}
              onBatchIdx={onBatchIdx}
              onOpenNote={(slug) => {
                const note = entries.find((e) => e.note.slug === slug)?.note;
                if (note) onOpenNote(note);
              }}
              goNotes={goNotes}
            />
          </details>
        )}
      </div>
      )}

      <div className="chip-row" role="group" aria-label="Queue lens">
        {LENSES.map((l) => (
          <Chip
            key={l.id}
            small
            type="button"
            aria-pressed={lens === l.id}
            onClick={() => {
              setLens(l.id);
              setVisibleCount(30);
            }}
          >
            {l.label} <span className="chip-count">{lensCounts[l.id]}</span>
          </Chip>
        ))}
      </div>

      {(filtersOpen || filtersActive) && (
        <>
          <div className="review-filters">
            <TextField
              type="search"
              aria-label="Search queue"
              placeholder="Search queue"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(30);
              }}
            />
            <Select
              aria-label="Filter by specialty"
              value={specialtyFilter}
              onChange={(e) => {
                setSpecialtyFilter(e.target.value);
                setVisibleCount(30);
              }}
            >
              <option value="all">All specialties</option>
              {specialties.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </Select>
          </div>
          <div className="chip-row" role="group" aria-label="Filter by type">
            <Chip
              small
              type="button"
              aria-pressed={typeFilter === "all"}
              onClick={() => setTypeFilter("all")}
            >
              All types
            </Chip>
            {types.map((type) => (
              <Chip
                key={type}
                small
                type="button"
                aria-pressed={typeFilter === type}
                onClick={() => setTypeFilter(type)}
              >
                {typeLabel(type)}
              </Chip>
            ))}
          </div>
        </>
      )}

      {visible.length === 0 ? (
        <p className="no-result">
          {lens === "snoozed"
            ? "Nothing snoozed."
            : "No notes match this lens and filters."}
        </p>
      ) : (
        <ul className="notes-list">
          {visible.slice(0, visibleCount).map((entry) => {
            const note = entry.note;
            const snooze = review.state.snoozes[note.repoPath];
            const whyOpen = whyFor === note.repoPath;
            return (
              <li className="note-row" key={note.repoPath}>
                <ListRow
                  type="button"
                  className={note.slug === activeSlug ? "is-active" : undefined}
                  data-note-row={note.slug}
                  aria-current={note.slug === activeSlug ? "page" : undefined}
                  onClick={() => onOpenNote(note)}
                  aria-label={`Open ${note.title}`}
                >
                  <span className="row-main">
                    <span className="row-title">{note.title}</span>
                    <span className="row-meta">
                      {lens === "snoozed" && snooze
                        ? `Snoozed until ${dueLabel(snooze.until)}`
                        : reasonLine(entry)}
                    </span>
                  </span>
                  <span className="row-chev row-chev-right" aria-hidden="true">
                    {IconChev}
                  </span>
                </ListRow>
                <div className="review-row-foot">
                  <span className="review-row-left">
                    <Button
                      variant="text"
                      quiet
                      type="button"
                      aria-expanded={whyOpen}
                      aria-label={`Why ${note.title} is queued`}
                      onClick={() => setWhyFor(whyOpen ? null : note.repoPath)}
                    >
                      Why
                    </Button>
                    <Button
                      variant="text"
                      quiet
                      type="button"
                      aria-label={`Evidence for ${note.title}`}
                      onClick={() => onEvidence(note)}
                    >
                      Evidence
                    </Button>
                    <Button
                      variant="text"
                      quiet
                      type="button"
                      aria-label={`Edit ${note.title}`}
                      onClick={() => onEdit(note)}
                    >
                      Edit
                    </Button>
                  </span>
                  {pinSnooze(entry)}
                </div>
                {whyOpen && whyPanel(entry)}
              </li>
            );
          })}
        </ul>
      )}
      {visible.length > visibleCount && (
        <Button
          variant="text"
          type="button"
          className="list-more"
          onClick={() => setVisibleCount((c) => c + 30)}
        >
          Show more ({visible.length - visibleCount} remaining)
        </Button>
      )}
    </section>
  );
}
