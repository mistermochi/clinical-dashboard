/* Moved verbatim from App.tsx (refactor Pass 2): lines 3369-3802. */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Flag,
  FolderOpen,
  HelpCircle,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react";
import { api } from "../../api";
import { Highlighted, dueLabel, githubUrl, normText } from "../../app/helpers";
import { invalidateServerState, useAsyncAction } from "../../app/server-state";
import { type CaptureInput, type CaptureResult, type DisplayNote, type Notice, type Outcome } from "../../app/types";
import { ShadcnButton } from "../../components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { type GithubConnection, addMonths, reviewMonthsFor, todayLocal } from "../../github/base";
import { type InboxIssue, createInboxIssue, createIssue, specialtyLabel } from "../../github/inbox";
import { createReviewPullRequest } from "../../github/panel-prs";
import { headingSlug } from "../../markdown";
import { Button, ConfirmButton, Sheet, useTwoTapConfirm } from "../../ui/primitives";
import { preloadEditorChunk } from "../editor/preload";
import { inferDepth } from "../review/queue";
import {
  type ReviewOutcome,
  type ReviewStateApi,
} from "../review/review-state";
import { FlagBanner, Meta } from "./flag-banner";
import { NoteSidebarOps } from "./note-sidebar";
import { OriginalBody } from "./original-body";
import { RelatedNotes } from "./related";

const CaptureForm = lazy(() =>
  import("../inbox/capture-form").then((m) => ({ default: m.CaptureForm })),
);

