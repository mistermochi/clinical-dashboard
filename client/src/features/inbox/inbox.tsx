/* Moved verbatim from App.tsx (refactor Pass 2): lines 4195-4785. */
import "./inbox.css";
import { REPO, instantLabel, normText } from "../../app/helpers";
import { type DisplayNote, KIND_LABEL_UI, type Notice, ageDays, ageLabel } from "../../app/types";
import type { GithubConnection } from "../../github/base";
import { type InboxIssue, type InboxKind, type IssueComment, addIssueComment, closeIssue, displayIssueBody, listIssueComments, reopenIssue, sortInboxIssues } from "../../github/inbox";

import { Markdown } from "../../markdown";
import { IconBook, IconCheck, IconChev, IconClock, IconComment, IconExt, IconFlag, IconLink, IconSync } from "../../ui/icons";
import { Badge, Button, Chip, ConfirmButton, IconButton, ListRow, TextArea } from "../../ui/primitives";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type QueuedCapture } from "./queued";

export function InboxIssueRow({
  issue,
  notes,
  onIssueSelected,
}: {
  issue: InboxIssue;
  notes: DisplayNote[];
  onIssueSelected: (issue: InboxIssue) => void;
}) {
  const linkedNote = useMemo(() => {
    if (issue.linkedNotePath) {
      const byPath = notes.find(
        (n) => n.repoPath.toLowerCase() === issue.linkedNotePath?.toLowerCase(),
      );
      if (byPath) return byPath;
    }
    if (issue.linkedNoteTitle)
      return (
        notes.find((n) => normText(n.title) === normText(issue.linkedNoteTitle ?? "")) ??
        null
      );
    return null;
  }, [issue.linkedNotePath, issue.linkedNoteTitle, notes]);

  const stale = issue.state === "open" && ageDays(issue.createdAt) > 30;

  return (
    <li className={`inbox-row${issue.state === "closed" ? " is-closed" : ""}`}>
      <ListRow
        type="button"
        className="inbox-row-btn"
        onClick={() => onIssueSelected(issue)}
      >
        <span className="row-main">
          <span className="inbox-tags">
            <Badge className={`kind-tag kind-${issue.kind}`}>
              {KIND_LABEL_UI[issue.kind]}
            </Badge>
            {issue.priorityHigh && (
              <Badge className="kind-priority">{IconFlag}High</Badge>
            )}
            {stale && <Badge className="kind-stale">{IconClock}Stale</Badge>}
            {issue.state === "closed" && (
              <Badge className="kind-closed">Resolved</Badge>
            )}
          </span>
          <span className="row-title">{issue.title}</span>
          <span className="row-meta">
            #{issue.number} · {ageLabel(issue.createdAt)}
            {issue.specialty ? ` · ${issue.specialty}` : ""}
            {issue.linkedNoteTitle || linkedNote
              ? ` · ${linkedNote?.title ?? issue.linkedNoteTitle}`
              : ""}
            {` · ${issue.comments} ${issue.comments === 1 ? "comment" : "comments"}`}
            {issue.state === "closed" && issue.closedAt
              ? ` · closed ${ageLabel(issue.closedAt)}`
              : ""}
          </span>
        </span>
      </ListRow>
    </li>
  );
}

/* Full-screen/drawer detail view for an inbox issue, mirroring the
 * NotePage pattern: list on the left panel, detail in the main panel. */
