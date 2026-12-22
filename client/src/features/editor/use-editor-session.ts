/* Editor session (Phase 1): open-for-edit snapshot + draft lifecycle,
 * for the one full-page editor; a draft
 * written in any context is restored in the next.
 *
 * Open: connected, the note is fetched at the base-branch head and the
 * snapshot SHAs recorded; disconnected, the saved/cached body is
 * edited and that state is named. Any existing draft for the path is
 * offered via a Restore/Discard banner with its timestamp; it is
 * never overwritten before that choice. Typing autosaves the draft to IndexedDB
 * (500ms debounce, flushed on visibilitychange/pagehide); a save
 * failure is named and never blocks typing. Reverting to the original
 * text deletes the draft. */
import { type DisplayNote } from "../../app/types";
import { type GithubConnection, slugify } from "../../github/base";
import { type NoteSnapshot, fetchNoteSnapshot, fetchPullRequest, fetchRepoFile } from "../../github/panel-prs";
import { parseFrontmatter } from "../../github/frontmatter";

import {
  type PendingImage,
  deleteDraft,
  loadDraft,
  requestPersistentStorage,
  saveDraft,
  type EditorDraft,
} from "./draft-store";
import { referencedPending } from "./image-pipeline";
import {
  applyOverridesToInner,
  propertyOverridesBetween,
  renderListBlock,
  splitFrontmatter,
  validateFrontmatterInner,
  yamlScalar,
} from "./properties";
import {
  clearPanelPr,
  dismissPanelPr,
  loadPanelPr,
  savePanelPr,
} from "./pr-record";
import { useCallback, useEffect, useRef, useState } from "react";

export interface EditorSession {
  /** Current editor text (body, frontmatter excluded). */
  text: string;
  setText: (next: string) => void;
  /** Body the edit started from; null until a body is known. */
  originalText: string | null;
  /** Full snapshot text editing started from (Phase 4 merge base). */
  originalRaw: string | null;
  /** Base-branch text when editing opened (Phase 4 merge ancestor). */
  ancestorRaw: string | null;
  bodyKnown: boolean;
  changed: boolean;
  /** A previous draft was restored into the editor. */
  restored: boolean;
  /** Draft-restore lookup finished; safe to apply a one-shot insert
   *  (e.g. Copilot) without it clobbering an unrestored draft. */
  restoreSettled: boolean;
  /** The note on GitHub no longer matches the restored draft's base. */
  baseChanged: boolean;
  /** Named non-connected / fetch-failure state, or null when live. */
  snapshotNote: string | null;
  /** Draft autosave failure, named; typing continues regardless. */
  draftWarning: string | null;
  /** Epoch ms of the last successful draft save, if any. */
  draftSavedAt: number | null;
  discardDraft: () => void;
  /** Unsaved draft found on open, awaiting Restore/Discard choice. */
  pendingDraftUpdatedAt: number | null;
  restoreDraft: () => void;
  discardPendingDraft: () => void;
  /** Write any pending draft now. */
  flushDraft: () => Promise<void>;
  /** Delete the draft (after a successful update submission). */
  clearDraft: () => Promise<void>;
  /** Snapshot base for the Phase 3 pre-commit check on save. */
  snapshotMeta: {
    baseCommitSha: string | null;
    blobSha: string | null;
    mainBlobSha: string | null;
    branch: string | null;
  };
  /** An update PR already open for this note, when known. */
  openPr: { number: number; url: string; branch: string } | null;
  /** True when the editor is showing that PR's version of the note. */
  editingPrVersion: boolean;
  /** Earlier PR closed without merging; its version can be restored. */
  closedPrOffer: { number: number; url: string; branch: string } | null;
  restoreError: string | null;
  restoreClosedPr: () => void;
  dismissClosedPr: () => void;
  /** Images inserted in the editor, awaiting the same-commit upload. */
  pendingImages: PendingImage[];
  addPendingImages: (images: PendingImage[]) => void;
  removePendingImage: (path: string) => void;
  /** Pending images the given text (default: current) references. */
  pendingForSubmit: (text?: string) => PendingImage[];
  /** Edited frontmatter inner YAML; null = no frontmatter (Phase 6). */
  frontmatterText: string | null;
  /** Frontmatter inner YAML editing started from. */
  originalFrontmatterText: string | null;
  /** True when the real snapshot is known (vs cached metadata). */
  frontmatterKnown: boolean;
  /** Named problem with the original frontmatter, if malformed. */
  frontmatterMalformed: string | null;
  setFrontmatterText: (next: string | null) => void;
  frontmatterChanged: boolean;
  /** Invalid edited YAML, named; blocks review/commit while set. */
  frontmatterError: string | null;
  /** Field-block overrides for the commit path; null when none or
   *  either side is malformed (exact-text commit instead). */
  frontmatterOverrides: Record<string, string[] | null> | null;
}

