/* Moved verbatim from App.tsx (refactor Pass 2): lines 4195-4785. */
import { REPO, instantLabel, normText } from "../../app/helpers";
import { type DisplayNote, KIND_LABEL_UI, type Notice, type Pending, ageDays, ageLabel } from "../../app/types";
import { type CaptureDraft, type GithubConnection, type InboxIssue, type InboxKind, type IssueComment, addIssueComment, closeIssue, displayIssueBody, listIssueComments, parseVaultPath, reopenIssue, sortInboxIssues } from "../../github";
import { Markdown } from "../../markdown";
import { IconBook, IconCheck, IconChev, IconClock, IconComment, IconExt, IconFlag, IconLink, IconSync } from "../../ui/icons";
import { Badge, Button, Chip, IconButton, ListRow, TextArea } from "../../ui/primitives";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface QueuedCapture {
  pendingId: number;
  draft: CaptureDraft;
  createdAt: string;
}

export function queuedCapture(p: Pending): QueuedCapture | null {
  if (!["uncertain", "lookup_later", "search_miss"].includes(p.kind)) return null;
  const capture = p.detail.capture;
  if (capture && typeof capture === "object") {
    const c = capture as Record<string, unknown>;
    if (typeof c.question === "string" && c.question.trim()) {
      const kind: InboxKind =
        c.kind === "lookup-later" || c.kind === "search-miss" ? c.kind : "uncertainty";
      return {
        pendingId: p.id,
        createdAt: p.createdAt,
        draft: {
          kind,
          question: c.question,
          context: typeof c.context === "string" ? c.context : "",
          priorityHigh: c.priorityHigh === true,
          noteTitle: typeof c.noteTitle === "string" ? c.noteTitle : null,
          notePath: typeof c.notePath === "string" ? c.notePath : null,
          specialty: typeof c.specialty === "string" ? c.specialty : null,
        },
      };
    }
  }
  if (p.kind === "search_miss") {
    const query = typeof p.detail.query === "string" ? p.detail.query : p.noteTitle;
    return {
      pendingId: p.id,
      createdAt: p.createdAt,
      draft: { kind: "search-miss", question: query },
    };
  }
  if (typeof p.detail.uncertainty === "string" && p.detail.uncertainty.trim()) {
    const notePath = typeof p.detail.repoPath === "string" ? p.detail.repoPath : null;
    return {
      pendingId: p.id,
      createdAt: p.createdAt,
      draft: {
        kind: p.kind === "lookup_later" ? "lookup-later" : "uncertainty",
        question: p.detail.uncertainty,
        noteTitle: p.noteTitle || null,
        notePath,
        specialty: notePath ? parseVaultPath(notePath).folderSpecialty || null : null,
      },
    };
  }
  return null;
}