export function NotePage({
  note,
  allNotes,
  github,
  issues,
  study,
  studyProgress,
  query,
  heading,
  review,
  onEdit,
  onCaptureSource,
  onRevealInNotes,
  onOpenNote,
  onAdvance,
  onNotice,
  onInboxChanged,
  onCapture,
  onAppendCapture,
  ensureBody,
  bodyLoading,
  bodyError,
  sidebarSlot,
  onCloseSidebar,
  onOpenIssue,
}: {
  note: DisplayNote;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  issues: InboxIssue[] | null;
  study: boolean;
  studyProgress?: { current: number; total: number } | null;
  query?: string;
  heading?: string;
  review: ReviewStateApi;
  onEdit: (note: DisplayNote, reviewContext: boolean) => void;
  onCaptureSource: (note: DisplayNote, initialInput?: string) => void;
  onRevealInNotes: (note: DisplayNote) => void;
  onOpenNote: (slug: string, heading?: string) => void;
  onAdvance: (note: DisplayNote, outcome: Outcome) => void;
  onNotice: (notice: Notice) => void;
  onInboxChanged: () => void;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onAppendCapture: (issue: InboxIssue, input: CaptureInput) => Promise<CaptureResult>;
  ensureBody: (note: DisplayNote, force?: boolean) => void;
  bodyLoading: boolean;
  bodyError: string | null;
  sidebarSlot: HTMLElement | null;
  onCloseSidebar: () => void;
  onOpenIssue?: (issue: InboxIssue) => void;
}) {
  const [showCapture, setShowCapture] = useState(false);
  const [captureDirty, setCaptureDirty] = useState(false);
  const [gapsOpen, setGapsOpen] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ghBusy, setGhBusy] = useState(false);
  const [fallback, setFallback] = useState<Outcome | null>(null);
  const doneConfirm = useTwoTapConfirm(note.slug);
  const scrolledRef = useRef(false);

  const linkedOpenIssues = useMemo(() => {
    if (!issues) return [];
    const pathLower = note.repoPath.toLowerCase();
    const titleNorm = normText(note.title);
    return issues.filter((issue) => {
      if (issue.state !== "open") return false;
      if (issue.linkedNotePath && issue.linkedNotePath.toLowerCase() === pathLower)
        return true;
      if (issue.linkedNoteTitle && normText(issue.linkedNoteTitle) === titleNorm)
        return true;
      return false;
    });
  }, [issues, note.repoPath, note.title]);

  const totalOpenGaps = linkedOpenIssues.length + note.uncertainties.length;

  useEffect(() => {
    if (note.vault && !note.bodyLoaded) ensureBody(note);
  }, [note, ensureBody]);

  // Land on the linked heading, or the first search match, once readable.
  useEffect(() => {
    if (scrolledRef.current) return;
    if (heading && note.vault && !note.bodyLoaded)
      return;
    const timer = setTimeout(() => {
      const target = heading
        ? document.querySelector(`[data-md-heading="${headingSlug(heading)}"]`)
        : query
          ? document.querySelector(".note-page-body mark")
          : null;
      if (target) {
        scrolledRef.current = true;
        const rect = target.getBoundingClientRect();
        if (heading || rect.top > window.innerHeight * 0.8 || rect.top < 70)
          target.scrollIntoView({ block: heading ? "start" : "center" });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [heading, query, note]);

  const record = useAsyncAction({
    mutationFn: (args: {
      outcome: Outcome;
      uncertaintyText?: string;
      uncertaintyContext?: string;
      priorityHigh?: boolean;
      queueOutbox?: boolean;
      reviewDueOverride?: string;
      evidenceLastCheckedOverride?: string;
    }) =>
      api.recordOutcome({
        noteId: note.id,
        outcome: args.outcome,
        uncertaintyText: args.uncertaintyText,
        uncertaintyContext: args.uncertaintyContext,
        priorityHigh: args.priorityHigh,
        queueOutbox: args.queueOutbox,
        reviewDueOverride: args.reviewDueOverride,
        evidenceLastCheckedOverride: args.evidenceLastCheckedOverride,
      }),
    onError: (e) =>
      setActionError(e instanceof Error ? e.message : "Could not save. Try again."),
  });
  const busy = record.isPending || ghBusy;

  const reviewOutcomeFor = (outcome: Outcome): ReviewOutcome =>
    outcome === "done"
      ? "no-change"
      : outcome === "needs_update"
        ? "needs-work"
        : outcome;

  const afterOutcome = async (outcome: Outcome, prUrl?: string) => {
    setActionError(null);
    setFallback(null);
    review.recordOutcome(note, reviewOutcomeFor(outcome), { prUrl });
    await invalidateServerState();
    if (study) onAdvance(note, outcome);
  };

  /** Offline Done for a vault note: queue a no-change update PR. */
  const queueNoChangePr = async () => {
    const volatility =
      note.volatility === "high" || note.volatility === "low"
        ? note.volatility
        : "medium";
    await api.queueUpdatePr({
      noteId: note.id > 0 ? note.id : null,
      noteSlug: note.slug,
      noteTitle: note.title,
      notePath: note.repoPath,
      outcome: "no-change",
      editedBody: null,
      baseBody: note.body ?? null,
      blobSha: note.sha ?? null,
      mainBlobSha: note.sha ?? null,
      references: [],
      evidenceSourceAdditions: [],
      practiceChange: "",
      reviewDue: addMonths(todayLocal(), reviewMonthsFor(volatility)),
      reviewDueEdited: false,
      bumpReviewDates: true,
      volatility,
      depth: inferDepth(note),
      specialty: note.folderSpecialty || note.specialty,
      setActive: false,
    });
  };

  const queueNeedsUpdate = async () => {
    await api.queueInboxCapture({
      kind: "uncertainty",
      question: `Update needed: ${note.title}`,
      context: `Marked as needing an update on ${todayLocal()}. Evidence last checked: ${note.evidenceLastChecked ?? "never"}.`,
      noteTitle: note.title,
      notePath: note.repoPath,
      specialty: note.folderSpecialty || note.specialty || undefined,
    });
  };

  /**
   * Connected: Done opens a frontmatter PR (any note), Uncertain a
   * labelled Inbox issue, Needs update an evidence issue; pilot
   * outcomes then save locally without queueing. Offline: pilot
   * outcomes save + queue as before; vault Done queues a no-change
   * update PR, Needs update queues an Inbox capture. Uncertain queues
   * automatically if GitHub is unreachable — capture never blocks.
   * Every outcome also lands in the on-device review session/week set.
   */
  const performOutcome = async (
    outcome: Outcome,
    capture?: { text: string; context: string; priorityHigh: boolean },
  ): Promise<void> => {
    setActionError(null);
    setFallback(null);
    const pilot = note.id > 0;
    if (outcome === "uncertain" && !pilot) {
      await onCapture({
        kind: "uncertainty",
        question: capture?.text ?? "",
        context: capture?.context ?? "",
        priorityHigh: capture?.priorityHigh ?? false,
        note,
      });
      await afterOutcome(outcome);
      return;
    }
    if (!github || outcome === "skipped") {
      if (pilot) {
        await record.mutateAsync({
          outcome,
          uncertaintyText: capture?.text,
          uncertaintyContext: capture?.context || undefined,
          priorityHigh: capture?.priorityHigh,
        });
      } else if (outcome === "done") {
        await queueNoChangePr();
        onNotice({
          text: `Review queued for ${note.title} — opens as a PR when GitHub connects.`,
        });
      } else if (outcome === "needs_update") {
        await queueNeedsUpdate();
        onNotice({ text: "Queued — opens in Inbox when GitHub connects." });
      }
      await afterOutcome(outcome);
      return;
    }
    setGhBusy(true);
    try {
      if (outcome === "done") {
        const checked = todayLocal();
        const reviewDue = addMonths(checked, reviewMonthsFor(note.volatility));
        const pr = await createReviewPullRequest(github, note, checked, reviewDue);
        onNotice({
          text: `PR opened — review due ${dueLabel(reviewDue)}.`,
          url: pr.url,
          urlLabel: `PR #${pr.number}`,
        });
        if (pilot)
          await record.mutateAsync({
            outcome,
            queueOutbox: false,
            reviewDueOverride: reviewDue,
            evidenceLastCheckedOverride: checked,
          });
        await afterOutcome(outcome, pr.url);
        return;
      } else if (outcome === "uncertain") {
        const issue = await createInboxIssue(github, {
          kind: "uncertainty",
          question: capture?.text ?? "",
          context: capture?.context ?? "",
          priorityHigh: capture?.priorityHigh ?? false,
          noteTitle: note.title,
          notePath: note.repoPath,
          specialty: note.folderSpecialty || note.specialty,
        });
        onNotice({ text: "Added to Inbox.", url: issue.url, urlLabel: `Issue #${issue.number}` });
        onInboxChanged();
        await record.mutateAsync({
          outcome,
          uncertaintyText: capture?.text,
          uncertaintyContext: capture?.context || undefined,
          priorityHigh: capture?.priorityHigh,
          queueOutbox: false,
        });
      } else {
        const issue = await createIssue(
          github,
          `Update needed: ${note.title}`,
          [
            `**${note.title}** (\`${note.repoPath}\`) marked as needing an update on ${todayLocal()}.`,
            "",
            `- Evidence last checked: ${note.evidenceLastChecked ?? "never"}`,
            `- Review due: ${note.reviewDue || "not set"}`,
            `- Volatility: ${note.volatility || "not set"}`,
          ].join("\n"),
          [
            "needs-update",
            ...(specialtyLabel(note.folderSpecialty || note.specialty)
              ? [specialtyLabel(note.folderSpecialty || note.specialty) as string]
              : []),
          ],
        );
        onNotice({ text: "Update issue opened.", url: issue.url, urlLabel: `Issue #${issue.number}` });
        if (pilot) await record.mutateAsync({ outcome, queueOutbox: false });
      }
      await afterOutcome(outcome);
    } catch (e) {
      if (outcome === "uncertain" && pilot) {
        onNotice({ text: "Queued — opens in Inbox when GitHub connects." });
        await record.mutateAsync({
          outcome,
          uncertaintyText: capture?.text,
          uncertaintyContext: capture?.context || undefined,
          priorityHigh: capture?.priorityHigh,
        });
        await afterOutcome(outcome);
      } else {
        setActionError(e instanceof Error ? e.message : "GitHub request failed. Try again.");
        setFallback(outcome);
        throw e;
      }
    } finally {
      setGhBusy(false);
    }
  };

  /** Queue-instead fallback after a GitHub failure. */
  const queueFallback = async (outcome: Outcome) => {
    if (note.id > 0) {
      await record.mutateAsync({ outcome });
    } else if (outcome === "done") {
      await queueNoChangePr();
    } else if (outcome === "needs_update") {
      await queueNeedsUpdate();
    }
    await afterOutcome(outcome);
  };

  /** Capture sheet submit: Study records the outcome and advances. */
  const submitCapture = async (input: CaptureInput): Promise<CaptureResult> => {
    if (study) {
      await performOutcome("uncertain", {
        text: input.question,
        context: input.context,
        priorityHigh: input.priorityHigh,
      });
      return { status: "queued" };
    }
    return onCapture(input);
  };
  const appendCapture = async (
    issue: InboxIssue,
    input: CaptureInput,
  ): Promise<CaptureResult> => {
    const result = await onAppendCapture(issue, input);
    if (study) {
      if (note.id > 0)
        await record.mutateAsync({
          outcome: "uncertain",
          uncertaintyText: input.question,
          uncertaintyContext: input.context || undefined,
          priorityHigh: input.priorityHigh,
          queueOutbox: false,
        });
      await afterOutcome("uncertain");
    }
    return result;
  };

  return (
    <article className="note-page">
      <Meta note={note} openGapCount={totalOpenGaps} />
      <h1 className="note-title text-balance">
        <Highlighted text={note.title} query={query} />
      </h1>

      {/* Quiet inline action strip on tablet/desktop (phone keeps Edit/Actions in header + sticky bar). */}
      <div className="-mt-1 mb-6 hidden flex-wrap items-center gap-1.5 md:flex">
        {study ? (
          <ShadcnButton
            type="button"
            variant={doneConfirm.armed ? "default" : "outline"}
            size="sm"
            disabled={busy}
            data-confirming={doneConfirm.armed || undefined}
            onBlur={doneConfirm.disarm}
            onClick={() =>
              doneConfirm.tap(() => void performOutcome("done").catch(() => {}))
            }
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            <Check className="size-3.5" aria-hidden="true" />
            {doneConfirm.armed
              ? "Done? Tap again"
              : ghBusy
                ? "Working…"
                : "Done"}
          </ShadcnButton>
        ) : (
          <ShadcnButton
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onPointerEnter={() => preloadEditorChunk()}
            onFocus={() => preloadEditorChunk()}
            onClick={() => onEdit(note, false)}
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            <Pencil className="size-3.5" aria-hidden="true" />
            Edit
          </ShadcnButton>
        )}
        <ShadcnButton
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => setShowCapture(true)}
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          <HelpCircle className="size-3.5" aria-hidden="true" />
          Log gap
        </ShadcnButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ShadcnButton
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="More note options"
            >
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </ShadcnButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {study ? (
              <DropdownMenuItem onSelect={() => onEdit(note, true)}>
                <Pencil className="size-3.5" aria-hidden="true" />
                Edit note
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => void performOutcome("done").catch(() => {})}
              >
                <Check className="size-3.5" aria-hidden="true" />
                Mark reviewed (Done)
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              disabled={busy}
              onSelect={() => void performOutcome("needs_update").catch(() => {})}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Needs update
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                const selected = window.getSelection()?.toString().trim() ?? "";
                onCaptureSource(note, selected);
              }}
            >
              <Link2 className="size-3.5" aria-hidden="true" />
              Capture source
            </DropdownMenuItem>
            {study && (
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => void performOutcome("skipped").catch(() => {})}
              >
                <ArrowRight className="size-3.5" aria-hidden="true" />
                Skip to next note
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onRevealInNotes(note)}>
              <FolderOpen className="size-3.5" aria-hidden="true" />
              Reveal in Notes
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={githubUrl(note)} target="_blank" rel="noopener">
                <ExternalLink className="size-3.5" aria-hidden="true" />
                Open on GitHub
              </a>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <FlagBanner note={note} github={github} onNotice={onNotice} />

      <div className="note-page-body">
        <OriginalBody
          note={note}
          query={query}
          allNotes={allNotes}
          onOpenNote={onOpenNote}
          bodyLoading={bodyLoading}
          bodyError={bodyError}
          onRetryBody={() => ensureBody(note, true)}
        />
      </div>

      {totalOpenGaps > 0 && (
        <section
          className="mt-8 rounded-lg border border-border bg-card p-3.5"
          aria-label="Open knowledge gaps"
        >
          <Collapsible open={gapsOpen} onOpenChange={setGapsOpen}>
            <div className="flex items-center justify-between gap-2">
              <CollapsibleTrigger className="flex flex-1 cursor-pointer items-center gap-1.5 text-left text-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
                {gapsOpen ? (
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span>{`Open gaps (${totalOpenGaps})`}</span>
              </CollapsibleTrigger>
              <ShadcnButton
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setShowCapture(true)}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Log gap
              </ShadcnButton>
            </div>
            <CollapsibleContent>
              <ul className="mt-2 flex flex-col divide-y divide-border">
                {linkedOpenIssues.map((issue) => (
                  <li key={`issue-${issue.number}`}>
                    {onOpenIssue ? (
                      <button
                        type="button"
                        onClick={() => onOpenIssue(issue)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 py-2 text-left text-sm transition-colors hover:bg-accent/50 rounded-sm px-1.5 -mx-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="min-w-0 truncate text-foreground">
                          {issue.title}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                          {issue.priorityHigh && (
                            <span className="inline-flex items-center gap-0.5 font-medium text-destructive">
                              <Flag className="size-3" aria-hidden="true" />
                              High
                            </span>
                          )}
                          <span>{`#${issue.number}`}</span>
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </span>
                      </button>
                    ) : (
                      <div className="flex items-center justify-between gap-3 py-2 text-sm">
                        <span className="min-w-0 truncate text-foreground">
                          {issue.title}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {`#${issue.number}`}
                        </span>
                      </div>
                    )}
                  </li>
                ))}
                {note.uncertainties.map((u) => (
                  <li key={`u-${u.id}`} className="py-2 text-sm text-foreground">
                    {u.text}
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        </section>
      )}

      <RelatedNotes
        note={note}
        allNotes={allNotes}
        onOpen={(target) => onOpenNote(target.slug)}
      />
      {/* Review session outcome bar (audit P0-6): on phone the
          decision must not hide behind the panel icon. Sticky at
          the note foot, visible without opening the drawer;
          desktop keeps the sidebar actions (CSS hides this). */}
      {study && (
        <div className="study-outcome-bar">
          {(actionError || fallback) && (
            <p className="study-outcome-error" role="alert">
              <span>{actionError}</span>
              {fallback && (
                <Button
                  variant="text"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const outcome = fallback;
                    setFallback(null);
                    void queueFallback(outcome).catch(() => {});
                  }}
                >
                  Queue instead
                </Button>
              )}
            </p>
          )}
          <div
            className="study-outcome-actions"
            role="group"
            aria-label="Review outcome"
          >
            {studyProgress && (
              <span
                className="study-progress"
                aria-label={`Note ${studyProgress.current} of ${studyProgress.total} this week`}
              >
                {studyProgress.current} of {studyProgress.total}
              </span>
            )}
            {/* Done opens/queues a review PR (audit P1-10): two
                taps on the same bar button, so the session flow
                stays put — first tap arms, second records. */}
            <ConfirmButton
              variant="primary"
              type="button"
              disabled={busy}
              resetKey={note.slug}
              confirmLabel="Done? Tap again"
              onConfirm={() =>
                void performOutcome("done").catch(() => {})
              }
            >
              {ghBusy ? "Working…" : "Done"}
            </ConfirmButton>
            <Button
              variant="quiet"
              type="button"
              disabled={busy}
              onClick={() => setShowCapture(true)}
            >
              Uncertain
            </Button>
            <Button
              variant="quiet"
              type="button"
              disabled={busy}
              onClick={() =>
                void performOutcome("skipped").catch(() => {})
              }
            >
              Skip
            </Button>
          </div>
        </div>
      )}

      {/* Every note action lives in the right sidebar (desktop) /
          full-page drawer (phone) — nothing floats over the note,
          and there is no view switch: Evidence is a sidebar
          section below Properties. Opening a sheet closes the
          drawer; outcomes close it only on success, so a failure
          keeps its error and Queue-instead fallback in view. */}
      {sidebarSlot &&
        createPortal(
          <NoteSidebarOps
            noteSlug={note.slug}
            study={study}
            busy={busy}
            ghBusy={ghBusy}
            error={actionError}
            hasFallback={Boolean(fallback)}
            onQueueFallback={() => {
              const outcome = fallback;
              if (!outcome) return;
              setFallback(null);
              void queueFallback(outcome)
                .then(() => onCloseSidebar())
                .catch(() => {});
            }}
            onDismissError={() => {
              setActionError(null);
              setFallback(null);
            }}
            onPrimary={() => {
              if (study)
                void performOutcome("done")
                  .then(() => onCloseSidebar())
                  .catch(() => {});
              else {
                onCloseSidebar();
                onEdit(note, false);
              }
            }}
            onUncertain={() => {
              onCloseSidebar();
              setShowCapture(true);
            }}
            onSecondary={() => {
              if (study) {
                onCloseSidebar();
                onEdit(note, true);
              } else
                void performOutcome("done")
                  .then(() => onCloseSidebar())
                  .catch(() => {});
            }}
            onSource={() => {
              const selected =
                window.getSelection()?.toString().trim() ?? "";
              onCloseSidebar();
              onCaptureSource(note, selected);
            }}
            onNeedsUpdate={() =>
              void performOutcome("needs_update")
                .then(() => onCloseSidebar())
                .catch(() => {})
            }
            onSkip={() =>
              void performOutcome("skipped")
                .then(() => onCloseSidebar())
                .catch(() => {})
            }
            onReveal={() => {
              onCloseSidebar();
              onRevealInNotes(note);
            }}
          />,
          sidebarSlot,
        )}
      {showCapture && (
        <Sheet
          label={`Uncertain about ${note.title}`}
          title="Uncertainty"
          dirty={captureDirty}
          discardMessage="Discard this question?"
          onClose={() => setShowCapture(false)}
        >
          <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
            <CaptureForm
              note={note}
              connected={Boolean(github)}
              issues={issues}
              hideKind={study}
              submitLabel={study ? "Log and continue" : undefined}
              secondaryLabel={study ? "Log and stay" : undefined}
              onSecondary={study ? onCapture : undefined}
              onSubmit={submitCapture}
              onAppend={appendCapture}
              onCancel={() => setShowCapture(false)}
              onDirtyChange={setCaptureDirty}
            />
          </Suspense>
        </Sheet>
      )}
    </article>
  );
}

/* ---------- lookup ---------- */
