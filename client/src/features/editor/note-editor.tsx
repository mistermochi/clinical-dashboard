/* Unified note editor (MDXEditor-only): handles both live/review
 * edits (draft session, properties, diff/merge review, PR/queue submit)
 * and staged file edits inside the exact same .note-editor--inline
 * shell, PropertiesEditor, and full-page MarkdownEditor (MDXEditor). */
import "../review/review.css";
import { api } from "../../api";
import { dueLabel } from "../../app/helpers";
import { type DisplayNote, type Notice } from "../../app/types";
import type { EvidenceItem } from "../../evidence/types";
import { obsidianReference } from "../../evidence/citations";

import {
  type GithubConnection,
  addMonths,
  reviewMonthsFor,
  slugify,
  todayLocal,
} from "../../github/base";
import {
  type InboxIssue,
  addIssueComment,
  createInboxIssue,
} from "../../github/inbox";
import {
  PRACTICE_LOG_PATH,
  appendPracticeChange,
  parseFrontmatter,
} from "../../github/frontmatter";
import {
  UpdateMergeNeededError,
  createUpdatePullRequest,
} from "../../github/update-pr";
import { fetchRepoFile } from "../../github/panel-prs";

import { createPortal } from "react-dom";
import { AlertCircle, Check, ChevronLeft, ExternalLink, SlidersHorizontal } from "lucide-react";
import { ShadcnButton } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { cn } from "../../lib/utils";
import { Select } from "../../ui/primitives";
import {
  type InsertMode,
  placeInsert,
  recallCursor,
  rememberCursor,
} from "../../lib/openrouter";
import { useBasket } from "../evidence/basket-store";
import {
  editorBumpsReviewDates,
  editorShowsContext,
} from "../review/editor-context";
import { inferDepth } from "../review/queue";
import {
  type ReviewOutcome,
  type ReviewStateApi,
} from "../review/review-state";
import {
  type EditorOutcome,
  type MergeOverlay,
  buildMergeOverlay,
  buildUpdatePreview,
  computePropertyOverrides,
  editorOutcomeLabel,
  isDuplicateEvidence,
} from "../review/update-preview";
import { invalidateServerState } from "../../app/server-state";
import { DiffReview, DiscardDraftButton } from "./diff-review";
import {
  blobToBase64,
  removeEmbedReference,
} from "./image-pipeline";
import {
  EditorBanner,
  MarkdownEditor,
  PendingImagesBar,
} from "./markdown-editor";
import type { MergeContext } from "./merge";
import {
  composeNote,
  getField,
  splitFrontmatter,
  validateFrontmatterInner,
} from "./properties";
import { PropertiesEditor } from "./properties-editor";
import { savePanelPr } from "./pr-record";
import { useEditorSession } from "./use-editor-session";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";

const MergeReview = lazy(() =>
  import("./merge-review").then((m) => ({ default: m.MergeReview })),
);

export function evidenceSourceLabel(item: EvidenceItem): string {
  return [
    item.issuer ? `${item.issuer} — ` : "",
    item.title,
    item.year ? ` (${item.year})` : "",
    item.doi ? ` doi:${item.doi}` : item.url ? ` ${item.url}` : "",
  ].join("");
}

export interface NoteEditorProps {
  note: DisplayNote;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  /** Non-null when editing a staged/committed file op directly (no PR). */
  stagedContent?: string | null;
  onSaveStaged?: (content: string) => void;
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
  /** ShellHeader slot to merge editor actions into the single top bar. */
  headerSlot?: HTMLElement | null;
  /** When true, render header exclusively via headerSlot (no inline fallback flicker). */
  useHeaderSlot?: boolean;
}

/** Single unified editor entrypoint: routes both staged file edits and
 *  live/review PR edits through MDXEditor (`MarkdownEditor`). */
