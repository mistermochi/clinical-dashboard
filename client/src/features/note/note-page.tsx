/* Moved verbatim from App.tsx (refactor Pass 2): lines 3369-3802. */
import { api } from "../../api";
import { Highlighted, dueLabel, githubUrl } from "../../app/helpers";
import { type CaptureInput, type CaptureResult, type DisplayNote, type Notice, type Outcome } from "../../app/types";
import { type GithubConnection, type InboxIssue, addMonths, createInboxIssue, createIssue, createReviewPullRequest, reviewMonthsFor, specialtyLabel, todayLocal } from "../../github";
import { headingSlug } from "../../markdown";
import { IconExt } from "../../ui/icons";
import { Sheet } from "../../ui/primitives";
import { NoteSidebarOps } from "./note-sidebar";
import { inferDepth } from "../review/queue";
import {
  type ReviewOutcome,
  type ReviewStateApi,
} from "../review/review-state";
import { CaptureForm } from "../inbox/capture-form";
import { searchNote } from "../lookup/search";
import { FlagBanner, Meta } from "./flag-banner";
import { RelatedNotes } from "./related";
import { OriginalBody, Summary } from "./summary";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function NotePage({
  note,
  allNotes,
  github,
  issues,
  study,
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
}: {
  note: DisplayNote;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  issues: InboxIssue[] | null;
  /** Opened from the Study queue: outcomes advance to the next note. */
  study: boolean;
  query?: string;
  heading?: string;
  review: ReviewStateApi;
  /** Open the one editor; reviewContext adds outcome/references/practice. */
  onEdit: (note: DisplayNote, reviewContext: boolean) => void;
  /** Capture-to-note with this note preselected (optional quote text). */
  onCaptureSource: (note: DisplayNote, initialInput?: string) => void;
  /** Jump to this note in the Files folder tree. */
  onRevealInNotes: (note: DisplayNote) => void;
  onOpenNote: (slug: string, heading?: string) => void;
  /** Study only: outcome saved, move on (next note or back to the queue). */
  onAdvance: (note: DisplayNote, outcome: Outcome) => void;
  onNotice: (notice: Notice) => void;
  onInboxChanged: () => void;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onAppendCapture: (issue: InboxIssue, input: CaptureInput) => Promise<CaptureResult>;
  ensureBody: (note: DisplayNote, force?: boolean) => void;
  bodyLoading: boolean;
  bodyError: string | null;
  /** Right-sidebar slot: note actions render there (desktop
   *  sidebar; phone full-page drawer), never floating. Per-note
   *  Evidence is a sidebar section below Properties (App-owned),
   *  so the note and its evidence read side by side. */
  sidebarSlot: HTMLElement | null;
  /** Close the sidebar drawer after a choice; a no-op on desktop,
   *  where the sidebar stays beside the note. */
  onCloseSidebar: () => void;
}) {
  const queryClient = useQueryClient();
  const hasSummary = note.summary.length > 0;
  const result = query?.trim() ? searchNote(note, query) : null;
  /* No view switch: the summary (when the note has one) shows
   * first and the original expands inline below it. Heading links
   * and original-only search matches start with it expanded, so
   * the scroll target is visible. */
  const originalStartsOpen =
    !hasSummary ||
    Boolean(heading) ||
    Boolean(result?.matchedOriginal && !result.matchedSummary);
  const [showCapture, setShowCapture] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ghBusy, setGhBusy] = useState(false);
  const [fallback, setFallback] = useState<Outcome | null>(null);
  const scrolledRef = useRef(false);

  useEffect(() => {
    if (note.vault && !note.bodyLoaded) ensureBody(note);
  }, [note, ensureBody]);

  // Land on the linked heading, or the first search match, once readable.
  useEffect(() => {
    if (scrolledRef.current) return;
    if (heading && note.vault && !note.bodyLoaded && !note.excerpt.length)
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

  const record = useMutation({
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
    await queryClient.invalidateQueries({ queryKey: ["state"] });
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
      <Meta note={note} />
      <h1 className="note-title">
        <Highlighted text={note.title} query={query} />
      </h1>
      <FlagBanner note={note} github={github} onNotice={onNotice} />
      <div className="note-page-body">
        {hasSummary ? (
          <>
            <Summary note={note} query={query} allNotes={allNotes} onOpenNote={onOpenNote} />
            <details
              className="note-original-details"
              open={originalStartsOpen || undefined}
            >
              <summary>Original note</summary>
              <OriginalBody
                note={note}
                query={query}
                allNotes={allNotes}
                onOpenNote={onOpenNote}
                bodyLoading={bodyLoading}
                bodyError={bodyError}
                onRetryBody={() => ensureBody(note, true)}
              />
            </details>
          </>
        ) : (
          <OriginalBody
            note={note}
            query={query}
            allNotes={allNotes}
            onOpenNote={onOpenNote}
            bodyLoading={bodyLoading}
            bodyError={bodyError}
            onRetryBody={() => ensureBody(note, true)}
          />
        )}
      </div>
      {note.uncertainties.length > 0 && (
        <div className="logged">
          <h3>Uncertainties</h3>
          <ul>
            {note.uncertainties.map((u) => (
              <li key={u.id}>{u.text}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="note-path">
        <span className="mono">{note.repoPath}</span>
        <a href={githubUrl(note)} target="_blank" rel="noopener">
          GitHub {IconExt}
        </a>
      </p>
      <RelatedNotes
        note={note}
        allNotes={allNotes}
        onOpen={(target) => onOpenNote(target.slug)}
      />

      {/* Every note action lives in the right sidebar (desktop) /
          full-page drawer (phone) — nothing floats over the note,
          and there is no view switch: Evidence is a sidebar
          section below Properties. Opening a sheet closes the
          drawer; outcomes close it only on success, so a failure
          keeps its error and Queue-instead fallback in view. */}
      {sidebarSlot &&
        createPortal(
          <NoteSidebarOps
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
              onCloseSidebar();
              onCaptureSource(note);
            }}
            onCaptureQuote={() => {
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
          onClose={() => setShowCapture(false)}
        >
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
            />
        </Sheet>
      )}
    </article>
  );
}

/* ---------- lookup ---------- */
