import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Flag,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { REPO, instantLabel } from "../../app/helpers";
import { KIND_LABEL_UI, ageLabel, type DisplayNote, type Notice } from "../../app/types";
import { ShadcnButton } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Separator } from "../../components/ui/separator";
import { Textarea } from "../../components/ui/textarea";
import type { GithubConnection } from "../../github/base";
import {
  addIssueComment,
  closeIssue,
  displayIssueBody,
  listIssueComments,
  reopenIssue,
  type InboxIssue,
  type IssueComment,
} from "../../github/inbox";
import { cn } from "../../lib/utils";
import { Markdown } from "../../markdown";
import { findLinkedNote, isResolutionComment, isStaleIssue } from "./inbox-helpers";

/**
 * Calm reflection workspace for a single knowledge gap: quiet metadata
 * header, one-tap jump to the linked note (view or edit), threaded
 * findings with highlighted resolutions, and a clear composer hierarchy.
 */
export function InboxDetailPage({
  issue,
  notes,
  github,
  onClose,
  onOpenNote,
  onEditNote,
  onNotice,
  onIssueChanged,
  nextIssue = null,
  onOpenIssue,
}: {
  issue: InboxIssue;
  notes: DisplayNote[];
  github: GithubConnection | null;
  onClose: () => void;
  onOpenNote: (slug: string, heading?: string) => void;
  onEditNote?: (note: DisplayNote) => void;
  onNotice: (notice: Notice) => void;
  onIssueChanged: (issue: InboxIssue) => void;
  nextIssue?: InboxIssue | null;
  onOpenIssue?: (issue: InboxIssue) => void;
}) {
  const [comments, setComments] = useState<IssueComment[] | null>(null);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answerPostedRef = useRef<string | null>(null);

  const stale = isStaleIssue(issue);
  const linkedNote = useMemo(() => findLinkedNote(issue, notes), [issue, notes]);
  const cleanedBody = useMemo(() => displayIssueBody(issue.body), [issue.body]);
  const canAdvance = Boolean(nextIssue && onOpenIssue && nextIssue.number !== issue.number);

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
    if (comments === null && github) void loadComments();
  }, [comments, github, loadComments]);

  const addComment = async () => {
    if (!github) return;
    const text = draftText.trim();
    if (!text) {
      setError("Write a finding or note first.");
      return;
    }
    setBusy("comment");
    setError(null);
    try {
      const comment = await addIssueComment(github, issue.number, text);
      setComments((prev) => [...(prev ?? []), comment]);
      setDraftText("");
      onIssueChanged({ ...issue, comments: issue.comments + 1 });
      onNotice({ text: "Finding added." });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not post that finding.");
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (
    mode: "answered" | "note-updated",
    advance = canAdvance,
  ) => {
    if (!github) return;
    const text = draftText.trim();
    if (!text && mode === "answered") {
      setError("Add a short takeaway first — or choose Note updated.");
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
      if (advance && nextIssue && onOpenIssue) {
        onNotice({
          text:
            mode === "note-updated"
              ? "Resolved (note updated) — opened next gap."
              : "Resolved — opened next gap.",
          url: issue.url,
          urlLabel: `Issue #${issue.number}`,
        });
        onOpenIssue(nextIssue);
      } else {
        onNotice({
          text: mode === "note-updated" ? "Resolved — note updated." : "Resolved.",
          url: issue.url,
          urlLabel: `Issue #${issue.number}`,
        });
        onClose();
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message}${answerPostedRef.current === `${mode}:${text}` ? " Takeaway posted; tap resolve again to finish closing." : ""}`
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
      onNotice({
        text: "Reopened gap.",
        url: issue.url,
        urlLabel: `Issue #${issue.number}`,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reopen that.");
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(issue.url);
      onNotice({ text: "Issue link copied." });
    } catch {
      onNotice({ text: "Could not copy link." });
    }
  };

  const linkedGithubHref = issue.linkedNotePath
    ? `${REPO}${issue.linkedNotePath.split("/").map(encodeURIComponent).join("/")}`
    : null;

  return (
    <article
      className="mx-auto flex w-full max-w-[74ch] flex-col gap-5 pb-12"
      aria-label={`Issue #${issue.number}`}
    >
      <header className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{KIND_LABEL_UI[issue.kind]}</span>
          <span aria-hidden="true">·</span>
          <span>#{issue.number}</span>
          <span aria-hidden="true">·</span>
          <span>Opened {ageLabel(issue.createdAt)}</span>
          {issue.specialty && (
            <>
              <span aria-hidden="true">·</span>
              <span>{issue.specialty}</span>
            </>
          )}
          {issue.priorityHigh && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-destructive">
                <Flag className="size-3" aria-hidden="true" />
                High
              </span>
            </>
          )}
          {stale && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-[var(--flag)]">
                <Clock className="size-3" aria-hidden="true" />
                Stale
              </span>
            </>
          )}
          {issue.state === "closed" && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-[var(--done)]">
                <CheckCircle2 className="size-3" aria-hidden="true" />
                Resolved{issue.closedAt ? ` ${ageLabel(issue.closedAt)}` : ""}
              </span>
            </>
          )}
        </div>

        <h1 className="text-balance text-2xl font-semibold leading-tight tracking-tight text-foreground sm:text-[26px]">
          {issue.title}
        </h1>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {linkedNote ? (
            <>
              <ShadcnButton
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenNote(linkedNote.slug)}
              >
                <FileText className="size-3.5" aria-hidden="true" />
                <span className="max-w-[220px] truncate">{linkedNote.title}</span>
              </ShadcnButton>
              {onEditNote && (
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onEditNote(linkedNote)}
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  Edit note
                </ShadcnButton>
              )}
            </>
          ) : linkedGithubHref ? (
            <ShadcnButton type="button" variant="outline" size="sm" asChild>
              <a href={linkedGithubHref} target="_blank" rel="noopener">
                <FileText className="size-3.5" aria-hidden="true" />
                <span className="max-w-[220px] truncate">
                  {issue.linkedNoteTitle ?? issue.linkedNotePath}
                </span>
                <ExternalLink className="size-3 opacity-60" aria-hidden="true" />
              </a>
            </ShadcnButton>
          ) : null}

          <div className="ml-auto flex items-center gap-1">
            {issue.state === "closed" && github && (
              <ShadcnButton
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => void reopen()}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {busy === "reopen" ? "Reopening…" : "Reopen"}
              </ShadcnButton>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="More actions"
                >
                  <MoreHorizontal className="size-4" aria-hidden="true" />
                </ShadcnButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void copyLink()}>
                  <Copy className="size-3.5" aria-hidden="true" />
                  Copy GitHub link
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={issue.url} target="_blank" rel="noopener">
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    Open Issue #{issue.number}
                  </a>
                </DropdownMenuItem>
                {canAdvance && github && issue.state === "open" && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={busy !== null}
                      onSelect={() => void resolve("answered", false)}
                    >
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      Resolve &amp; return to list
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <Separator />

      {cleanedBody && (
        <section className="text-[15px] leading-relaxed text-foreground">
          <Markdown
            source={cleanedBody}
            notes={notes}
            onOpenNote={onOpenNote}
            repoPath={issue.linkedNotePath ?? undefined}
          />
        </section>
      )}

      {issue.state === "closed" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/60 px-4 py-3 text-sm">
          <span className="inline-flex items-center gap-2 font-medium text-[var(--done)]">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Resolved
              {issue.closedAt ? ` ${ageLabel(issue.closedAt)}` : ""}
            </span>
          </span>
          {canAdvance && nextIssue && onOpenIssue && (
            <ShadcnButton
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenIssue(nextIssue)}
            >
              Next open gap
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </ShadcnButton>
          )}
        </div>
      )}

      {github && issue.state === "open" && (
        <section
          className="rounded-lg border border-border bg-card p-4"
          aria-label="Reflect and resolve"
        >
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <label
              htmlFor={`reply-${issue.number}`}
              className="text-sm font-semibold text-foreground"
            >
              What did you find or learn?
            </label>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              ⌘/Ctrl+Enter to resolve
            </span>
          </div>
          <Textarea
            id={`reply-${issue.number}`}
            value={draftText}
            maxLength={8000}
            rows={3}
            onChange={(e) => {
              setDraftText(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && busy === null) {
                e.preventDefault();
                void resolve(draftText.trim() ? "answered" : "note-updated");
              }
            }}
            placeholder="Key takeaway, source, or what future-you should remember…"
          />
          {error && (
            <p className="mt-2 text-xs font-medium text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <ShadcnButton
              type="button"
              variant="default"
              size="sm"
              disabled={busy !== null}
              onClick={() => void resolve("answered")}
            >
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              {busy === "answered"
                ? "Resolving…"
                : canAdvance
                  ? "Resolve & next"
                  : "Resolve"}
            </ShadcnButton>
            <ShadcnButton
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => void resolve("note-updated")}
            >
              <BookOpen className="size-3.5" aria-hidden="true" />
              {busy === "note-updated" ? "Closing…" : "Note updated"}
            </ShadcnButton>
            <ShadcnButton
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => void addComment()}
            >
              <MessageSquare className="size-3.5" aria-hidden="true" />
              {busy === "comment" ? "Saving…" : "Log finding"}
            </ShadcnButton>
          </div>
        </section>
      )}

      <Separator />

      <section className="flex flex-col gap-3" aria-label="Findings and notes">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground tabular-nums">
            Findings &amp; reflection · {comments ? comments.length : issue.comments}
          </h2>
        </div>

        {!github ? (
          <p className="text-sm text-muted-foreground">
            Connect GitHub to view comments or resolve this gap.
          </p>
        ) : comments === null && !commentsError ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading comments">
            <div className="h-14 animate-pulse rounded-md bg-muted" />
            <div className="h-14 animate-pulse rounded-md bg-muted" />
          </div>
        ) : commentsError ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
            <span>{commentsError}</span>
            <ShadcnButton
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadComments()}
            >
              Retry
            </ShadcnButton>
          </div>
        ) : comments && comments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No findings recorded yet. Add a quick note above as you look it up.
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {(comments ?? []).map((comment) => {
              const resolved = isResolutionComment(comment.body);
              return (
                <li
                  key={comment.id}
                  className={cn(
                    "rounded-lg border p-3.5 text-sm",
                    resolved
                      ? "border-border bg-muted/60"
                      : "border-transparent bg-transparent px-0 py-2 border-b-border rounded-none last:border-b-0",
                  )}
                >
                  <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                    {resolved && (
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--done)]">
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                        Resolution
                      </span>
                    )}
                    {resolved && <span aria-hidden="true">·</span>}
                    {comment.author && (
                      <>
                        <span className="font-medium text-foreground">{comment.author}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>{instantLabel(comment.createdAt)}</span>
                  </div>
                  <div className="text-[14.5px] leading-relaxed text-foreground">
                    <Markdown
                      source={displayIssueBody(comment.body)}
                      notes={notes}
                      onOpenNote={onOpenNote}
                      repoPath={issue.linkedNotePath ?? undefined}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </article>
  );
}
