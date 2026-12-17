/* Capture-to-note sheet: paste/share a source, confirm what it is,
 * pick the note it belongs to (suggested first), review the exact
 * diff, then land it through the existing update-PR machinery —
 * connected: one atomic PR on the note's panel branch; offline: the
 * same update_pr outbox queue the review loop uses. Create-new goes
 * through Files staged ops, so it joins the next files PR. */
import { api } from "../../api";
import { type DisplayNote, type Notice } from "../../app/types";
import { type EvidenceItem } from "../../evidence";
import {
  type GithubConnection,
  addMonths,
  appendReferencesToNote,
  applyReviewFrontmatter,
  buildProposedNote,
  createUpdatePullRequest,
  parseFrontmatter,
  reviewMonthsFor,
  todayLocal,
} from "../../github";
import { storageGet } from "../../storage";
import { IconArrow, IconCheck, IconExt } from "../../ui/icons";
import { Badge, Button, Chip, Select, Sheet, TextArea, TextField } from "../../ui/primitives";
import { DiffReview } from "../editor/diff-review";
import { savePanelPr } from "../editor/pr-record";
import { EVIDENCE_EMAIL_KEY } from "../evidence/basket";
import { blankNoteContent, newOpId, validateName, type StagedOp } from "../files/ops";
import {
  captureBlock,
  duplicateInNote,
  evidenceSourceLabel,
  fetchCaptureMetadata,
  parseCaptureInput,
  suggestNotes,
  type CaptureMetadata,
} from "./capture";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

type Step = "input" | "target" | "review";
type Target =
  | { kind: "note"; note: DisplayNote }
  | { kind: "new"; title: string; folder: string };

