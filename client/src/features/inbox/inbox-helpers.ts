import { normText } from "../../app/helpers";
import { ageDays, type DisplayNote } from "../../app/types";
import type { InboxIssue } from "../../github/inbox";

export const STALE_DAYS = 30;
export const WEEK_DAYS = 7;

export interface OpenIssueGroup {
  id: "high" | "stale" | "recent";
  label: string;
  items: InboxIssue[];
  defaultOpen: boolean;
}

export function isStaleIssue(issue: InboxIssue): boolean {
  return issue.state === "open" && ageDays(issue.createdAt) > STALE_DAYS;
}

export function findLinkedNote(
  issue: InboxIssue,
  notes: DisplayNote[],
): DisplayNote | null {
  if (issue.linkedNotePath) {
    const byPath = notes.find(
      (n) => n.repoPath.toLowerCase() === issue.linkedNotePath?.toLowerCase(),
    );
    if (byPath) return byPath;
  }
  if (issue.linkedNoteTitle) {
    const target = normText(issue.linkedNoteTitle);
    return notes.find((n) => normText(n.title) === target) ?? null;
  }
  return null;
}

export function groupOpenIssues(open: InboxIssue[]): OpenIssueGroup[] {
  const high: InboxIssue[] = [];
  const stale: InboxIssue[] = [];
  const recent: InboxIssue[] = [];
  for (const issue of open) {
    if (issue.priorityHigh) high.push(issue);
    else if (isStaleIssue(issue)) stale.push(issue);
    else recent.push(issue);
  }
  const groups: OpenIssueGroup[] = [];
  if (high.length > 0)
    groups.push({ id: "high", label: "High priority", items: high, defaultOpen: true });
  if (stale.length > 0)
    groups.push({
      id: "stale",
      label: `Older than ${STALE_DAYS} days`,
      items: stale,
      defaultOpen: true,
    });
  if (recent.length > 0)
    groups.push({ id: "recent", label: "Recent", items: recent, defaultOpen: true });
  return groups;
}

export function summarizeInbox(issues: InboxIssue[] | null): {
  openCount: number;
  highCount: number;
  staleCount: number;
  resolvedThisWeek: number;
} {
  if (!issues) return { openCount: 0, highCount: 0, staleCount: 0, resolvedThisWeek: 0 };
  let openCount = 0;
  let highCount = 0;
  let staleCount = 0;
  let resolvedThisWeek = 0;
  for (const issue of issues) {
    if (issue.state === "open") {
      openCount++;
      if (issue.priorityHigh) highCount++;
      if (isStaleIssue(issue)) staleCount++;
    } else if (issue.closedAt && ageDays(issue.closedAt) <= WEEK_DAYS) {
      resolvedThisWeek++;
    }
  }
  return { openCount, highCount, staleCount, resolvedThisWeek };
}

export function isResolutionComment(body: string): boolean {
  return /^\s*##\s+Resolution\b/i.test(body);
}

export function nextOpenIssue(
  issues: InboxIssue[] | null,
  currentNumber: number,
): InboxIssue | null {
  if (!issues) return null;
  const open = issues.filter((i) => i.state === "open");
  const idx = open.findIndex((i) => i.number === currentNumber);
  if (open.length <= 1) return null;
  if (idx === -1) return open[0] ?? null;
  return open[(idx + 1) % open.length] ?? null;
}