export function NoteEditor(props: NoteEditorProps) {
  if (props.stagedContent !== null && props.stagedContent !== undefined && props.onSaveStaged) {
    return (
      <StagedNoteEditor
        note={props.note}
        initialContent={props.stagedContent}
        allNotes={props.allNotes}
        onSave={props.onSaveStaged}
        onClose={props.onClose}
        onOpenNote={props.onOpenNote}
        headerSlot={props.headerSlot}
        useHeaderSlot={props.useHeaderSlot}
      />
    );
  }
  return <LiveNoteEditor {...props} />;
}

function StagedNoteEditor({
  note,
  initialContent,
  allNotes,
  onSave,
  onClose,
  onOpenNote,
  headerSlot,
  useHeaderSlot,
}: {
  note: DisplayNote;
  initialContent: string;
  allNotes: DisplayNote[];
  onSave: (content: string) => void;
  onClose: () => void;
  onOpenNote?: (slug: string, heading?: string) => void;
  headerSlot?: HTMLElement | null;
  useHeaderSlot?: boolean;
}) {
  const initial = useMemo(() => splitFrontmatter(initialContent), [initialContent]);
  const [frontmatterText, setFrontmatterTextState] = useState<string | null>(
    initial.inner,
  );
  const [bodyText, setBodyText] = useState(initial.body);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);

  const frontmatterError = useMemo(
    () =>
      frontmatterText !== null
        ? validateFrontmatterInner(frontmatterText)
        : null,
    [frontmatterText],
  );
  const frontmatterChanged = frontmatterText !== initial.inner;
  const dirty = bodyText !== initial.body || frontmatterChanged;
  const canSave = dirty && !frontmatterError;

  const setFrontmatterText = (next: string | null) => {
    setConfirmDiscard(false);
    setFrontmatterTextState(next);
  };

  const handleBodyChange = (next: string) => {
    if (confirmDiscard) setConfirmDiscard(false);
    setBodyText(next);
  };

  const handleSave = () => {
    if (!canSave) return;
    onSave(composeNote(frontmatterText, bodyText));
    onClose();
  };

  const handleCancel = () => {
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const specialties = useMemo(
    () =>
      [
        ...new Set(
          allNotes
            .map((n) => n.folderSpecialty || n.specialty)
            .filter(Boolean),
        ),
      ].sort(),
    [allNotes],
  );

  const headerContent = (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-1.5",
        !useHeaderSlot && "note-editor-head",
      )}
    >
      <ShadcnButton
        variant="ghost"
        size="sm"
        type="button"
        onClick={handleCancel}
        className="h-8 shrink-0 px-2 text-xs"
      >
        Cancel
      </ShadcnButton>
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
        {note.title}
      </h2>
      <span className="note-editor-status hidden sm:inline" role="status">
        {dirty ? "Staged · unsaved changes" : "Staged"}
      </span>
      <ShadcnButton
        variant={propsOpen ? "secondary" : "ghost"}
        size="icon"
        type="button"
        aria-label={propsOpen ? "Hide properties" : "Show properties"}
        aria-expanded={propsOpen}
        onClick={() => setPropsOpen((v) => !v)}
        className="relative size-8 shrink-0 md:hidden"
      >
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        {frontmatterError && (
          <span
            className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-destructive"
            aria-hidden="true"
          />
        )}
      </ShadcnButton>
      <ShadcnButton
        variant="default"
        size="sm"
        type="button"
        disabled={!canSave}
        onClick={handleSave}
        className="h-8 shrink-0 px-3 text-xs"
      >
        Save
      </ShadcnButton>
    </div>
  );

  return (
    <div
      className="note-editor note-editor--inline"
      aria-label={`Edit ${note.title}`}
    >
      {useHeaderSlot
        ? headerSlot
          ? createPortal(headerContent, headerSlot)
          : null
        : headerContent}

      {confirmDiscard && (
        <div
          className="mx-auto mt-2.5 flex w-full max-w-[74ch] flex-wrap items-center justify-between gap-2 px-4"
          role="alert"
        >
          <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--flag-line)] bg-[var(--flag-bg)] px-3 py-2 text-xs text-foreground">
            <span>Discard your unsaved edits to this staged note?</span>
            <div className="flex items-center gap-1.5">
              <ShadcnButton
                variant="outline"
                size="sm"
                type="button"
                className="h-7 bg-background px-2.5 text-xs"
                onClick={() => setConfirmDiscard(false)}
              >
                Keep editing
              </ShadcnButton>
              <ShadcnButton
                variant="destructive"
                size="sm"
                type="button"
                className="h-7 px-2.5 text-xs"
                onClick={onClose}
              >
                Discard
              </ShadcnButton>
            </div>
          </div>
        </div>
      )}

      <PropertiesEditor
        open={propsOpen}
        onOpenChange={setPropsOpen}
        hideTriggerOnMobile
        session={{
          frontmatterText,
          frontmatterMalformed: initial.malformed,
          frontmatterKnown: true,
          frontmatterChanged,
          frontmatterError,
          setFrontmatterText,
        }}
        pilotDefaults={{
          id: slugify(note.title) || note.slug,
          type: note.noteType,
          specialty: note.folderSpecialty || note.specialty,
          depth: note.depth || undefined,
          volatility: note.volatility || undefined,
          status: note.status || undefined,
        }}
        specialties={specialties}
      />

      {frontmatterError && (
        <div className="mx-auto w-full max-w-[74ch] px-4 pt-2.5">
          <p
            className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
            role="alert"
          >
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{`${frontmatterError} Fix the properties YAML to save.`}</span>
          </p>
        </div>
      )}

      <MarkdownEditor
        value={bodyText}
        onChange={handleBodyChange}
        ariaLabel={`Note body (markdown): ${note.title}`}
        variant="page"
        notes={allNotes}
        repoPath={note.repoPath}
        noteSlug={note.slug}
        onOpenNote={onOpenNote}
      />
    </div>
  );
}

