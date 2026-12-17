/* Extracted verbatim from App root (refactor Pass 2). */
import { api } from "../api";
import { type GithubConnection, type InboxIssue, PRIORITY_LABEL, addIssueComment, addIssueLabels, captureCommentBody, createInboxIssue, todayLocal } from "../github";
import { normText } from "./helpers";
import { type CaptureInput, type CaptureResult, type Notice, draftFromCapture } from "./types";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

export function useCapture({ connected, connection, inboxIssues, refreshInbox, setNotice }: {
  connected: boolean;
  connection: GithubConnection | null;
  inboxIssues: InboxIssue[] | null;
  refreshInbox: () => Promise<void>;
  setNotice: (notice: Notice) => void;
}) {
  const queryClient = useQueryClient();
const queueCapture = useCallback(
  async (input: CaptureInput): Promise<void> => {
    if (input.note && input.note.id > 0 && input.kind !== "search-miss") {
      await api.logUncertainty({
        noteId: input.note.id,
        text: input.question,
        context: input.context || undefined,
        priorityHigh: input.priorityHigh,
        kind: input.kind,
      });
    } else {
      await api.queueInboxCapture({
        kind: input.kind,
        question: input.question,
        context: input.context || undefined,
        priorityHigh: input.priorityHigh,
        noteTitle: input.note?.title,
        notePath: input.note?.repoPath,
        specialty:
          input.note?.folderSpecialty || input.note?.specialty || undefined,
      });
    }
    await queryClient.invalidateQueries({ queryKey: ["state"] });
  },
  [queryClient],
);

/**
 * Capture from a note or Quick add. Connected: opens a labelled issue
 * straight away. Not connected, or GitHub unreachable: queues in the
 * outbox and syncs on connect — capture never blocks mid-clinic.
 */
const submitCapture = useCallback(
  async (input: CaptureInput): Promise<CaptureResult> => {
    const conn = connected ? connection : null;
    if (conn) {
      try {
        const issue = await createInboxIssue(conn, draftFromCapture(input));
        if (input.note && input.note.id > 0 && input.kind !== "search-miss") {
          await api
            .logUncertainty({
              noteId: input.note.id,
              text: input.question,
              context: input.context || undefined,
              priorityHigh: input.priorityHigh,
              kind: input.kind,
              queueOutbox: false,
            })
            .catch(() => {});
          await queryClient.invalidateQueries({ queryKey: ["state"] });
        }
        setNotice({
          text: "Added to Inbox.",
          url: issue.url,
          urlLabel: `Issue #${issue.number}`,
        });
        void refreshInbox();
        return { status: "created", issue };
      } catch {
        await queueCapture(input);
        setNotice({
          text: "Queued — opens in Inbox when GitHub connects.",
        });
        return { status: "queued" };
      }
    }
    await queueCapture(input);
    setNotice({
      text: "Queued for Inbox.",
    });
    return { status: "queued" };
  },
  [connected, connection, queueCapture, queryClient, refreshInbox],
);

/** Duplicate hint: append the capture to a similar open issue instead. */
const appendCapture = useCallback(
  async (issue: InboxIssue, input: CaptureInput): Promise<CaptureResult> => {
    const conn = connected ? connection : null;
    if (!conn) throw new Error("Connect GitHub to append to an open item.");
    await addIssueComment(
      conn,
      issue.number,
      captureCommentBody(draftFromCapture(input), todayLocal()),
    );
    if (input.priorityHigh && !issue.priorityHigh)
      await addIssueLabels(conn, issue.number, [PRIORITY_LABEL]);
    if (input.note && input.note.id > 0 && input.kind !== "search-miss") {
      await api
        .logUncertainty({
          noteId: input.note.id,
          text: input.question,
          context: input.context || undefined,
          priorityHigh: input.priorityHigh,
          kind: input.kind,
          queueOutbox: false,
        })
        .catch(() => {});
      await queryClient.invalidateQueries({ queryKey: ["state"] });
    }
    setNotice({
      text: "Appended to open item.",
      url: issue.url,
      urlLabel: `Issue #${issue.number}`,
    });
    void refreshInbox();
    return { status: "appended", issue };
  },
  [connected, connection, queryClient, refreshInbox],
);

/** Search misses route to the Inbox as search-miss issues. */
const submitSearchMiss = useCallback(
  async (query: string): Promise<CaptureResult> => {
    const conn = connected ? connection : null;
    if (conn) {
      const existing = (inboxIssues ?? []).find(
        (i) =>
          i.state === "open" &&
          i.kind === "search-miss" &&
          normText(i.title) === normText(`Search miss: ${query}`),
      );
      if (existing) {
        setNotice({
          text: `“${query}” already in Inbox.`,
          url: existing.url,
          urlLabel: `Issue #${existing.number}`,
        });
        return { status: "appended", issue: existing };
      }
      try {
        const issue = await createInboxIssue(conn, {
          kind: "search-miss",
          question: query,
        });
        setNotice({
          text: `Search miss logged — “${query}”.`,
          url: issue.url,
          urlLabel: `Issue #${issue.number}`,
        });
        void refreshInbox();
        return { status: "created", issue };
      } catch {
        // Fall through to the queue below.
      }
    }
    const result = await api.logSearchMiss({ query });
    await queryClient.invalidateQueries({ queryKey: ["state"] });
    setNotice({
      text: result.alreadyLogged
        ? `“${query}” already queued.`
        : "Search miss queued.",
    });
    return { status: "queued" };
  },
  [connected, connection, inboxIssues, queryClient, refreshInbox],
);

/**
 * Sync queued captures to GitHub: one labelled issue each, then mark
 * the outbox row synced. Runs on connect for rows not yet attempted
 * this session, and on demand from the Inbox.
 */
  return { submitCapture, appendCapture, submitSearchMiss };
}
