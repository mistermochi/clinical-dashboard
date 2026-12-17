/* Extracted verbatim from App root (refactor Pass 2). */
import { api } from "../api";
import { type QueuedCapture, queuedCapture } from "../features/inbox/inbox";
import { type GithubConnection, type InboxIssue, createInboxIssue, listInboxIssues, sortInboxIssues } from "../github";
import { type Notice, type State } from "./types";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export function useInboxSync({ state, connected, connection, connectionRef, setNotice }: {
  state: State | undefined;
  connected: boolean;
  connection: GithubConnection | null;
  connectionRef: { current: GithubConnection | null };
  setNotice: (notice: Notice) => void;
}) {
  const queryClient = useQueryClient();
const [inboxIssues, setInboxIssues] = useState<InboxIssue[] | null>(null);
const [inboxLoading, setInboxLoading] = useState(false);
const [inboxError, setInboxError] = useState<string | null>(null);
const [inboxSyncing, setInboxSyncing] = useState(false);
const [inboxSyncError, setInboxSyncError] = useState<string | null>(null);
const inboxSyncAttemptedRef = useRef(new Set<number>());
const inboxSyncRunningRef = useRef(false);
const queuedCaptures = useMemo(
  () =>
    (state?.pending ?? [])
      .map(queuedCapture)
      .filter((q): q is QueuedCapture => q !== null),
  [state],
);
const openInboxCount = inboxIssues?.filter((i) => i.state === "open").length ?? 0;

const refreshInbox = useCallback(async () => {
  const conn = connectionRef.current;
  if (!conn) return;
  setInboxLoading(true);
  try {
    const issues = await listInboxIssues(conn);
    if (connectionRef.current !== conn) return;
    setInboxIssues(issues);
    setInboxError(null);
  } catch (e) {
    if (connectionRef.current !== conn) return;
    setInboxError(
      e instanceof Error
        ? `Could not load the Inbox from GitHub. ${e.message}`
        : "Could not load the Inbox from GitHub. Try again.",
    );
  } finally {
    setInboxLoading(false);
  }
}, []);

// Load the Inbox as soon as GitHub connects, so duplicate hints and
// the tab badge are ready before the Inbox is opened.
useEffect(() => {
  if (connected) void refreshInbox();
}, [connected, connection, refreshInbox]);

const handleIssueChanged = useCallback((updated: InboxIssue) => {
  setInboxIssues((prev) =>
    prev
      ? sortInboxIssues(prev.map((i) => (i.number === updated.number ? updated : i)))
      : prev,
  );
}, []);

/** Queue a capture in the outbox; it opens as an issue on connect. */
const syncQueuedCaptures = useCallback(
  async (force: boolean) => {
    const conn = connectionRef.current;
    if (!conn || inboxSyncRunningRef.current) return;
    const pending = (state?.pending ?? [])
      .map(queuedCapture)
      .filter((q): q is QueuedCapture => q !== null)
      .filter((q) => force || !inboxSyncAttemptedRef.current.has(q.pendingId));
    if (!pending.length) return;
    inboxSyncRunningRef.current = true;
    setInboxSyncing(true);
    setInboxSyncError(null);
    let synced = 0;
    try {
      for (const item of pending) {
        inboxSyncAttemptedRef.current.add(item.pendingId);
        const issue = await createInboxIssue(conn, item.draft);
        await api.markSynced({ ids: [item.pendingId] });
        synced++;
        setNotice({
          text: "Queued capture synced.",
          url: issue.url,
          urlLabel: `Issue #${issue.number}`,
        });
      }
      if (synced > 1)
        setNotice({ text: `${synced} queued captures synced.` });
    } catch (e) {
      setInboxSyncError(
        e instanceof Error
          ? `Sync stopped: ${e.message} Rest stay queued.`
          : "Sync stopped. Rest stay queued.",
      );
    } finally {
      inboxSyncRunningRef.current = false;
      setInboxSyncing(false);
      await queryClient.invalidateQueries({ queryKey: ["state"] });
      void refreshInbox();
    }
  },
  [state, queryClient, refreshInbox],
);

useEffect(() => {
  if (connected && queuedCaptures.length > 0) void syncQueuedCaptures(false);
}, [connected, queuedCaptures.length, syncQueuedCaptures]);

  const clearInbox = useCallback(() => {
    setInboxIssues(null);
    setInboxError(null);
    setInboxSyncError(null);
    inboxSyncAttemptedRef.current = new Set();
  }, []);
  return { inboxIssues, inboxLoading, inboxError, inboxSyncing, inboxSyncError, queuedCaptures, openInboxCount, refreshInbox, handleIssueChanged, syncQueuedCaptures, clearInbox };
}