function LiveNoteEditor({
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
  headerSlot,
  useHeaderSlot,
}: NoteEditorProps) {
  const basket = useBasket();
  const today = todayLocal();
  const [outcome, setOutcome] = useState<EditorOutcome>("updated");
  const [step, setStep] = useState<"edit" | "preview" | "merge">("edit");
  const [propsOpen, setPropsOpen] = useState(false);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  const showContext = editorShowsContext(reviewContext, basket.items.length);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      previewRaw, mergeOverlay, note, bodyKnown, baseBody, editedBody, outcome, depth, volatility,
      setActive, today, reviewDue, bumpReviewDates, selectedKeys, basket.items,
      malformedExact, propertyOverrides, editor.frontmatterText,
    ],
  );

  const finish = (reviewOutcome: ReviewOutcome, prUrl?: string) => {
    if (reviewOutcome === "updated") void editor.clearDraft();
    if (showContext)
      review.recordOutcome(note, reviewOutcome, {
        prUrl,
        basketKeysUsed:
          reviewOutcome === "updated" ? [...selectedKeys] : undefined,
      });
    onClose();
    onDone(reviewOutcome);
  };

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

  const headerContent = (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-1.5",
        !useHeaderSlot && "note-editor-head",
      )}
    >
      {step !== "edit" && (
        <ShadcnButton
          variant="ghost"
          size="icon"
          type="button"
          className="size-8 shrink-0"
          aria-label="Back to editing"
          onClick={backToEditing}
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </ShadcnButton>
      )}
      <ShadcnButton
        variant="ghost"
        size="sm"
        type="button"
        onClick={onClose}
        className="h-8 shrink-0 px-2 text-xs"
      >
        Cancel
      </ShadcnButton>
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
        {note.title}
      </h2>
      <span className="note-editor-status hidden sm:inline" role="status">
        {editor.changed
          ? editor.draftSavedAt
            ? `Draft saved ${new Date(editor.draftSavedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
            : "Editing…"
          : ""}
      </span>
      {step === "edit" && (
        <>
          <ShadcnButton
            variant={propsOpen ? "secondary" : "ghost"}
            size="icon"
            type="button"
            aria-label={propsOpen ? "Hide properties" : "Show properties"}
            aria-expanded={propsOpen}
            onClick={() => setPropsOpen((v) => !v)}
            className="relative size-8 shrink-0 md:hidden"
          >
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            {editor.frontmatterError && (
              <span
                className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-destructive"
                aria-hidden="true"
              />
            )}
          </ShadcnButton>
          <ShadcnButton
            variant="default"
            size="sm"
            type="button"
            disabled={!canReview}
            onClick={() => setStep("preview")}
            className="h-8 shrink-0 px-3 text-xs"
          >
            Done
          </ShadcnButton>
        </>
      )}
    </div>
  );

  return (
    <div className="note-editor note-editor--inline" aria-label={`Edit ${note.title}`}>
      {useHeaderSlot
        ? headerSlot
          ? createPortal(headerContent, headerSlot)
          : null
        : headerContent}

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
            open={propsOpen}
            onOpenChange={setPropsOpen}
            hideTriggerOnMobile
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
            <div className="mx-auto w-full max-w-[74ch] px-4 pt-2.5">
              <p
                className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
                role="alert"
              >
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </p>
            </div>
          )}
          {editor.frontmatterError && (
            <div className="mx-auto w-full max-w-[74ch] px-4 pt-2.5">
              <p
                className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
                role="alert"
              >
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{`${editor.frontmatterError} Fix the properties YAML to review or save.`}</span>
              </p>
            </div>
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
          <div className="mb-4 flex flex-col gap-1">
            <h3 className="text-lg font-semibold tracking-tight text-foreground">
              Review changes
            </h3>
            <p className="text-xs text-muted-foreground">
              Check the diff before saving or opening a pull request.
            </p>
          </div>
          {showContext && (
            <div className="mb-5 flex flex-col gap-4">
              <Tabs
                value={outcome}
                onValueChange={(next) => setOutcome(next as EditorOutcome)}
              >
                <TabsList aria-label="Outcome">
                  <TabsTrigger value="updated">Updated</TabsTrigger>
                  <TabsTrigger value="no-change">No change needed</TabsTrigger>
                  <TabsTrigger value="needs-work">Needs more work</TabsTrigger>
                </TabsList>
              </Tabs>

              {outcome === "updated" && (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-foreground tabular-nums">
                    {`Basket references (${selectedItems.length} of ${basket.items.length} selected)`}
                  </p>
                  {basket.items.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Basket is empty — collect references from Evidence first.
                    </p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
                      {basket.items.map((item) => {
                        const duplicate = isDuplicateEvidence(item, previewRaw ?? bodyText);
                        return (
                          <li key={item.key} className="flex items-start gap-2.5 px-3 py-2.5">
                            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 text-sm">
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
                                className="mt-0.5 size-4 shrink-0 accent-primary"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block font-medium leading-snug text-foreground">
                                  {item.title}
                                </span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">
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
                              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <ExternalLink className="size-3.5" aria-hidden="true" />
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {flaggedSelected.length > 0 && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--flag)]">
                      <input
                        type="checkbox"
                        checked={confirmFlagged}
                        onChange={(e) => setConfirmFlagged(e.target.checked)}
                        className="size-4 accent-primary"
                      />
                      {`Include flagged references (${flaggedSelected.length})`}
                    </label>
                  )}
                </div>
              )}

              {outcome === "no-change" && (
                <p className="text-xs text-muted-foreground">
                  Frontmatter dates only — body and references unchanged.
                </p>
              )}

              <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                <span>
                  {outcome === "needs-work"
                    ? "What needs work"
                    : "Practice change (optional)"}
                </span>
                <Input
                  value={practiceChange}
                  maxLength={300}
                  placeholder={
                    outcome === "needs-work"
                      ? "What is missing or unclear?"
                      : "What changed in my practice?"
                  }
                  onChange={(e) => setPracticeChange(e.target.value)}
                  className="h-9 text-sm"
                />
              </label>

              {outcome !== "needs-work" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                    <span>Volatility</span>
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
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                    <span>Depth</span>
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
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                    <span>Review due</span>
                    <Input
                      type="date"
                      aria-label="Review due date"
                      value={reviewDue}
                      onChange={(e) => {
                        dueTouched.current = true;
                        setReviewDue(e.target.value);
                      }}
                      className="h-9 text-xs tabular-nums"
                    />
                  </label>
                  <div className="flex flex-col justify-between gap-1.5 text-xs">
                    <span className="font-medium text-foreground">Evidence checked</span>
                    <span className="flex h-9 items-center text-muted-foreground tabular-nums">
                      {dueLabel(today)}
                    </span>
                  </div>
                </div>
              )}

              {outcome !== "needs-work" && status !== "active" && (
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={setActive}
                    onChange={(e) => setSetActive(e.target.checked)}
                    className="size-4 accent-primary"
                  />
                  <span>{`Set status: active${status ? ` (now ${status})` : ""}`}</span>
                </label>
              )}

              <Separator />
            </div>
          )}
          {mergeOverlay && (
            <p
              className="mb-3 rounded-lg border border-[var(--flag-line)] bg-[var(--flag-bg)] px-3 py-2 text-xs font-medium text-foreground"
              role="status"
            >
              Combined with newer version — review before saving
            </p>
          )}
          <p className="mb-2 text-xs font-semibold text-foreground">
            {outcome === "needs-work"
              ? "Uncertainty issue"
              : github
                ? "Pull request preview"
                : "Queued update preview — opens as a PR on connect"}
          </p>
          {outcome === "needs-work" ? (
            <div className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
              <p className="font-semibold text-foreground">
                {practiceChange.trim() || `Needs more work: ${note.title}`}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {`Linked note: ${note.repoPath} · note stays in the queue`}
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
                <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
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
                    <li className="tabular-nums">
                      {`References: ${preview.built.addedRefs} added${
                        preview.built.skippedRefs
                          ? `, ${preview.built.skippedRefs} already present (skipped)`
                          : ""
                      }`}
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
                <details className="mt-3 text-xs">
                  <summary className="cursor-pointer py-1 font-medium text-foreground">
                    Practice log changes
                  </summary>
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
                <p className="mt-2 text-xs text-muted-foreground">
                  {`Preview from the cached note${github ? "" : " (offline)"} — submit re-checks the current file on GitHub and combines versions if it changed.`}
                </p>
              )}
            </>
          )}
          {error && (
            <p
              className="mt-3 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
              role="alert"
            >
              <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4 pb-safe">
            <ShadcnButton
              variant="default"
              size="sm"
              type="button"
              disabled={
                busy || (outcome !== "needs-work" && !preview.model.changed)
              }
              onClick={() => void submit()}
              className="h-9 px-4 text-xs"
            >
              <Check className="size-3.5" aria-hidden="true" />
              {busy ? "Working…" : outcomeLabel}
            </ShadcnButton>
            <ShadcnButton
              variant="outline"
              size="sm"
              type="button"
              disabled={busy}
              onClick={backToEditing}
              className="h-9 px-3 text-xs"
            >
              {mergeOverlay ? "Back to draft" : "Back to editing"}
            </ShadcnButton>
            {editor.changed && !mergeOverlay && (
              <div className="sm:ml-auto">
                <DiscardDraftButton
                  disabled={busy}
                  onDiscard={() => {
                    editor.discardDraft();
                    setStep("edit");
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
