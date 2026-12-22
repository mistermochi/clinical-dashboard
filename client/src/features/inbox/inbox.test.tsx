import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { DisplayNote } from "../../app/types";
import type { GithubConnection } from "../../github/base";
import type { InboxIssue } from "../../github/inbox";
import { Inbox, InboxDetailPage } from "./inbox";
import {
  groupOpenIssues,
  isResolutionComment,
  nextOpenIssue,
  summarizeInbox,
} from "./inbox-helpers";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

function makeIssue(over: Partial<InboxIssue> = {}): InboxIssue {
  return {
    number: 1,
    title: "Steroid potency around eyelids",
    body: "## Question\n\nWhich potency is safe?",
    state: "open",
    stateReason: null,
    labels: ["uncertainty"],
    kind: "uncertainty",
    priorityHigh: false,
    specialty: "Dermatology",
    comments: 0,
    createdAt: daysAgo(2),
    updatedAt: daysAgo(2),
    closedAt: null,
    url: "https://github.com/example/repo/issues/1",
    linkedNotePath: "clinical/Eczema.md",
    linkedNoteTitle: "Eczema",
    ...over,
  };
}

const sampleNote = {
  id: 0,
  slug: "eczema",
  title: "Eczema",
  repoPath: "clinical/Eczema.md",
  specialty: "Dermatology",
  folderSpecialty: "Dermatology",
  body: "",
  uncertainties: [],
} as unknown as DisplayNote;

const conn = { token: "tok", baseBranch: "main", login: "me" } as GithubConnection;

describe("inbox-helpers", () => {
  test("groupOpenIssues splits high priority, stale, and recent", () => {
    const high = makeIssue({ number: 1, priorityHigh: true, createdAt: daysAgo(40) });
    const stale = makeIssue({ number: 2, createdAt: daysAgo(45) });
    const recent = makeIssue({ number: 3, createdAt: daysAgo(2) });
    const groups = groupOpenIssues([recent, stale, high]);
    expect(groups.map((g) => [g.id, g.items.map((i) => i.number)])).toEqual([
      ["high", [1]],
      ["stale", [2]],
      ["recent", [3]],
    ]);
  });

  test("summarizeInbox counts open, high, stale, and resolved this week", () => {
    const summary = summarizeInbox([
      makeIssue({ number: 1, priorityHigh: true, createdAt: daysAgo(1) }),
      makeIssue({ number: 2, createdAt: daysAgo(40) }),
      makeIssue({ number: 3, state: "closed", closedAt: daysAgo(3) }),
      makeIssue({ number: 4, state: "closed", closedAt: daysAgo(20) }),
    ]);
    expect(summary).toEqual({
      openCount: 2,
      highCount: 1,
      staleCount: 1,
      resolvedThisWeek: 1,
    });
  });

  test("isResolutionComment detects resolution markdown heading", () => {
    expect(isResolutionComment("## Resolution\n\nAnswer here.")).toBe(true);
    expect(isResolutionComment("Found a guideline note.")).toBe(false);
  });

  test("nextOpenIssue advances through open issues and wraps around", () => {
    const issues = [
      makeIssue({ number: 1 }),
      makeIssue({ number: 2, state: "closed" }),
      makeIssue({ number: 3 }),
    ];
    expect(nextOpenIssue(issues, 1)?.number).toBe(3);
    expect(nextOpenIssue(issues, 3)?.number).toBe(1);
    expect(nextOpenIssue([makeIssue({ number: 1 })], 1)).toBeNull();
  });
});

describe("Inbox list", () => {
  test("renders quick capture, shadcn tabs with counts, and active row state", () => {
    const issues = [
      makeIssue({ number: 10, title: "First gap" }),
      makeIssue({ number: 11, title: "Resolved gap", state: "closed", closedAt: daysAgo(1) }),
    ];
    const html = renderToString(
      <Inbox
        notes={[sampleNote]}
        github={conn}
        issues={issues}
        loading={false}
        error={null}
        queued={[]}
        syncing={false}
        syncError={null}
        activeIssueNumber={10}
        onRefresh={() => {}}
        onSyncQueued={() => {}}
        onIssueSelected={() => {}}
        onOpenNote={() => {}}
        onCapture={async () => ({ status: "queued" })}
        onNotice={() => {}}
        goGithub={() => {}}
      />,
    );
    expect(html).toContain("What&#x27;s missing or unclear?");
    expect(html).toContain("Open (1)");
    expect(html).toContain("Resolved (1)");
    expect(html).toContain("1 resolved this week");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("First gap");
  });
});

describe("InboxDetailPage reflection workspace", () => {
  test("renders note edit shortcut and clear composer hierarchy with Resolve & next", () => {
    const current = makeIssue({ number: 10 });
    const next = makeIssue({ number: 12, title: "Next gap" });
    const html = renderToString(
      <InboxDetailPage
        issue={current}
        notes={[sampleNote]}
        github={conn}
        onClose={() => {}}
        onOpenNote={() => {}}
        onEditNote={() => {}}
        onNotice={() => {}}
        onIssueChanged={() => {}}
        nextIssue={next}
        onOpenIssue={() => {}}
      />,
    );
    expect(html).toContain("Edit note");
    expect(html).toContain("What did you find or learn?");
    expect(html).toContain("Resolve &amp; next");
    expect(html).toContain("Note updated");
    expect(html).toContain("Log finding");
    expect(html).toContain("Findings &amp; reflection");
  });
});
