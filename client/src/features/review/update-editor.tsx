/* The one note editor (Simplify Phase B): full-page visual
 * editing, then a review step with an exact diff before anything is
 * submitted. Plain edit shows no review clutter; opened from Review
 * or with a non-empty basket, the review step adds the outcome row,
 * basket references and the practice-change line. Connected: one
 * update PR. Offline: queued in the outbox (update_pr) and synced on
 * connect. Needs more work: uncertainty issue created or updated,
 * note stays queued. */
import "./review.css";
import { api } from "../../api";
import { dueLabel } from "../../app/helpers";
import { type DisplayNote, type Notice } from "../../app/types";
import { type EvidenceItem, obsidianReference } from "../../evidence";
import {
  type GithubConnection,
  type InboxIssue,
  type MergeContext,
  PRACTICE_LOG_PATH,
  UpdateMergeNeededError,
  addIssueComment,
  addMonths,
  appendPracticeChange,
  createInboxIssue,
  createUpdatePullRequest,
  fetchRepoFile,
  parseFrontmatter,
  reviewMonthsFor,
  slugify,
  todayLocal,
} from "../../github";
import { IconBack, IconCheck, IconExt } from "../../ui/icons";
import {
  Button,
  IconButton,
  SegmentedToggle,
  Select,
  TextField,
} from "../../ui/primitives";
import {
  type InsertMode,
  placeInsert,
  recallCursor,
  rememberCursor,
} from "../../lib/openrouter";
import { useBasket } from "../evidence/basket-store";
import { DiffReview, DiscardDraftButton } from "../editor/diff-review";
import {
  blobToBase64,
  removeEmbedReference,
} from "../editor/image-pipeline";
import {
  EditorBanner,
  MarkdownEditor,
  PendingImagesBar,
} from "../editor/markdown-editor";
import { getField } from "../editor/properties";
import { PropertiesEditor } from "../editor/properties-editor";
import { savePanelPr } from "../editor/pr-record";
import { useEditorSession } from "../editor/use-editor-session";
import {
  editorBumpsReviewDates,
  editorShowsContext,
} from "./editor-context";
import { inferDepth } from "./queue";
import { type ReviewOutcome, type ReviewStateApi } from "./review-state";
import {
  type EditorOutcome,
  type MergeOverlay,
  buildMergeOverlay,
  buildUpdatePreview,
  computePropertyOverrides,
  editorOutcomeLabel,
  isDuplicateEvidence,
} from "./update-preview";
import { invalidateServerState } from "../../app/server-state";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";

const MergeReview = lazy(() =>
  import("../editor/merge-review").then((m) => ({ default: m.MergeReview })),
);

export function evidenceSourceLabel(item: EvidenceItem): string {
  return [
    item.issuer ? `${item.issuer} — ` : "",
    item.title,
    item.year ? ` (${item.year})` : "",
    item.doi ? ` doi:${item.doi}` : item.url ? ` ${item.url}` : "",
  ].join("");
}