/** Frontmatter inner text synthesised from cached note metadata, so
 *  properties are editable offline. Only fields the user actually
 *  changes become overrides on the real note at submit, so unknown
 *  fields on GitHub are never touched by this approximation. */
function synthesisedFrontmatter(note: DisplayNote): string | null {
  const lines: string[] = [];
  const scalar = (key: string, value: string | null | undefined) => {
    if (value) lines.push(`${key}: ${yamlScalar(value)}`);
  };
  scalar("specialty", note.folderSpecialty || note.specialty);
  scalar("depth", note.depth);
  scalar("volatility", note.volatility);
  scalar("status", note.status);
  if (note.aliases.length)
    lines.push(...renderListBlock("aliases", note.aliases));
  if (note.evidenceSources.length)
    lines.push(...renderListBlock("evidence_sources", note.evidenceSources));
  scalar("evidence_last_checked", note.evidenceLastChecked);
  scalar("review_due", note.reviewDue);
  return lines.length ? lines.join("\n") : null;
}

interface SnapshotMeta {
  baseCommitSha: string | null;
  blobSha: string | null;
  mainBlobSha: string | null;
  branch: string | null;
  prNumber: number | null;
  prUrl: string | null;
}

export function useEditorSession({
  note,
  github,
  onSnapshot,
}: {
  note: DisplayNote;
  github: GithubConnection | null;
  /** Raw snapshot arrived (editor reads frontmatter from it). */
  onSnapshot?: (snapshot: NoteSnapshot) => void;
}): EditorSession {
  const path = note.repoPath;
  const [text, setTextState] = useState(note.body ?? "");
  const [originalText, setOriginalText] = useState<string | null>(
    note.body ?? null,
  );
  const [originalRaw, setOriginalRaw] = useState<string | null>(null);
  const [ancestorRaw, setAncestorRaw] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [restoreSettled, setRestoreSettled] = useState(false);
  const [baseChanged, setBaseChanged] = useState(false);
  const [snapshotNote, setSnapshotNote] = useState<string | null>(
    github
      ? null
      : "Not connected — editing the saved copy. Your draft stays on this device.",
  );
  const [draftWarning, setDraftWarning] = useState<string | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const [pendingDraftUpdatedAt, setPendingDraftUpdatedAt] =
    useState<number | null>(null);
  const pendingDraftRef = useRef<EditorDraft | null>(null);
  const [snapshotMeta, setSnapshotMeta] = useState<SnapshotMeta>({
    baseCommitSha: null,
    blobSha: note.sha ?? null,
    mainBlobSha: note.sha ?? null,
    branch: null,
    prNumber: null,
    prUrl: null,
  });
  const [openPr, setOpenPr] = useState<{
    number: number;
    url: string;
    branch: string;
  } | null>(null);
  const [closedPrOffer, setClosedPrOffer] = useState<{
    number: number;
    url: string;
    branch: string;
  } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [frontmatterText, setFrontmatterState] = useState<string | null>(
    () => synthesisedFrontmatter(note),
  );
  const [originalFrontmatterText, setOriginalFrontmatterState] =
    useState<string | null>(() => synthesisedFrontmatter(note));
  const [frontmatterKnown, setFrontmatterKnown] = useState(false);
  const frontmatterRef = useRef<string | null>(frontmatterText);
  const originalFrontmatterRef = useRef<string | null>(
    originalFrontmatterText,
  );
  const pendingRef = useRef<PendingImage[]>([]);

  const textRef = useRef(text);
  const originalRef = useRef(originalText);
  const originalRawRef = useRef<string | null>(null);
  const ancestorRawRef = useRef<string | null>(null);
  const metaRef = useRef<SnapshotMeta>(snapshotMeta);
  const editedRef = useRef(false);
  const restoredRef = useRef(false);
  /** Latest fetched body, so Discard lands on the current note. */
  const fetchedRef = useRef<{
    body: string;
    meta: SnapshotMeta;
    raw: string;
    mainRaw: string;
  } | null>(null);
  const applyFrontmatter = useCallback(
    (edited: string | null, original: string | null, known: boolean) => {
      frontmatterRef.current = edited;
      originalFrontmatterRef.current = original;
      setFrontmatterState(edited);
      setOriginalFrontmatterState(original);
      setFrontmatterKnown(known);
    },
    [],
  );
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;

  const applyText = useCallback((next: string) => {
    textRef.current = next;
    setTextState(next);
  }, []);
  const applyOriginal = useCallback((next: string | null) => {
    originalRef.current = next;
    setOriginalText(next);
  }, []);
  const applyMeta = useCallback((next: SnapshotMeta) => {
    metaRef.current = next;
    setSnapshotMeta(next);
  }, []);
  const applyRawBase = useCallback(
    (raw: string | null, ancestor: string | null) => {
      originalRawRef.current = raw;
      ancestorRawRef.current = ancestor;
      setOriginalRaw(raw);
      setAncestorRaw(ancestor);
    },
    [],
  );

  const persistDraft = useCallback(async (): Promise<void> => {
    // A found draft awaiting Restore/Discard is never overwritten by
    // typing in the current text before the choice is made.
    if (pendingDraftRef.current) return;
    const original = originalRef.current;
    if (
      original === null &&
      frontmatterRef.current === originalFrontmatterRef.current
    )
      return;
    try {
      if (
        textRef.current === original &&
        pendingRef.current.length === 0 &&
        frontmatterRef.current === originalFrontmatterRef.current
      ) {
        await deleteDraft(path);
        setDraftSavedAt(null);
      } else {
        const updatedAt = Date.now();
        await saveDraft({
          path,
          baseCommitSha: metaRef.current.baseCommitSha,
          blobSha: metaRef.current.blobSha,
          mainBlobSha: metaRef.current.mainBlobSha,
          branch: metaRef.current.branch,
          prNumber: metaRef.current.prNumber,
          prUrl: metaRef.current.prUrl,
          originalText: original,
          originalRaw: originalRawRef.current,
          ancestorRaw: ancestorRawRef.current,
          draftText: textRef.current,
          draftFrontmatter: frontmatterRef.current,
          originalFrontmatter: originalFrontmatterRef.current,
          pendingImages: pendingRef.current,
          updatedAt,
        });
        setDraftSavedAt(updatedAt);
      }
      setDraftWarning(null);
    } catch (e) {
      setDraftWarning(
        `Draft could not be saved on this device (${e instanceof Error ? e.message : "storage error"}). Keep this screen open until you submit, or copy your text somewhere safe.`,
      );
    }
  }, [path]);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void persistDraft();
    }, 500);
  }, [persistDraft]);

  const setText = useCallback(
    (next: string) => {
      editedRef.current = true;
      applyText(next);
      scheduleSave();
    },
    [applyText, scheduleSave],
  );

  const setFrontmatterText = useCallback(
    (next: string | null) => {
      editedRef.current = true;
      frontmatterRef.current = next;
      setFrontmatterState(next);
      scheduleSave();
    },
    [scheduleSave],
  );

  const flushDraft = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    await persistDraft();
  }, [persistDraft]);

  const clearDraft = useCallback(async () => {
    pendingDraftRef.current = null;
    setPendingDraftUpdatedAt(null);
    pendingRef.current = [];
    setPendingImages([]);
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    try {
      await deleteDraft(path);
      setDraftSavedAt(null);
    } catch {
      /* a stale draft restoring later is recoverable via Discard */
    }
  }, [path]);

  const discardDraft = useCallback(() => {
    const fetched = fetchedRef.current;
    const base = fetched?.body ?? originalRef.current ?? "";
    if (fetched) {
      applyMeta(fetched.meta);
      applyRawBase(fetched.raw, fetched.mainRaw);
    }
    applyOriginal(base);
    applyText(base);
    const fetchedInner = fetched
      ? splitFrontmatter(fetched.raw).inner
      : originalFrontmatterRef.current;
    applyFrontmatter(fetchedInner, fetchedInner, Boolean(fetched));
    editedRef.current = false;
    restoredRef.current = false;
    setRestored(false);
    setBaseChanged(false);
    void clearDraft();
  }, [applyMeta, applyOriginal, applyRawBase, applyText, applyFrontmatter, clearDraft]);

  const dismissClosedPr = useCallback(() => {
    dismissPanelPr(path);
    setClosedPrOffer(null);
    setRestoreError(null);
  }, [path]);

  const addPendingImages = useCallback(
    (images: PendingImage[]) => {
      const known = new Set(pendingRef.current.map((i) => i.path));
      const fresh = images.filter((i) => !known.has(i.path));
      if (!fresh.length) return;
      pendingRef.current = [...pendingRef.current, ...fresh];
      setPendingImages(pendingRef.current);
      scheduleSave();
    },
    [scheduleSave],
  );

  const removePendingImage = useCallback(
    (imagePath: string) => {
      pendingRef.current = pendingRef.current.filter(
        (i) => i.path !== imagePath,
      );
      setPendingImages(pendingRef.current);
      scheduleSave();
    },
    [scheduleSave],
  );

  const pendingForSubmit = useCallback(
    (forText?: string) =>
      referencedPending(forText ?? textRef.current, pendingRef.current),
    [],
  );

  /** Restore a closed-without-merging PR's version as the draft. */
  const restoreClosedPr = useCallback(() => {
    if (!github || !closedPrOffer) return;
    const offer = closedPrOffer;
    setRestoreError(null);
    fetchRepoFile(github, path, offer.branch)
      .then((file) => {
        const body = parseFrontmatter(file.raw).body.trim();
        const fetched = fetchedRef.current;
        const base = fetched?.body ?? originalRef.current ?? "";
        if (fetched) {
          applyMeta(fetched.meta);
          applyRawBase(fetched.raw, fetched.mainRaw);
        }
        applyOriginal(base);
        applyText(body);
        applyFrontmatter(
          splitFrontmatter(file.raw).inner,
          fetched
            ? splitFrontmatter(fetched.raw).inner
            : originalFrontmatterRef.current,
          Boolean(fetched),
        );
        editedRef.current = true;
        restoredRef.current = true;
        setRestored(true);
        setBaseChanged(false);
        clearPanelPr(path);
        setClosedPrOffer(null);
        void persistDraft();
      })
      .catch((e) => {
        setRestoreError(
          e instanceof Error
            ? `That version could not be restored: ${e.message} The branch may have been deleted on GitHub.`
            : "That version could not be restored. The branch may have been deleted on GitHub.",
        );
      });
  }, [github, closedPrOffer, path, applyMeta, applyOriginal, applyRawBase, applyText, applyFrontmatter, persistDraft]);

  const applyDraft = useCallback(
    (draft: EditorDraft) => {
      const draftPending = (draft.pendingImages ?? []).filter(
        (i) => i && typeof i.path === "string" && i.blob instanceof Blob,
      );
      restoredRef.current = true;
      editedRef.current = true;
      applyMeta({
        baseCommitSha: draft.baseCommitSha,
        blobSha: draft.blobSha,
        mainBlobSha:
          draft.mainBlobSha ?? (draft.branch ? null : draft.blobSha),
        branch: draft.branch ?? null,
        prNumber: draft.prNumber ?? null,
        prUrl: draft.prUrl ?? null,
      });
      if (draft.branch && draft.prNumber && draft.prUrl)
        setOpenPr({
          number: draft.prNumber,
          url: draft.prUrl,
          branch: draft.branch,
        });
      applyRawBase(draft.originalRaw ?? null, draft.ancestorRaw ?? null);
      pendingRef.current = draftPending;
      setPendingImages(draftPending);
      applyOriginal(draft.originalText);
      applyText(draft.draftText);
      if (
        draft.draftFrontmatter !== undefined ||
        draft.originalFrontmatter !== undefined
      ) {
        const fetchedInner = fetchedRef.current
          ? splitFrontmatter(fetchedRef.current.raw).inner
          : null;
        if (fetchedRef.current) {
          // Rebase property edits onto the real snapshot: only the
          // fields the draft changed carry over.
          const overrides = propertyOverridesBetween(
            draft.originalFrontmatter ?? null,
            draft.draftFrontmatter ?? null,
          );
          applyFrontmatter(
            overrides
              ? applyOverridesToInner(fetchedInner, overrides)
              : (draft.draftFrontmatter ?? null) ===
                  (draft.originalFrontmatter ?? null)
                ? fetchedInner
                : (draft.draftFrontmatter ?? null),
            fetchedInner,
            true,
          );
        } else {
          applyFrontmatter(
            draft.draftFrontmatter ?? null,
            draft.originalFrontmatter ?? null,
            false,
          );
        }
      }
      setRestored(true);
      setDraftSavedAt(draft.updatedAt);
      const fetched = fetchedRef.current;
      if (
        fetched &&
        draft.originalText !== null &&
        fetched.body.trim() !== draft.originalText.trim()
      )
        setBaseChanged(true);
    },
    [applyMeta, applyOriginal, applyRawBase, applyText, applyFrontmatter],
  );

  const restoreDraft = useCallback(() => {
    const draft = pendingDraftRef.current;
    if (!draft) return;
    pendingDraftRef.current = null;
    setPendingDraftUpdatedAt(null);
    applyDraft(draft);
  }, [applyDraft]);

  const discardPendingDraft = useCallback(() => {
    if (!pendingDraftRef.current) return;
    pendingDraftRef.current = null;
    setPendingDraftUpdatedAt(null);
    void deleteDraft(path).catch(() => {});
    scheduleSave();
  }, [path, scheduleSave]);

  // Restore any existing draft; it wins over the snapshot fetch.
  useEffect(() => {
    requestPersistentStorage();
    let cancelled = false;
    loadDraft(path)
      .then((draft) => {
        if (!cancelled) setRestoreSettled(true);
        if (cancelled || !draft) return;
        const draftPending = (draft.pendingImages ?? []).filter(
          (i) => i && typeof i.path === "string" && i.blob instanceof Blob,
        );
        if (
          draft.draftText === draft.originalText &&
          draftPending.length === 0 &&
          (draft.draftFrontmatter ?? null) ===
            (draft.originalFrontmatter ?? null)
        ) {
          void deleteDraft(path).catch(() => {});
          return;
        }
        pendingDraftRef.current = draft;
        setPendingDraftUpdatedAt(draft.updatedAt);
      })
      .catch((e) => {
        if (!cancelled) setRestoreSettled(true);
        if (!cancelled)
          setDraftWarning(
            `Saved drafts could not be read on this device (${e instanceof Error ? e.message : "storage error"}). Editing still works; drafts may not restore.`,
          );
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // Body arrives from the vault index while the editor is open.
  useEffect(() => {
    if (note.body !== undefined && originalRef.current === null && !editedRef.current) {
      applyOriginal(note.body);
      applyText(note.body);
    }
  }, [note.body, applyOriginal, applyText]);

  // Connected: snapshot the note — the open update PR's version when
  // one exists (Phase 3), else the base-branch head. Also checks the
  // recorded PR for this note: merged clears the record, closed
  // without merging offers to restore that version as a draft.
  useEffect(() => {
    if (!github) return;
    let cancelled = false;
    fetchNoteSnapshot(github, path, slugify(note.title) || note.slug)
      .then((snapshot) => {
        if (cancelled) return;
        onSnapshotRef.current?.(snapshot);
        const body = parseFrontmatter(snapshot.raw).body.trim();
        const meta: SnapshotMeta = {
          baseCommitSha: snapshot.baseCommitSha,
          blobSha: snapshot.blobSha,
          mainBlobSha: snapshot.mainBlobSha,
          branch: snapshot.branch,
          prNumber: snapshot.prNumber,
          prUrl: snapshot.prUrl,
        };
        fetchedRef.current = {
          body,
          meta,
          raw: snapshot.raw,
          mainRaw: snapshot.mainRaw,
        };
        setSnapshotNote(null);
        if (snapshot.branch && snapshot.prNumber && snapshot.prUrl) {
          setOpenPr({
            number: snapshot.prNumber,
            url: snapshot.prUrl,
            branch: snapshot.branch,
          });
          savePanelPr({
            path,
            branch: snapshot.branch,
            number: snapshot.prNumber,
            url: snapshot.prUrl,
            recordedAt: Date.now(),
          });
        } else {
          const record = loadPanelPr(path);
          if (record && !record.dismissed) {
            fetchPullRequest(github, record.number)
              .then((pr) => {
                if (cancelled) return;
                if (pr.merged) {
                  clearPanelPr(path);
                } else if (pr.state === "closed") {
                  setClosedPrOffer({
                    number: record.number,
                    url: record.url,
                    branch: record.branch,
                  });
                } else {
                  setOpenPr({
                    number: record.number,
                    url: record.url,
                    branch: record.branch,
                  });
                }
              })
              .catch(() => {
                /* offer is best-effort; editing is unaffected */
              });
          }
        }
        const snapshotInner = splitFrontmatter(snapshot.raw).inner;
        if (restoredRef.current) {
          if (body !== (originalRef.current ?? "").trim()) setBaseChanged(true);
          // Rebase restored property edits onto the real snapshot.
          const overrides = propertyOverridesBetween(
            originalFrontmatterRef.current,
            frontmatterRef.current,
          );
          if (frontmatterRef.current === originalFrontmatterRef.current)
            applyFrontmatter(snapshotInner, snapshotInner, true);
          else if (overrides)
            applyFrontmatter(
              applyOverridesToInner(snapshotInner, overrides),
              snapshotInner,
              true,
            );
          else
            applyFrontmatter(
              frontmatterRef.current,
              snapshotInner,
              true,
            );
          return;
        }
        applyMeta(meta);
        applyRawBase(snapshot.raw, snapshot.mainRaw);
        applyOriginal(body);
        if (!editedRef.current) {
          applyText(body);
          applyFrontmatter(snapshotInner, snapshotInner, true);
        } else {
          // Editing began on cached metadata: carry over only the
          // property fields actually changed.
          const overrides = propertyOverridesBetween(
            originalFrontmatterRef.current,
            frontmatterRef.current,
          );
          applyFrontmatter(
            overrides
              ? applyOverridesToInner(snapshotInner, overrides)
              : frontmatterRef.current === originalFrontmatterRef.current
                ? snapshotInner
                : frontmatterRef.current,
            snapshotInner,
            true,
          );
          scheduleSave(); // re-base the in-flight draft on the snapshot
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setSnapshotNote(
          e instanceof Error
            ? `Could not fetch the current note from GitHub: ${e.message} Editing the saved copy; submit re-checks.`
            : "Could not fetch the current note from GitHub. Editing the saved copy; submit re-checks.",
        );
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [github, path]);

  // Flush the draft when the tab is hidden or killed.
  useEffect(() => {
    const flush = () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        void persistDraft();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [persistDraft]);

  return {
    text,
    setText,
    originalText,
    originalRaw,
    ancestorRaw,
    bodyKnown: originalText !== null,
    changed:
      frontmatterText !== originalFrontmatterText ||
      (originalText !== null &&
        (text !== originalText ||
          referencedPending(text, pendingImages).length > 0)),
    restored,
    restoreSettled,
    baseChanged,
    snapshotNote,
    draftWarning,
    draftSavedAt,
    discardDraft,
    pendingDraftUpdatedAt,
    restoreDraft,
    discardPendingDraft,
    flushDraft,
    clearDraft,
    snapshotMeta: {
      baseCommitSha: snapshotMeta.baseCommitSha,
      blobSha: snapshotMeta.blobSha,
      mainBlobSha: snapshotMeta.mainBlobSha,
      branch: snapshotMeta.branch,
    },
    openPr,
    editingPrVersion: Boolean(
      openPr && snapshotMeta.branch === openPr.branch,
    ),
    closedPrOffer,
    restoreError,
    restoreClosedPr,
    dismissClosedPr,
    pendingImages,
    addPendingImages,
    removePendingImage,
    pendingForSubmit,
    frontmatterText,
    originalFrontmatterText,
    frontmatterKnown,
    frontmatterMalformed:
      originalFrontmatterText !== null
        ? validateFrontmatterInner(originalFrontmatterText)
        : null,
    setFrontmatterText,
    frontmatterChanged: frontmatterText !== originalFrontmatterText,
    frontmatterError:
      frontmatterText !== null &&
      frontmatterText !== originalFrontmatterText
        ? validateFrontmatterInner(frontmatterText)
        : null,
    frontmatterOverrides: propertyOverridesBetween(
      originalFrontmatterText,
      frontmatterText,
    ),
  };
}