export function InboxDetailPage({
  issue,
  notes,
  github,
  onClose,
  onOpenNote,
  onNotice,
  onIssueChanged,
}: {
  issue: InboxIssue;
  notes: DisplayNote[];
  github: GithubConnection | null;
  onClose: () => void;
  onOpenNote: (slug: string, heading?: string) => void;
  onNotice: (notice: Notice) => void;
  onIssueChanged: (issue: InboxIssue) => void;
}) {
  const [comments, setComments] = useState<IssueComment[] | null>(null);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  /* One box, three submit actions (audit P1-15): comment vs
   * resolve were two near-identical textareas. */
  const [draftText, setDraftText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answerPostedRef = useRef<string | null>(null);
  const stale = issue.state === "open" && ageDays(issue.createdAt) > 30;

  const loadComments = useCallback(async () => {
    if (!github) return;
    setCommentsError(null);
    try {
      setComments(await listIssueComments(github, issue.number));
    } catch (e) {
      setCommentsError(e instanceof Error ? e.message : "Could not load comments. Try again.");
    }
  }, [github, issue.number]);

  useEffect(() => {
    if (comments === null && github) void loadComments();
  }, [comments, github, loadComments]);

  const addComment = async () => {
    if (!github) return;
    const text = draftText.trim();
    if (!text) {
      setError("Write the comment first.");
      return;
    }
    setBusy("comment");
    setError(null);
    try {
      const comment = await addIssueComment(github, issue.number, text);
      setComments((prev) => [...(prev ?? []), comment]);
      setDraftText("");
      onIssueChanged({ ...issue, comments: issue.comments + 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not post that comment.");
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (mode: "answered" | "note-updated") => {
    if (!github) return;
    const text = draftText.trim();
    /* "Note updated" needs no answer text (audit P1-15). */
    if (!text && mode === "answered") {
      setError("Write the answer first — or use Note updated.");
      return;
    }
    setBusy(mode);
    setError(null);
    try {
      if (answerPostedRef.current !== `${mode}:${text}`) {
        const comment = await addIssueComment(
          github,
          issue.number,
          [
            "## Resolution",
            "",
            ...(text ? [text, ""] : []),
            mode === "note-updated"
              ? "Closed as resolved — note updated."
              : "Closed as resolved — answered, no note change needed.",
          ].join("\n"),
        );
        answerPostedRef.current = `${mode}:${text}`;
        setComments((prev) => [...(prev ?? []), comment]);
      }
      await closeIssue(github, issue.number);
      setDraftText("");
      onIssueChanged({
        ...issue,
        state: "closed",
        stateReason: "completed",
        closedAt: new Date().toISOString(),
        comments: issue.comments + 1,
      });
      onNotice({
        text: mode === "note-updated" ? "Resolved — note updated." : "Resolved.",
        url: issue.url,
        urlLabel: `Issue #${issue.number}`,
      });
      onClose();
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message}${answerPostedRef.current === `${mode}:${text}` ? " Answer posted; tap resolve again to retry closing." : ""}`
          : "Could not resolve that. Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const reopen = async () => {
    if (!github) return;
    setBusy("reopen");
    setError(null);
    try {
      await reopenIssue(github, issue.number);
      onIssueChanged({ ...issue, state: "open", stateReason: null, closedAt: null });
      onNotice({ text: "Reopened.", url: issue.url, urlLabel: `Issue #${issue.number}` });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reopen that.");
    } finally {
      setBusy(null);
    }
  };

  const linkedNote = useMemo(() => {
    if (issue.linkedNotePath) {
      const byPath = notes.find(
        (n) => n.repoPath.toLowerCase() === issue.linkedNotePath?.toLowerCase(),
      );
      if (byPath) return byPath;
    }
    if (issue.linkedNoteTitle)
      return (
        notes.find((n) => normText(n.title) === normText(issue.linkedNoteTitle ?? "")) ??
        null
      );
    return null;
  }, [issue.linkedNotePath, issue.linkedNoteTitle, notes]);

  return (
    <section className="inbox-detail" aria-label={`Issue #${issue.number}`}>
      <header className="inbox-detail-head">
        <IconButton type="button" aria-label="Back to inbox" onClick={onClose}>
          {IconChev}
        </IconButton>
        <h1>{issue.title}</h1>
        <div className="inbox-tags">
          <Badge className={`kind-tag kind-${issue.kind}`}>
            {KIND_LABEL_UI[issue.kind]}
          </Badge>
          {issue.priorityHigh && <Badge className="kind-priority">{IconFlag}High</Badge>}
          {stale && <Badge className="kind-stale">{IconClock}Stale</Badge>}
          {issue.state === "closed" && <Badge className="kind-closed">Resolved</Badge>}
        </div>
      </header>
      <div className="inbox-detail-body">
        {displayIssueBody(issue.body) ? (
          <Markdown
            source={displayIssueBody(issue.body)}
            notes={notes}
            onOpenNote={onOpenNote}
            repoPath={issue.linkedNotePath ?? undefined}
          />
        ) : null}
        <div className="inbox-links">
          {linkedNote ? (
            <Button variant="text" type="button" onClick={() => onOpenNote(linkedNote.slug)}>
              {IconLink}
              {linkedNote.title}
            </Button>
          ) : issue.linkedNotePath ? (
            <a
              className="ui-btn ui-btn--text"
              href={`${REPO}${issue.linkedNotePath.split("/").map(encodeURIComponent).join("/")}`}
              target="_blank"
              rel="noopener"
            >
              {IconLink}
              {issue.linkedNoteTitle ?? issue.linkedNotePath} {IconExt}
            </a>
          ) : null}
          <a className="ui-btn ui-btn--text ui-btn--text-quiet" href={issue.url} target="_blank" rel="noopener">
            Issue #{issue.number} {IconExt}
          </a>
        </div>

        <div className="inbox-comments">
          <h3>
            {IconComment}Comments
            {comments ? ` · ${comments.length}` : ` · ${issue.comments}`}
          </h3>
          {!github ? null : comments === null && !commentsError ? (
            <p className="inbox-note">Loading…</p>
          ) : commentsError ? (
            <p className="form-error">
              {commentsError}{" "}
              <Button variant="text" type="button" onClick={() => void loadComments()}>
                Retry
              </Button>
            </p>
          ) : comments && comments.length === 0 ? null : (
            <ul className="comment-list">
              {(comments ?? []).map((comment) => (
                <li key={comment.id}>
                  <p className="comment-meta">
                    {comment.author ? `${comment.author} · ` : ""}
                    {instantLabel(comment.createdAt)}
                  </p>
                  <Markdown
                    source={displayIssueBody(comment.body)}
                    notes={notes}
                    onOpenNote={onOpenNote}
                    repoPath={issue.linkedNotePath ?? undefined}
                  />
                </li>
              ))}
            </ul>
          )}
          {github && issue.state === "open" && (
            <div className="comment-form">
              <label htmlFor={`reply-${issue.number}`}>Comment or resolve</label>
              <TextArea
                id={`reply-${issue.number}`}
                value={draftText}
                maxLength={8000}
                onChange={(e) => setDraftText(e.target.value)}
                placeholder="Finding, source or answer"
                rows={3}
              />
              <div className="u-row">
                <Button variant="text" type="button" disabled={busy !== null} onClick={() => void addComment()}>
                  {busy === "comment" ? "Posting…" : "Post comment"}
                </Button>
                <Button variant="text" type="button" disabled={busy !== null} onClick={() => void resolve("answered")}>
                  {IconCheck}
                  {busy === "answered" ? "Closing…" : "Answered"}
                </Button>
                <Button variant="text" type="button" disabled={busy !== null} onClick={() => void resolve("note-updated")}>
                  {IconBook}
                  {busy === "note-updated" ? "Closing…" : "Note updated"}
                </Button>
              </div>
            </div>
          )}
        </div>

        {error && <p className="form-error">{error}</p>}
      </div>
      {issue.state === "closed" && github && (
        <footer className="inbox-detail-foot">
          <Button variant="text" quiet type="button" disabled={busy !== null} onClick={() => void reopen()}>
            {busy === "reopen" ? "Reopening…" : "Reopen"}
          </Button>
        </footer>
      )}
    </section>
  );
}

export function Inbox({
  notes,
  github,
  issues,
  loading,
  error,
  queued,
  syncing,
  syncError,
  onRefresh,
  onSyncQueued,
  onDiscardQueued,
  onIssueSelected,
  onOpenNote,
  goGithub,
  onOpenPending,
}: {
  notes: DisplayNote[];
  github: GithubConnection | null;
  issues: InboxIssue[] | null;
  loading: boolean;
  error: string | null;
  queued: QueuedCapture[];
  syncing: boolean;
  syncError: string | null;
  onRefresh: () => void;
  onSyncQueued: () => void;
  /** Discard one queued capture (audit P1-15 dead end). */
  onDiscardQueued?: (pendingId: number) => Promise<void>;
  /** Select an inbox issue to open its detail view. */
  onIssueSelected: (issue: InboxIssue) => void;
  onOpenNote: (slug: string, heading?: string) => void;
  onNotice: (notice: Notice) => void;
  goGithub: () => void;
  /** Queued captures also live in the unified Pending tray. */
  onOpenPending?: () => void;
}) {
  const [kindFilter, setKindFilter] = useState<InboxKind | "all">("all");
  const [highOnly, setHighOnly] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [resolvedCount, setResolvedCount] = useState(20);
  const [queuedOpen, setQueuedOpen] = useState<number | null>(null);
  const [discardError, setDiscardError] = useState<string | null>(null);

  const open = useMemo(
    () => sortInboxIssues((issues ?? []).filter((i) => i.state === "open")),
    [issues],
  );
  const resolved = useMemo(
    () => sortInboxIssues((issues ?? []).filter((i) => i.state === "closed")),
    [issues],
  );
  const visibleOpen = open.filter(
    (i) => (kindFilter === "all" || i.kind === kindFilter) && (!highOnly || i.priorityHigh),
  );
  const highCount = open.filter((i) => i.priorityHigh).length;
  const kindCount = (kind: InboxKind) => open.filter((i) => i.kind === kind).length;

  return (
    <section aria-label="Inbox">
      <div className="inbox-bar" aria-live="polite">
        <span className="inbox-count">
          {github
            ? loading && issues === null
              ? "Loading…"
              : `${open.length} open${highCount ? ` · ${highCount} high` : ""}`
            : "Not connected"}
        </span>
        {queued.length > 0 && <span className="pending-count">{queued.length} queued</span>}
        {github ? (
          <IconButton
            type="button"
           
            aria-label="Refresh Inbox"
            disabled={loading}
            onClick={onRefresh}
          >
            {IconSync}
          </IconButton>
        ) : (
          <Button variant="text" quiet type="button" onClick={goGithub}>
            Connect GitHub
          </Button>
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}{" "}
          <Button variant="text" type="button" onClick={onRefresh}>
            Retry
          </Button>
        </p>
      )}
      {syncError && (
        <p className="form-error" role="alert">
          {syncError}
        </p>
      )}

      {queued.length > 0 && (
        <div className="queued-box">
          <h2>
            {IconClock}Queued ({queued.length})
          </h2>
          <ul>
            {queued.map((q) => {
              const expanded = queuedOpen === q.pendingId;
              const linked = q.draft.notePath
                ? notes.find((n) => n.repoPath.toLowerCase() === q.draft.notePath?.toLowerCase())
                : q.draft.noteTitle
                  ? notes.find((n) => normText(n.title) === normText(q.draft.noteTitle ?? ""))
                  : undefined;
              return (
              <li key={q.pendingId}>
                <button
                  type="button"
                  className="queued-row-btn"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} queued capture: ${q.draft.question}`}
                  onClick={() => setQueuedOpen(expanded ? null : q.pendingId)}
                >
                  <span className="inbox-tags">
                    <Badge className={`kind-tag kind-${q.draft.kind}`}>
                      {KIND_LABEL_UI[q.draft.kind]}
                    </Badge>
                    {q.draft.priorityHigh && (
                      <Badge className="kind-priority">{IconFlag}High</Badge>
                    )}
                  </span>
                  <span className="queued-q">{q.draft.question}</span>
                  <span className="row-meta">
                    {ageLabel(q.createdAt)}
                    {q.draft.noteTitle ? ` · ${q.draft.noteTitle}` : ""}
                    {" · queued — opens as an issue on sync"}
                  </span>
                </button>
                {expanded && (
                  <div className="queued-detail">
                    {q.draft.context && <p>{q.draft.context}</p>}
                    <div className="u-row">
                      {linked && (
                        <Button variant="text" type="button" onClick={() => onOpenNote(linked.slug)}>
                          {IconLink}{linked.title}
                        </Button>
                      )}
                      {onDiscardQueued && (
                        <ConfirmButton
                          variant="text"
                          danger
                          type="button"
                          confirmLabel="Discard queued capture? Tap again"
                          onConfirm={() => {
                            setDiscardError(null);
                            onDiscardQueued(q.pendingId).catch((e: unknown) =>
                              setDiscardError(e instanceof Error ? e.message : "Could not discard that capture."),
                            );
                          }}
                        >
                          Discard
                        </ConfirmButton>
                      )}
                    </div>
                  </div>
                )}
              </li>
              );
            })}
          </ul>
          {discardError && <p className="form-error" role="alert">{discardError}</p>}
          {github && (
            <Button variant="text"
              type="button"

              disabled={syncing}
              onClick={onSyncQueued}
            >
              {IconSync}
              {syncing ? "Syncing…" : "Sync now"}
            </Button>
          )}
          {onOpenPending && (
            <Button variant="text" quiet type="button" onClick={onOpenPending}>
              See all pending
            </Button>
          )}
        </div>
      )}

      {github && issues !== null && open.length > 0 && (
        <div className="chip-row" role="group" aria-label="Filter Inbox">
          <Chip small
            type="button"
           
            aria-pressed={kindFilter === "all" && !highOnly}
            onClick={() => {
              setKindFilter("all");
              setHighOnly(false);
            }}
          >
            All <span className="chip-count">{open.length}</span>
          </Chip>
          {(Object.keys(KIND_LABEL_UI) as InboxKind[]).map((kind) => (
            <Chip small
              key={kind}
              type="button"
             
              aria-pressed={kindFilter === kind}
              onClick={() => setKindFilter(kindFilter === kind ? "all" : kind)}
            >
              {KIND_LABEL_UI[kind]} <span className="chip-count">{kindCount(kind)}</span>
            </Chip>
          ))}
          <Chip small
            type="button"
            className="priority-chip"
            aria-pressed={highOnly}
            onClick={() => setHighOnly((v) => !v)}
          >
            {IconFlag}High <span className="chip-count">{highCount}</span>
          </Chip>
        </div>
      )}

      {github && issues !== null && visibleOpen.length === 0 && (
        <p className="queue-empty">{open.length === 0 ? "Inbox clear." : "No matches."}</p>
      )}
      {visibleOpen.length > 0 && (
        <ul className="notes-list inbox-list">
          {visibleOpen.map((issue) => (
            <InboxIssueRow
              key={issue.number}
              issue={issue}
              notes={notes}
              onIssueSelected={onIssueSelected}
            />
          ))}
        </ul>
      )}

      {resolved.length > 0 && (
        <div className="resolved-box">
          <Button variant="text" quiet
            type="button"
           
            aria-expanded={showResolved}
            onClick={() => setShowResolved((v) => !v)}
          >
            {showResolved ? "Hide" : "Show"} resolved ({resolved.length})
          </Button>
          {showResolved && (
            <ul className="notes-list inbox-list">
              {resolved.slice(0, resolvedCount).map((issue) => (
                <InboxIssueRow
                  key={issue.number}
                  issue={issue}
                  notes={notes}
                  onIssueSelected={onIssueSelected}
                />
              ))}
            </ul>
          )}
          {showResolved && resolved.length > resolvedCount && (
            <Button variant="text" quiet type="button"
              onClick={() => setResolvedCount((c) => c + 20)}>
              Show more resolved ({resolved.length - resolvedCount} remaining)
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