export function UpdateEditor({
  note,
  allNotes,
  github,
  reviewContext,
  issues,
  review,
  onNotice,
  onClose,
  onDone,
  onInboxChanged,
  ensureBody,
  bodyLoading,
  initialInsert,
  onOpenNote,
}: {
  note: DisplayNote;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  /** Opened from Review: review step shows outcome/references/practice. */
  reviewContext: boolean;
  issues: InboxIssue[] | null;
  review: ReviewStateApi;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
  /** Outcome recorded; advance the review session if one is running. */
  onDone: (outcome: ReviewOutcome) => void;
  onInboxChanged: () => void;
  ensureBody: (note: DisplayNote, force?: boolean) => void;
  bodyLoading: boolean;
  /** Copilot reply to place into the draft once, on explicit tap in
   *  the sidebar. Applied only after draft restore settles, then it
   *  is ordinary draft text through diff review — never auto-saved. */
  initialInsert?: { mode: InsertMode; text: string } | null;
  /** Follow a wikilink from inside the editor (draft flushed first). */
  onOpenNote?: (slug: string, heading?: string) => void;
}) {
  const basket = useBasket();
  const today = todayLocal();
  const [outcome, setOutcome] = useState<EditorOutcome>("updated");
  const [step, setStep] = useState<"edit" | "preview" | "merge">("edit");
  const [mergeContext, setMergeContext] = useState<MergeContext | null>(null);
  const [mergeOverlay, setMergeOverlay] = useState<MergeOverlay | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [practiceChange, setPracticeChange] = useState("");
  const [volatility, setVolatility] = useState(
    note.volatility || "medium",
  );
  const [depth, setDepth] = useState<"stub" | "core">(inferDepth(note));
  const [setActive, setSetActive] = useState(false);
  const [reviewDue, setReviewDue] = useState(
    addMonths(today, reviewMonthsFor(note.volatility || "medium")),
  );
  const dueTouched = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmFlagged, setConfirmFlagged] = useState(false);
  const [logState, setLogState] = useState<
    | { kind: "unknown" }
    | { kind: "ok"; raw: string }
    | { kind: "error"; message: string }
  >({ kind: "unknown" });

  // Editor session: snapshot at the base-branch head (connected) or the
  // saved copy (disconnected), draft restore + autosave on this device.
  // The snapshot raw drives the diff preview, byte for byte.
  const editor = useEditorSession({
    note,
    github,
    onSnapshot: (snapshot) => {
      setRaw(snapshot.raw);
      const parsed = parseFrontmatter(snapshot.raw);
      if (parsed.fields.volatility && !note.volatility)
        setVolatility(parsed.fields.volatility);
      if (parsed.fields.depth === "stub" || parsed.fields.depth === "core")
        setDepth(parsed.fields.depth);
    },
  });
  const bodyText = editor.text;
  const baseBody = editor.originalText;

  const insertAppliedRef = useRef(false);
  const [insertPending, setInsertPending] = useState(
    Boolean(initialInsert?.text.trim()),
  );
  useEffect(() => {
    if (!initialInsert?.text.trim() || insertAppliedRef.current) return;
    if (!editor.restoreSettled || !editor.bodyKnown) return;
    insertAppliedRef.current = true;
    editor.setText(
      placeInsert(
        editor.text,
        initialInsert.text,
        initialInsert.mode,
        initialInsert.mode === "cursor" ? recallCursor(note.repoPath) : null,
      ),
    );
    setInsertPending(false);
    onNotice({
      text:
        initialInsert.mode === "cursor"
          ? "Copilot text inserted at the cursor in your draft — review it before submitting."
          : "Copilot text appended to your draft — review it before submitting.",
    });
    // One-shot: editor.text identity changes after applying.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialInsert, editor.restoreSettled, editor.bodyKnown]);

  const session = review.state.sessions[note.repoPath];
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => {
    const items = basket.items;
    const associated = new Set(session?.basketKeys ?? []);
    const hasAssociated = items.some((i) => associated.has(i.key));
    const initial = items.filter((item) => {
      if (isDuplicateEvidence(item, note.body ?? "")) return false;
      if (hasAssociated) return associated.has(item.key);
      const usedFor = review.state.basketUsed[item.key];
      return !usedFor || usedFor === note.repoPath;
    });
    return new Set(initial.map((i) => i.key));
    // Basket/session snapshot at open; later basket changes are the
    // user's explicit checkbox choices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  /* Context sections (outcome, basket references, practice change)
   * only when this edit is part of a review or references are waiting
   * in the basket; a plain edit stays a plain edit. */
  const showContext = editorShowsContext(reviewContext, basket.items.length);
  /* Dates bump only on a Review outcome — a plain edit's diff must
   * show the body change and nothing else (audit P0-4). */
  const bumpReviewDates = editorBumpsReviewDates(reviewContext, outcome);
  const bodyKnown = editor.bodyKnown;
  const selectedItems = basket.items.filter((i) => selectedKeys.has(i.key));
  const flaggedSelected = selectedItems.filter(
    (i) => i.retracted || i.correctionFlag,
  );
  const previewRaw = mergeOverlay?.theirsRaw ?? editor.originalRaw ?? raw;
  const status =
    note.status ||
    (previewRaw ? (parseFrontmatter(previewRaw).fields.status ?? "") : "");

  useEffect(() => {
    if (note.vault && !note.bodyLoaded) ensureBody(note);
  }, [note, ensureBody]);

  // Property-form edits to the fields this sheet also controls win:
  // sync the controls so what is shown is what will be submitted.
  const fmText = editor.frontmatterText;
  const fmOriginal = editor.originalFrontmatterText;
  useEffect(() => {
    if (fmText === fmOriginal) return;
    const changedScalar = (key: string) => {
      const next = getField(fmText, key)?.scalar ?? "";
      const before = getField(fmOriginal, key)?.scalar ?? "";
      return next !== before ? next : null;
    };
    const vol = changedScalar("volatility");
    if (vol) setVolatility(vol);
    const dep = changedScalar("depth");
    if (dep === "stub" || dep === "core") setDepth(dep);
    const due = changedScalar("review_due");
    if (due && /^\d{4}-\d{2}-\d{2}$/.test(due)) {
      dueTouched.current = true;
      setReviewDue(due);
    }
    const st = changedScalar("status");
    if (st !== null) setSetActive(st === "active");
  }, [fmText, fmOriginal]);

  // Practice-log preview: fetch on the preview step when connected.
  useEffect(() => {
    if (step !== "preview" || !practiceChange.trim() || !github) return;
    let cancelled = false;
    fetchRepoFile(github, PRACTICE_LOG_PATH)
      .then((file) => {
        if (!cancelled) setLogState({ kind: "ok", raw: file.raw });
      })
      .catch((e) => {
        if (!cancelled)
          setLogState({
            kind: "error",
            message:
              e instanceof Error ? e.message : "Could not fetch the practice log.",
          });
      });
    return () => {
      cancelled = true;
    };
  }, [step, practiceChange, github]);

  const changeVolatility = (next: string) => {
    setVolatility(next);
    if (!dueTouched.current)
      setReviewDue(addMonths(today, reviewMonthsFor(next)));
  };

  const references = selectedItems.map((item) => obsidianReference(item));
  const sourceAdditions = selectedItems.map(evidenceSourceLabel);
  const theirsBody = mergeOverlay
    ? mergeOverlay.bodyOnly
      ? mergeOverlay.theirsRaw
      : parseFrontmatter(mergeOverlay.theirsRaw).body.trim()
    : null;
  const editedBody = mergeOverlay
    ? mergeOverlay.resolvedBody.trim() !== (theirsBody ?? "").trim()
      ? mergeOverlay.resolvedBody
      : null
    : outcome === "updated" &&
        bodyKnown &&
        bodyText.trim() !== (baseBody ?? "").trim()
      ? bodyText
      : null;

  // Phase 6: property edits ride the frontmatter-overrides path into
  // the atomic commit; malformed originals commit the exact reviewed
  // text instead. Basket additions merge into an edited
  // evidence_sources list rather than being overwritten by it.
  const malformedExact =
    !mergeOverlay &&
    editor.frontmatterChanged &&
    Boolean(editor.frontmatterMalformed);
  const propertyOverrides = computePropertyOverrides({
    mergeOverlay,
    malformedExact,
    frontmatterOverrides: editor.frontmatterOverrides,
    frontmatterText: editor.frontmatterText,
    outcome,
    sourceAdditions,
  });

  const preview = useMemo(
    () =>
      buildUpdatePreview({
        previewRaw,
        mergeOverlay,
        note,
        bodyKnown,
        baseBody,
        editedBody,
        outcome,
        depth,
        volatility,
        setActive,
        today,
        reviewDue,
        bumpReviewDates,
        references,
        sourceAdditions,
        malformedExact,
        propertyOverrides,
        frontmatterText: editor.frontmatterText,
      }),
    // references/sourceAdditions derive from selectedItems each render;
    // keying on selectedKeys + body text keeps this stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      previewRaw, mergeOverlay, note, bodyKnown, baseBody, editedBody, outcome, depth, volatility,
      setActive, today, reviewDue, bumpReviewDates, selectedKeys, basket.items,
      malformedExact, propertyOverrides, editor.frontmatterText,
    ],
  );

  const finish = (reviewOutcome: ReviewOutcome, prUrl?: string) => {
    // The edited body was submitted (PR or queued); the draft is done.
    // Other outcomes keep it — nothing was submitted for the body.
    if (reviewOutcome === "updated") void editor.clearDraft();
    /* A plain edit is not a review: it must not mark the week item
     * done or stamp the reviewed map. Context edits (Review, or
     * basket references waiting) record as before. */
    if (showContext)
      review.recordOutcome(note, reviewOutcome, {
        prUrl,
        basketKeysUsed:
          reviewOutcome === "updated" ? [...selectedKeys] : undefined,
      });
    onClose();
    onDone(reviewOutcome);
  };

  // A no-change review whose merge chose the older body is an update.
  const effectiveOutcome: "updated" | "no-change" =
    mergeOverlay && editedBody
      ? "updated"
      : outcome === "needs-work"
        ? "no-change"
        : outcome;

  const submit = async () => {
    setError(null);
    if (editor.frontmatterError) {
      setError(
        `${editor.frontmatterError} Fix the properties YAML before saving — nothing was committed.`,
      );
      return;
    }
    if (flaggedSelected.length && !confirmFlagged && outcome === "updated") {
      setError(
        `${flaggedSelected.length} selected reference(s) are flagged (retracted/corrected). Tick "Include flagged references" to proceed.`,
      );
      return;
    }
    const submitText = mergeOverlay?.resolvedBody ?? bodyText;
    const pending = editor.pendingForSubmit(submitText);
    if (pending.length && outcome !== "updated" && !mergeOverlay) {
      setError(
        "New images need the Updated outcome so they land in the same PR as the note referencing them.",
      );
      return;
    }
    setBusy(true);
    try {
      const pendingImages = await Promise.all(
        pending.map(async (image) => ({
          path: image.path,
          contentBase64: await blobToBase64(image.blob),
        })),
      );
      if (outcome === "needs-work") {
        const question =
          practiceChange.trim() || `Needs more work: ${note.title}`;
        const context = [
          `Evidence checked ${today} in the review loop; the note needs more work before it can be updated.`,
          ...(selectedItems.length
            ? ["", "Basket references collected:", ...selectedItems.map((i) => `- ${i.title}`)]
            : []),
        ].join("\n");
        if (github) {
          const existing = (issues ?? []).find(
            (i) =>
              i.state === "open" &&
              i.linkedNotePath === note.repoPath &&
              i.kind === "uncertainty",
          );
          if (existing) {
            await addIssueComment(
              github,
              existing.number,
              `**Still needs work** (${today}): ${question}\n\n${context}`,
            );
            onNotice({
              text: `Updated open uncertainty for ${note.title}.`,
              url: existing.url,
              urlLabel: `Issue #${existing.number}`,
            });
          } else {
            const issue = await createInboxIssue(github, {
              kind: "uncertainty",
              question,
              context,
              noteTitle: note.title,
              notePath: note.repoPath,
              specialty: note.folderSpecialty || note.specialty,
            });
            onNotice({
              text: `Uncertainty opened for ${note.title}.`,
              url: issue.url,
              urlLabel: `Issue #${issue.number}`,
            });
          }
          onInboxChanged();
        } else {
          await api.queueInboxCapture({
            kind: "uncertainty",
            question,
            context,
            noteTitle: note.title,
            notePath: note.repoPath,
            specialty: note.folderSpecialty || note.specialty || undefined,
          });
          await invalidateServerState();
          onNotice({ text: "Queued — opens in Inbox when GitHub connects." });
        }
        finish("needs-work");
        return;
      }

      if (github) {
        const pr = await createUpdatePullRequest(github, {
          note,
          outcome: effectiveOutcome,
          editedBody,
          baseBody: mergeOverlay ? theirsBody : bodyKnown ? baseBody : null,
          baseRaw: mergeOverlay
            ? mergeOverlay.bodyOnly
              ? null
              : mergeOverlay.theirsRaw
            : editor.originalRaw,
          ancestorRaw: mergeOverlay
            ? mergeOverlay.ancestorRaw
            : editor.ancestorRaw,
          frontmatterOverrides:
            mergeOverlay?.overrides ?? propertyOverrides,
          combinedWithNewer: Boolean(mergeOverlay),
          exactNoteText:
            mergeOverlay?.exactNoteText ??
            (malformedExact ? preview.built.text : null),
          baseSnapshot: mergeOverlay
            ? mergeOverlay.snapshot
            : editor.snapshotMeta,
          references,
          evidenceSourceAdditions: sourceAdditions,
          practiceChange: practiceChange.trim(),
          checkedDate: today,
          reviewDue,
          bumpReviewDates,
          volatility,
          depth,
          specialty: note.folderSpecialty || note.specialty,
          setActive,
          pendingImages,
        });
        savePanelPr({
          path: note.repoPath,
          branch: pr.branch,
          number: pr.number,
          url: pr.url,
          recordedAt: Date.now(),
        });
        onNotice({
          text:
            (pr.alreadyInPr
              ? `Already in the open PR for ${note.title} — nothing new to save.`
              : pr.reusedPr
                ? `Updated existing PR for ${note.title}${pr.logUpdated ? " (practice log included)" : practiceChange.trim() ? " (practice line in PR body — log fetch failed)" : ""}.`
                : outcome === "updated"
                  ? `Update PR opened for ${note.title}${pr.logUpdated ? " (practice log included)" : practiceChange.trim() ? " (practice line in PR body — log fetch failed)" : ""}.`
                  : `Review PR opened for ${note.title} — no change needed.`) +
            (pr.mergeable === false
              ? " It needs attention on GitHub because the note also changed there."
              : ""),
          url: pr.url,
          urlLabel: `PR #${pr.number}`,
        });
        finish(effectiveOutcome, pr.url);
      } else {
        await api.queueUpdatePr({
          noteId: note.id > 0 ? note.id : null,
          noteSlug: note.slug,
          noteTitle: note.title,
          notePath: note.repoPath,
          outcome: effectiveOutcome,
          editedBody,
          baseBody: mergeOverlay ? theirsBody : bodyKnown ? baseBody : null,
          baseRaw: mergeOverlay
            ? mergeOverlay.bodyOnly
              ? null
              : mergeOverlay.theirsRaw
            : editor.originalRaw,
          ancestorRaw: mergeOverlay
            ? mergeOverlay.ancestorRaw
            : editor.ancestorRaw,
          frontmatterOverrides:
            mergeOverlay?.overrides ?? propertyOverrides ?? undefined,
          combinedWithNewer: Boolean(mergeOverlay),
          exactNoteText:
            mergeOverlay?.exactNoteText ??
            (malformedExact ? preview.built.text : null),
          baseCommitSha: mergeOverlay
            ? mergeOverlay.snapshot.baseCommitSha
            : editor.snapshotMeta.baseCommitSha,
          blobSha: mergeOverlay
            ? mergeOverlay.snapshot.blobSha
            : editor.snapshotMeta.blobSha,
          mainBlobSha: mergeOverlay
            ? mergeOverlay.snapshot.mainBlobSha
            : editor.snapshotMeta.mainBlobSha,
          snapshotBranch: mergeOverlay
            ? mergeOverlay.snapshot.branch
            : editor.snapshotMeta.branch,
          references,
          evidenceSourceAdditions: sourceAdditions,
          practiceChange: practiceChange.trim(),
          reviewDue,
          reviewDueEdited: dueTouched.current,
          bumpReviewDates,
          volatility: (volatility === "high" || volatility === "low"
            ? volatility
            : "medium") as "high" | "medium" | "low",
          depth,
          specialty: note.folderSpecialty || note.specialty,
          setActive,
          pendingImages,
        });
        await invalidateServerState();
        onNotice({
          text: `Update queued for ${note.title} — opens as a PR when GitHub connects.`,
        });
        finish(effectiveOutcome);
      }
    } catch (e) {
      if (e instanceof UpdateMergeNeededError) {
        // Phase 4: combine versions first; draft stays untouched.
        setMergeContext(e.merge);
        setMergeOverlay(null);
        setStep("merge");
        setError(null);
      } else {
        setError(
          e instanceof Error ? e.message : "Could not submit. Try again.",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const outcomeLabel = editorOutcomeLabel({
    mergeOverlay,
    github,
    outcome,
    openPr: editor.openPr,
  });

  const backToEditing = () => {
    if (mergeOverlay) {
      setMergeOverlay(null);
      setMergeContext(null);
    }
    setMergeContext(null);
    setStep("edit");
  };
  const canReview =
    !busy &&
    !editor.frontmatterError &&
    (showContext || editor.changed);

  return (
    <div className="note-editor note-editor--inline" aria-label={`Edit ${note.title}`}>
      <div className="note-editor-head">
        {step !== "edit" && (
          <IconButton
            type="button"
            aria-label="Back to editing"
            onClick={backToEditing}
          >
            {IconBack}
          </IconButton>
        )}
        <Button variant="text" type="button" onClick={onClose}>
          Cancel
        </Button>
        <h2>{note.title}</h2>
        <span className="note-editor-status" role="status">
          {editor.changed
            ? editor.draftSavedAt
              ? `Draft saved ${new Date(editor.draftSavedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
              : "Editing…"
            : ""}
        </span>
        {step === "edit" && (
          <Button
            variant="primary"
            type="button"
            disabled={!canReview}
            onClick={() => setStep("preview")}
          >
            Done
          </Button>
        )}
      </div>

      {step === "merge" && mergeContext ? (
        <div className="note-editor-review">
        <Suspense fallback={<p className="state-msg" role="status">Loading merge review…</p>}>
        <MergeReview
          key={`${mergeContext.snapshot.mainBlobSha}-${mergeContext.snapshot.blobSha}`}
          context={mergeContext}
          noteTitle={note.title}
          onUse={(resolved, diffAgainst) => {
            setMergeOverlay(buildMergeOverlay(mergeContext, resolved, diffAgainst));
            setStep("preview");
          }}
          onAbandon={() => {
            setMergeContext(null);
            setStep("edit");
          }}
        />
        </Suspense>
        </div>
      ) : step === "edit" ? (
        <>
          <EditorBanner session={editor} />
          <PropertiesEditor
            session={editor}
            pilotDefaults={{
              id: slugify(note.title) || note.slug,
              type: note.noteType,
              specialty: note.folderSpecialty || note.specialty,
              depth,
              volatility,
              status: status || undefined,
            }}
            specialties={[
              ...new Set(
                allNotes
                  .map((n) => n.folderSpecialty || n.specialty)
                  .filter(Boolean),
              ),
            ].sort()}
          />
          <PendingImagesBar
            images={editor.pendingImages}
            onRemove={(image) => {
              editor.setText(
                removeEmbedReference(editor.text, image.filename),
              );
              editor.removePendingImage(image.path);
            }}
          />
          {error && (
            <p className="evidence-error note-editor-error" role="alert">{error}</p>
          )}
          {editor.frontmatterError && (
            <p className="evidence-error note-editor-error" role="alert">
              {editor.frontmatterError} Fix the properties YAML to review
              or save.
            </p>
          )}
          {bodyKnown ? (
            <MarkdownEditor
              value={bodyText}
              onChange={editor.setText}
              ariaLabel={`Note body (markdown): ${note.title}`}
              variant="page"
              notes={allNotes}
              repoPath={note.repoPath}
              noteSlug={note.slug}
              pendingImages={editor.pendingImages}
              onAddPendingImages={editor.addPendingImages}
              onCursorChange={(offset) =>
                rememberCursor(note.repoPath, offset)
              }
              onOpenNote={
                onOpenNote
                  ? (slug, heading) => {
                      void editor.flushDraft().then(() =>
                        onOpenNote(slug, heading),
                      );
                    }
                  : undefined
              }
            />
          ) : (
            <p className="note-editor-empty" role="status">
              {insertPending &&
                "Copilot text will be inserted when the note text loads. "}
              {bodyLoading || github
                ? "Loading the full note…"
                : showContext
                  ? "Full note text is not loaded yet — body editing unlocks when indexing reaches it or GitHub connects. References and frontmatter can still be updated from Review."
                  : "Full note text is not on this device yet — connect GitHub or wait for indexing, then edit. Nothing was changed."}
            </p>
          )}
        </>
      ) : (
        <div className="note-editor-review">
          <h3>Review changes</h3>
          {showContext && (
            <>
          <SegmentedToggle role="group" aria-label="Outcome">
            {(
              [
                ["updated", "Updated"],
                ["no-change", "No change needed"],
                ["needs-work", "Needs more work"],
              ] as [EditorOutcome, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={outcome === id}
                onClick={() => setOutcome(id)}
              >
                {label}
              </button>
            ))}
          </SegmentedToggle>
              {outcome === "updated" && (
                <>
          <p className="update-label">
            Basket references ({selectedItems.length} of {basket.items.length} selected)
          </p>
          {basket.items.length === 0 ? (
            <p className="evidence-counts">
              Basket is empty — collect references from Evidence first.
            </p>
          ) : (
            <ul className="update-refs">
              {basket.items.map((item) => {
                const duplicate = isDuplicateEvidence(item, previewRaw ?? bodyText);
                return (
                  <li key={item.key}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selectedKeys.has(item.key)}
                        onChange={(e) =>
                          setSelectedKeys((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(item.key);
                            else next.delete(item.key);
                            return next;
                          })
                        }
                      />
                      <span>
                        {item.title}
                        <span className="row-meta">
                          {[item.issuer ?? item.journal, item.year]
                            .filter(Boolean)
                            .join(" · ")}
                          {duplicate ? " · already in note (skipped)" : ""}
                          {item.retracted
                            ? " · Retracted"
                            : item.correctionFlag
                              ? ` · ${item.correctionFlag}`
                              : ""}
                        </span>
                      </span>
                    </label>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener"
                      aria-label={`Open reference: ${item.title}`}
                    >
                      {IconExt}
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
          {flaggedSelected.length > 0 && (
            <label className="update-check">
              <input
                type="checkbox"
                checked={confirmFlagged}
                onChange={(e) => setConfirmFlagged(e.target.checked)}
              />
              Include flagged references ({flaggedSelected.length})
            </label>
          )}
                </>
              )}
          {outcome === "no-change" && (
            <p className="evidence-counts">
              Frontmatter dates only — body and references unchanged.
            </p>
          )}

          <label className="update-field">
            {outcome === "needs-work"
              ? "What needs work"
              : "Practice change (optional)"}
            <TextField
              value={practiceChange}
              maxLength={300}
              placeholder={
                outcome === "needs-work"
                  ? "What is missing or unclear?"
                  : "What changed in my practice?"
              }
              onChange={(e) => setPracticeChange(e.target.value)}
            />
          </label>

          {outcome !== "needs-work" && (
            <div className="update-grid">
              <label className="update-field">
                Volatility
                <Select
                  aria-label="Volatility"
                  value={volatility}
                  onChange={(e) => changeVolatility(e.target.value)}
                >
                  <option value="high">High — review in 6 months</option>
                  <option value="medium">Medium — 12 months</option>
                  <option value="low">Low — 24 months</option>
                </Select>
              </label>
              <label className="update-field">
                Depth
                <Select
                  aria-label="Depth"
                  value={depth}
                  onChange={(e) =>
                    setDepth(e.target.value === "stub" ? "stub" : "core")
                  }
                >
                  <option value="core">Core</option>
                  <option value="stub">Stub</option>
                </Select>
              </label>
              <label className="update-field">
                Review due
                <TextField
                  type="date"
                  aria-label="Review due date"
                  value={reviewDue}
                  onChange={(e) => {
                    dueTouched.current = true;
                    setReviewDue(e.target.value);
                  }}
                />
              </label>
              <p className="update-field update-checked">
                Evidence checked
                <span>{dueLabel(today)}</span>
              </p>
            </div>
          )}

          {outcome !== "needs-work" && status !== "active" && (
            <label className="update-check">
              <input
                type="checkbox"
                checked={setActive}
                onChange={(e) => setSetActive(e.target.checked)}
              />
              Set status: active{status ? ` (now ${status})` : ""}
            </label>
          )}
            </>
          )}
          {mergeOverlay && (
            <p className="merge-clean-notice" role="status">
              Combined with newer version — review before saving
            </p>
          )}
          <p className="update-label">
            {outcome === "needs-work"
              ? "Uncertainty issue"
              : github
                ? "Pull request preview"
                : "Queued update preview — opens as a PR on connect"}
          </p>
          {outcome === "needs-work" ? (
            <div className="update-diff">
              <p>
                <strong>
                  {practiceChange.trim() || `Needs more work: ${note.title}`}
                </strong>
              </p>
              <p className="row-meta">
                Linked note: {note.repoPath} · note stays in the queue
              </p>
            </div>
          ) : (
            <>
              <DiffReview
                before={preview.rawForPreview}
                after={preview.built.text}
                ariaLabel={`Changes to ${note.title}`}
              />
              {(outcome === "updated" || practiceChange.trim()) && (
              <ul className="update-summary">
                {editor.pendingForSubmit(
                  mergeOverlay?.resolvedBody ?? bodyText,
                ).length > 0 && (
                  <li>
                    Images:{" "}
                    {editor
                      .pendingForSubmit(
                        mergeOverlay?.resolvedBody ?? bodyText,
                      )
                      .map((i) => i.filename)
                      .join(", ")}{" "}
                    — added to assets/ in the same PR
                  </li>
                )}
                {outcome === "updated" && (
                  <li>
                    References: {preview.built.addedRefs} added
                    {preview.built.skippedRefs
                      ? `, ${preview.built.skippedRefs} already present (skipped)`
                      : ""}
                  </li>
                )}
                {practiceChange.trim() && (
                  <li>
                    Practice change: {practiceChange.trim()}
                    {" — "}
                    {!github
                      ? `appended to ${PRACTICE_LOG_PATH} on sync if it can be fetched, else recorded in the PR body`
                      : logState.kind === "ok"
                        ? `appended to ${PRACTICE_LOG_PATH} in this PR`
                        : logState.kind === "error"
                          ? `log fetch failed (${logState.message}) — line goes in the PR body instead`
                          : "checking practice log…"}
                  </li>
                )}
              </ul>
              )}
              {practiceChange.trim() && logState.kind === "ok" && (
                <details className="update-diff-details">
                  <summary>Practice log changes</summary>
                  <DiffReview
                    before={logState.raw}
                    after={appendPracticeChange(
                      logState.raw,
                      today,
                      note.title,
                      practiceChange.trim(),
                    )}
                    ariaLabel="Practice log changes"
                  />
                </details>
              )}
              {!previewRaw && !mergeOverlay && (
                <p className="evidence-counts">
                  Preview from the cached note
                  {github ? "" : " (offline)"} — submit re-checks the
                  current file on GitHub and combines versions if it
                  changed.
                </p>
              )}
            </>
          )}
          {error && (
            <p className="evidence-error" role="alert">{error}</p>
          )}          <div className="update-actions pb-safe">
            <Button
              variant="primary"
              type="button"
              disabled={
                busy || (outcome !== "needs-work" && !preview.model.changed)
              }
              onClick={() => void submit()}
            >
              {IconCheck}
              {busy ? "Working…" : outcomeLabel}
            </Button>
            <Button
              variant="quiet"
              type="button"
              disabled={busy}
              onClick={backToEditing}
            >
              {mergeOverlay ? "Back to draft" : "Back to editing"}
            </Button>
            {editor.changed && !mergeOverlay && (
              <DiscardDraftButton
                disabled={busy}
                onDiscard={() => {
                  editor.discardDraft();
                  setStep("edit");
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