export function InboxIssueRow({
  issue,
  notes,
  github,
  onOpenNote,
  onNotice,
  onIssueChanged,
}: {
  issue: InboxIssue;
  notes: DisplayNote[];
  github: GithubConnection | null;
  onOpenNote: (slug: string, heading?: string) => void;
  onNotice: (notice: Notice) => void;
  onIssueChanged: (issue: InboxIssue) => void;
}) {
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<IssueComment[] | null>(null);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answerPostedRef = useRef<string | null>(null);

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

  const loadComments = useCallback(async () => {
    if (!github) return;
    setCommentsError(null);
    try {
      setComments(await listIssueComments(github, issue.number));
    } catch (e) {
      setCommentsError(
        e instanceof Error ? e.message : "Could not load comments. Try again.",
      );
    }
  }, [github, issue.number]);

  useEffect(() => {
    if (open && comments === null && github) void loadComments();
  }, [open, comments, github, loadComments]);

  const stale = issue.state === "open" && ageDays(issue.createdAt) > 30;

  const addComment = async () => {
    if (!github) return;
    const text = commentText.trim();
    if (!text) {
      setError("Write the comment first.");
      return;
    }
    setBusy("comment");
    setError(null);
    try {
      const comment = await addIssueComment(github, issue.number, text);
      setComments((prev) => [...(prev ?? []), comment]);
      setCommentText("");
      onIssueChanged({ ...issue, comments: issue.comments + 1 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not post that comment.");
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (mode: "answered" | "note-updated") => {
    if (!github) return;
    const text = answer.trim();
    if (!text) {
      setError("Write the answer first.");
      return;
    }
    setBusy(mode);
    setError(null);
    try {
      if (answerPostedRef.current !== text) {
        const comment = await addIssueComment(
          github,
          issue.number,
          [
            "## Resolution",
            "",
            text,
            "",
            mode === "note-updated"
              ? "Closed as resolved — note updated."
              : "Closed as resolved — answered, no note change needed.",
          ].join("\n"),
        );
        answerPostedRef.current = text;
        setComments((prev) => [...(prev ?? []), comment]);
      }
      await closeIssue(github, issue.number);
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
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message}${answerPostedRef.current === text ? " Answer posted; tap resolve again to retry closing." : ""}`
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

  return (
    <li className={`inbox-row${issue.state === "closed" ? " is-closed" : ""}`}>
      <div className="inbox-row-head">
        <ListRow
          type="button"
          className="inbox-row-btn"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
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
          <span className="row-chev" aria-hidden="true">
            {IconChev}
          </span>
        </ListRow>
        {issue.state === "closed" && github && (
          <Button variant="text" quiet
            type="button"
            className="inbox-reopen"
            disabled={busy !== null}
            onClick={() => void reopen()}
          >
            {busy === "reopen" ? "Reopening…" : "Reopen"}
          </Button>
        )}
      </div>
      {open && (
        <div className="inbox-body">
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
              <Button variant="text"
                type="button"
               
                onClick={() => onOpenNote(linkedNote.slug)}
              >
                {IconLink}
                {linkedNote.title}
              </Button>
            ) : issue.linkedNotePath ? (
              <a
                className="text-btn"
                href={`${REPO}${issue.linkedNotePath.split("/").map(encodeURIComponent).join("/")}`}
                target="_blank"
                rel="noopener"
              >
                {IconLink}
                {issue.linkedNoteTitle ?? issue.linkedNotePath} {IconExt}
              </a>
            ) : null}
            <a className="text-btn quiet" href={issue.url} target="_blank" rel="noopener">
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
                <label htmlFor={`comment-${issue.number}`}>Add comment</label>
                <TextArea
                  id={`comment-${issue.number}`}
                  value={commentText}
                  maxLength={8000}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Finding or source"
                  rows={2}
                />
                <Button variant="text"
                  type="button"
                 
                  disabled={busy !== null}
                  onClick={() => void addComment()}
                >
                  {busy === "comment" ? "Posting…" : "Post"}
                </Button>
              </div>
            )}
          </div>

          {github && issue.state === "open" && (
            <div className="resolve-form">
              <label htmlFor={`resolve-${issue.number}`}>Resolve</label>
              <TextArea
                id={`resolve-${issue.number}`}
                value={answer}
                maxLength={8000}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="Answer, with source"
                rows={3}
              />
              <div className="u-row">
                <Button variant="text"
                  type="button"
                 
                  disabled={busy !== null}
                  onClick={() => void resolve("answered")}
                >
                  {IconCheck}
                  {busy === "answered" ? "Closing…" : "Answered"}
                </Button>
                <Button variant="text"
                  type="button"
                 
                  disabled={busy !== null}
                  onClick={() => void resolve("note-updated")}
                >
                  {IconBook}
                  {busy === "note-updated" ? "Closing…" : "Note updated"}
                </Button>
              </div>
            </div>
          )}
          {error && <p className="form-error">{error}</p>}
        </div>
      )}
    </li>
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
  onOpenNote,
  onNotice,
  onIssueChanged,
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
  onOpenNote: (slug: string, heading?: string) => void;
  onNotice: (notice: Notice) => void;
  onIssueChanged: (issue: InboxIssue) => void;
  goGithub: () => void;
  /** Queued captures also live in the unified Pending tray. */
  onOpenPending?: () => void;
}) {
  const [kindFilter, setKindFilter] = useState<InboxKind | "all">("all");
  const [highOnly, setHighOnly] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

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
            {queued.map((q) => (
              <li key={q.pendingId}>
                <Badge className={`kind-tag kind-${q.draft.kind}`}>
                  {KIND_LABEL_UI[q.draft.kind]}
                </Badge>
                {q.draft.priorityHigh && (
                  <Badge className="kind-priority">{IconFlag}High</Badge>
                )}
                <span className="queued-q">{q.draft.question}</span>
                <span className="row-meta">
                  {ageLabel(q.createdAt)}
                  {q.draft.noteTitle ? ` · ${q.draft.noteTitle}` : ""}
                </span>
              </li>
            ))}
          </ul>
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
              github={github}
              onOpenNote={onOpenNote}
              onNotice={onNotice}
              onIssueChanged={onIssueChanged}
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
              {resolved.slice(0, 20).map((issue) => (
                <InboxIssueRow
                  key={issue.number}
                  issue={issue}
                  notes={notes}
                  github={github}
                  onOpenNote={onOpenNote}
                  onNotice={onNotice}
                  onIssueChanged={onIssueChanged}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