export function CaptureSheet({
  notes,
  fixedNote,
  github,
  initialInput,
  initialTitleHint,
  rawFor,
  ensureBody,
  folders,
  existingPaths,
  onStageCreate,
  onNotice,
  onClose,
}: {
  notes: DisplayNote[];
  /** Opened from a note: that note is the preselected target. */
  fixedNote: DisplayNote | null;
  github: GithubConnection | null;
  initialInput: string;
  initialTitleHint: string;
  /** Loaded raw note text by path, when the body cache has it. */
  rawFor: (path: string) => string | null;
  ensureBody: (note: DisplayNote) => void;
  folders: string[];
  existingPaths: string[];
  onStageCreate: (op: StagedOp) => void;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>("input");
  const [input, setInput] = useState(initialInput);
  const [why, setWhy] = useState("");
  const [quote, setQuote] = useState("");
  const [meta, setMeta] = useState<CaptureMetadata | null>(null);
  const [title, setTitle] = useState("");
  const [target, setTarget] = useState<Target | null>(
    fixedNote ? { kind: "note", note: fixedNote } : null,
  );
  const [gateAck, setGateAck] = useState(false);
  const [search, setSearch] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newFolder, setNewFolder] = useState(
    () =>
      folders.find((f) => f === "clinical/condition") ??
      folders.find((f) => f.startsWith("clinical/")) ??
      "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lookedUpRef = useRef(false);

  const item: EvidenceItem | null = useMemo(
    () => (meta ? { ...meta.item, title: title.trim() || meta.item.title } : null),
    [meta, title],
  );

  const suggestions = useMemo(
    () => (item ? suggestNotes(item, quote, notes) : []),
    [item, quote, notes],
  );

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    return notes
      .filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.aliases.some((a) => a.toLowerCase().includes(q)),
      )
      .slice(0, 6);
  }, [search, notes]);

  const lookup = async (text: string) => {
    const parsed = parseCaptureInput(text, initialTitleHint);
    if (!text.trim()) {
      setError("Paste a URL, DOI, PMID, or selected text first.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await fetchCaptureMetadata(parsed, {
        email: storageGet(EVIDENCE_EMAIL_KEY) ?? undefined,
      });
      setMeta(result);
      setTitle(result.item.title);
      setQuote(parsed.quote);
      setGateAck(false);
      setStep("target");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lookup failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  /* Share-sheet / Shortcut prefill: resolve immediately. */
  useEffect(() => {
    if (initialInput.trim() && !lookedUpRef.current) {
      lookedUpRef.current = true;
      void lookup(initialInput);
    } else {
      inputRef.current?.focus();
    }
    // Once on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Load the target body for duplicate check + diff preview. */
  useEffect(() => {
    if (target?.kind === "note" && !rawFor(target.note.repoPath))
      ensureBody(target.note);
    // rawFor identity follows the body cache; target drives the fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const block = item ? captureBlock(item, { quote, why }) : "";
  const targetRaw =
    target?.kind === "note" ? rawFor(target.note.repoPath) : null;
  const duplicate =
    item && target?.kind === "note" && targetRaw
      ? duplicateInNote(targetRaw, item)
      : null;

  const newNoteCheck =
    target?.kind === "new"
      ? validateName(target.title, {
          siblings: existingPaths
            .filter(
              (p) =>
                (target.folder ? p.startsWith(`${target.folder}/`) : !p.includes("/")) &&
                !p.slice(target.folder ? target.folder.length + 1 : 0).includes("/"),
            )
            .map((p) => p.split("/").pop() ?? p),
          targetDir: target.folder,
          extension: ".md",
        })
      : null;

  const newNoteContent = useMemo(() => {
    if (!item || target?.kind !== "new") return "";
    const today = todayLocal();
    const blank = blankNoteContent(target.title.trim(), target.folder);
    const withRef = appendReferencesToNote(blank, [block]).text;
    return applyReviewFrontmatter(withRef, {
      evidenceSources: [evidenceSourceLabel(item)],
      evidenceLastChecked: today,
      reviewDue: addMonths(today, reviewMonthsFor("medium")),
    });
  }, [item, target, block]);

  const updateInput = useMemo(() => {
    if (!item || target?.kind !== "note") return null;
    const note = target.note;
    const today = todayLocal();
    const volatility =
      note.volatility === "high" || note.volatility === "low"
        ? note.volatility
        : "medium";
    return {
      note,
      outcome: "updated" as const,
      editedBody: null,
      baseBody: targetRaw ? parseFrontmatter(targetRaw).body : null,
      baseRaw: targetRaw,
      references: [block],
      evidenceSourceAdditions: [evidenceSourceLabel(item)],
      practiceChange: "",
      checkedDate: today,
      // Capture is not a review: keep the note's review date.
      reviewDue: /^\d{4}-\d{2}-\d{2}$/.test(note.reviewDue)
        ? note.reviewDue
        : addMonths(today, reviewMonthsFor(volatility)),
      volatility,
      depth: note.depth === "stub" ? "stub" : "core",
      specialty: note.folderSpecialty || note.specialty,
      setActive: false,
    };
  }, [item, target, targetRaw, block]);

  const proposed =
    targetRaw && updateInput ? buildProposedNote(targetRaw, updateInput) : null;

  const gateBlocked = Boolean(meta?.gate?.flagged) && !gateAck;
  const canContinue =
    Boolean(item?.title.trim()) &&
    Boolean(target) &&
    !gateBlocked &&
    (target?.kind !== "new" || Boolean(newNoteCheck?.ok));

  const submit = async () => {
    if (!item || !target || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (target.kind === "new") {
        const path = target.folder
          ? `${target.folder}/${target.title.trim()}.md`
          : `${target.title.trim()}.md`;
        onStageCreate({
          id: newOpId(),
          kind: "create-note",
          path,
          content: newNoteContent,
        });
        onNotice({
          text: `New note “${target.title.trim()}” staged with the source cited — review in Pending to open the PR.`,
        });
        onClose();
        return;
      }
      const note = target.note;
      if (!updateInput) return;
      if (github) {
        const pr = await createUpdatePullRequest(github, updateInput);
        savePanelPr({
          path: note.repoPath,
          branch: pr.branch,
          number: pr.number,
          url: pr.url,
          recordedAt: Date.now(),
        });
        onNotice({
          text: pr.alreadyInPr
            ? `Already in the open PR for ${note.title} — nothing new to save.`
            : pr.reusedPr
              ? `Source added to the open PR for ${note.title}.`
              : `Source cited in ${note.title} — PR opened.`,
          url: pr.url,
          urlLabel: `PR #${pr.number}`,
        });
      } else {
        await api.queueUpdatePr({
          noteId: note.id > 0 ? note.id : null,
          noteSlug: note.slug,
          noteTitle: note.title,
          notePath: note.repoPath,
          outcome: "updated",
          source: "capture",
          editedBody: null,
          baseBody: updateInput.baseBody,
          baseRaw: updateInput.baseRaw,
          references: updateInput.references,
          evidenceSourceAdditions: updateInput.evidenceSourceAdditions,
          practiceChange: "",
          reviewDue: updateInput.reviewDue,
          reviewDueEdited: false,
          volatility: updateInput.volatility as "high" | "medium" | "low",
          depth: updateInput.depth as "stub" | "core",
          specialty: updateInput.specialty,
          setActive: false,
        });
        await queryClient.invalidateQueries({ queryKey: ["state"] });
        onNotice({
          text: `Capture queued for ${note.title} — opens as a PR when GitHub connects.`,
        });
      }
      onClose();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not save that capture. It is still here — try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const targetLabel =
    target?.kind === "note"
      ? target.note.title
      : target?.kind === "new"
        ? `new note “${target.title.trim()}”`
        : "";

  return (
    <Sheet
      label="Capture source to note"
      onClose={onClose}
      className={step === "review" ? "ui-sheet--wide" : undefined}
    >
      <div className="capture-sheet">
        <div className="refine-sheet-head">
          <h2 className="refine-sheet-title">
            {step === "input"
              ? "Capture source"
              : step === "target"
                ? "Cite into note"
                : `Review — ${targetLabel}`}
          </h2>
          <Button variant="text" type="button" onClick={onClose}>
            Close
          </Button>
        </div>

        {step === "input" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void lookup(input);
            }}
          >
            <label htmlFor="capture-input">URL, DOI, PMID, or selected text</label>
            <TextArea
              id="capture-input"
              aria-label="URL, DOI, PMID, or selected text"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text");
                if (!input.trim() && pasted.trim()) {
                  e.preventDefault();
                  setInput(pasted);
                  void lookup(pasted);
                }
              }}
              placeholder="Paste a guideline link, DOI, PMID, or a quote…"
              rows={3}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <label htmlFor="capture-why">
              Why saved <span className="optional">optional</span>
            </label>
            <TextField
              id="capture-why"
              aria-label="Why saved"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              placeholder="One line, lands under the citation"
              maxLength={300}
            />
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="capture-sheet-actions">
              <Button variant="primary" type="submit" disabled={busy || !input.trim()}>
                {busy ? "Looking up…" : "Look up"} {IconArrow}
              </Button>
              <Button variant="text" quiet type="button" onClick={onClose}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {step === "target" && item && meta && (
          <div>
            <div className="capture-source">
              <label htmlFor="capture-title">Source</label>
              <TextField
                id="capture-title"
                aria-label="Source title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={300}
              />
              <p className="capture-source-meta">
                {[
                  item.issuer ?? item.journal,
                  item.year,
                  item.doi ? `doi:${item.doi}` : item.pmid ? `PMID ${item.pmid}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {item.url && (
                  <>
                    {" "}
                    <a href={item.url} target="_blank" rel="noopener">
                      Open {IconExt}
                    </a>
                  </>
                )}
              </p>
              {meta.warning && (
                <p className="capture-warning" role="status">
                  {meta.warning}
                </p>
              )}
              {meta.gate?.flagged && (
                <div className="capture-gate" role="alert">
                  <Badge className="ev-badge-retracted">
                    {meta.gate.label ?? "Flagged"}
                  </Badge>
                  <Chip
                    small
                    type="button"
                    aria-pressed={gateAck}
                    onClick={() => setGateAck((v) => !v)}
                  >
                    {gateAck ? "Citing anyway ✓" : "Cite anyway"}
                  </Chip>
                </div>
              )}
            </div>

            <label htmlFor="capture-quote">
              Quote <span className="optional">optional</span>
            </label>
            <TextArea
              id="capture-quote"
              aria-label="Quote"
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              placeholder="The line worth keeping, verbatim"
              rows={2}
              maxLength={2000}
            />
            <label htmlFor="capture-why-2">
              Why saved <span className="optional">optional</span>
            </label>
            <TextField
              id="capture-why-2"
              aria-label="Why saved"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              maxLength={300}
            />

            <p className="capture-target-label" id="capture-target-label">
              Into
            </p>
            <div
              className="capture-targets"
              role="group"
              aria-labelledby="capture-target-label"
            >
              {fixedNote && (
                <button
                  type="button"
                  className="capture-target"
                  aria-pressed={target?.kind === "note" && target.note.slug === fixedNote.slug}
                  onClick={() => setTarget({ kind: "note", note: fixedNote })}
                >
                  <span className="capture-target-title">{fixedNote.title}</span>
                  <span className="capture-target-reason">This note</span>
                  {target?.kind === "note" && target.note.slug === fixedNote.slug && IconCheck}
                </button>
              )}
              {suggestions
                .filter((s) => s.note.slug !== fixedNote?.slug)
                .map((s) => {
                  const note = notes.find((n) => n.slug === s.note.slug);
                  if (!note) return null;
                  const selected =
                    target?.kind === "note" && target.note.slug === note.slug;
                  return (
                    <button
                      key={note.slug}
                      type="button"
                      className="capture-target"
                      aria-pressed={selected}
                      onClick={() => setTarget({ kind: "note", note })}
                    >
                      <span className="capture-target-title">{note.title}</span>
                      <span className="capture-target-reason">
                        {s.reasons.join(" · ")}
                      </span>
                      {selected && IconCheck}
                    </button>
                  );
                })}
              {target?.kind === "note" &&
                target.note.slug !== fixedNote?.slug &&
                !suggestions.some((s) => s.note.slug === target.note.slug) && (
                  <button
                    type="button"
                    className="capture-target"
                    aria-pressed={true}
                    onClick={() => {}}
                  >
                    <span className="capture-target-title">{target.note.title}</span>
                    <span className="capture-target-reason">Chosen</span>
                    {IconCheck}
                  </button>
                )}
            </div>

            <label htmlFor="capture-search">Another note</label>
            <TextField
              id="capture-search"
              aria-label="Another note"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes…"
              autoComplete="off"
            />
            {searchResults.length > 0 && (
              <div className="capture-targets">
                {searchResults.map((note) => (
                  <button
                    key={note.slug}
                    type="button"
                    className="capture-target"
                    aria-pressed={
                      target?.kind === "note" && target.note.slug === note.slug
                    }
                    onClick={() => {
                      setTarget({ kind: "note", note });
                      setSearch("");
                    }}
                  >
                    <span className="capture-target-title">{note.title}</span>
                    <span className="capture-target-reason mono">
                      {note.repoPath}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {target?.kind === "new" ? (
              <div className="capture-new">
                <label htmlFor="capture-new-title">New note title</label>
                <TextField
                  id="capture-new-title"
                  aria-label="New note title"
                  value={newTitle}
                  onChange={(e) => {
                    setNewTitle(e.target.value);
                    setTarget({ kind: "new", title: e.target.value, folder: newFolder });
                  }}
                  maxLength={200}
                />
                <label htmlFor="capture-new-folder">Folder</label>
                <Select
                  id="capture-new-folder"
                  aria-label="Folder"
                  value={newFolder}
                  onChange={(e) => {
                    setNewFolder(e.target.value);
                    setTarget({ kind: "new", title: newTitle, folder: e.target.value });
                  }}
                >
                  <option value="">Vault root</option>
                  {folders.map((folder) => (
                    <option key={folder} value={folder}>
                      {folder}
                    </option>
                  ))}
                </Select>
                {newNoteCheck && !newNoteCheck.ok && newTitle.trim() && (
                  <p className="form-error" role="alert">
                    {newNoteCheck.errors.join(" ")}
                  </p>
                )}
              </div>
            ) : (
              <Button
                variant="text"
                quiet
                type="button"
                onClick={() => {
                  const suggested = suggestions[0]?.note.title ?? "";
                  setNewTitle(suggested);
                  setTarget({ kind: "new", title: suggested, folder: newFolder });
                }}
              >
                New note instead…
              </Button>
            )}

            {duplicate && (
              <p className="capture-warning" role="status">
                {duplicate} Citing again adds nothing.
              </p>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="capture-sheet-actions">
              <Button
                variant="primary"
                type="button"
                disabled={!canContinue}
                onClick={() => setStep("review")}
              >
                Review {IconArrow}
              </Button>
              <Button
                variant="text"
                quiet
                type="button"
                onClick={() => setStep("input")}
              >
                Back
              </Button>
            </div>
          </div>
        )}

        {step === "review" && item && target && (
          <div>
            {duplicate && (
              <p className="capture-warning" role="status">
                {duplicate}
              </p>
            )}
            {target.kind === "new" ? (
              <DiffReview
                before=""
                after={newNoteContent}
                ariaLabel={`New note ${target.title}`}
              />
            ) : targetRaw && proposed ? (
              <DiffReview
                before={targetRaw}
                after={proposed.text}
                ariaLabel={`Changes to ${target.note.title}`}
              />
            ) : (
              <div className="capture-block-preview">
                <p className="capture-warning" role="status">
                  Note body not loaded on this device yet — this block is
                  what will be added; the PR re-checks the current note
                  before committing.
                </p>
                <pre>{block}</pre>
              </div>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="capture-sheet-actions">
              <Button
                variant="primary"
                type="button"
                disabled={busy || Boolean(duplicate)}
                onClick={() => void submit()}
              >
                {busy
                  ? "Saving…"
                  : target.kind === "new"
                    ? "Stage new note"
                    : github
                      ? "Open PR"
                      : "Queue capture"}
              </Button>
              <Button
                variant="text"
                quiet
                type="button"
                disabled={busy}
                onClick={() => setStep("target")}
              >
                Back
              </Button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
