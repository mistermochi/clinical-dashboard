import { useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Flag,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { normText } from "../../app/helpers";
import {
  KIND_LABEL_UI,
  ageLabel,
  type CaptureInput,
  type CaptureResult,
  type DisplayNote,
  type Notice,
} from "../../app/types";
import { ShadcnButton } from "../../components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import type { GithubConnection } from "../../github/base";
import {
  INBOX_KINDS,
  similarOpenIssues,
  sortInboxIssues,
  type InboxIssue,
  type InboxKind,
} from "../../github/inbox";
import { cn } from "../../lib/utils";
import { ConfirmButton, Select } from "../../ui/primitives";
import { findLinkedNote, groupOpenIssues, isStaleIssue, summarizeInbox } from "./inbox-helpers";
import { type QueuedCapture } from "./queued";

export { InboxDetailPage } from "./inbox-detail";

const QUICK_KIND_LABEL: Record<InboxKind, string> = {
  uncertainty: "Uncertainty",
  "lookup-later": "Look up",
  "search-miss": "Search miss",
};

export function InboxIssueRow({
  issue,
  notes,
  active = false,
  onIssueSelected,
}: {
  issue: InboxIssue;
  notes: DisplayNote[];
  active?: boolean;
  onIssueSelected: (issue: InboxIssue) => void;
}) {
  const linkedNote = useMemo(() => findLinkedNote(issue, notes), [issue, notes]);
  const stale = isStaleIssue(issue);
  const metaParts: string[] = [KIND_LABEL_UI[issue.kind]];
  if (linkedNote?.title || issue.linkedNoteTitle)
    metaParts.push(linkedNote?.title ?? issue.linkedNoteTitle ?? "");
  else if (issue.specialty)
    metaParts.push(issue.specialty);
  metaParts.push(
    issue.state === "closed" && issue.closedAt
      ? `closed ${ageLabel(issue.closedAt)}`
      : ageLabel(issue.createdAt),
  );
  if (issue.comments > 0)
    metaParts.push(`${issue.comments} ${issue.comments === 1 ? "note" : "notes"}`);

  return (
    <li>
      <button
        type="button"
        data-inbox-row={issue.number}
        aria-current={active ? "page" : undefined}
        onClick={() => onIssueSelected(issue)}
        className={cn(
          "flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2.5 text-left transition-colors outline-none min-h-[44px]",
          "focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? "bg-accent text-foreground"
            : "hover:bg-accent/70 text-foreground",
          issue.state === "closed" && "opacity-75",
        )}
      >
        <span className="line-clamp-2 text-[13.5px] font-medium leading-snug text-foreground">
          {issue.title}
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          {issue.priorityHigh && issue.state === "open" && (
            <>
              <span className="inline-flex items-center gap-0.5 font-medium text-destructive">
                <Flag className="size-3" aria-hidden="true" />
                High
              </span>
              <span aria-hidden="true">·</span>
            </>
          )}
          {stale && (
            <>
              <span className="inline-flex items-center gap-0.5 font-medium text-[var(--flag)]">
                <Clock className="size-3" aria-hidden="true" />
                Stale
              </span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="truncate">{metaParts.join(" · ")}</span>
        </span>
      </button>
    </li>
  );
}

function QuickCaptureBar({
  connected,
  issues,
  inputRef,
  onCapture,
  onIssueSelected,
}: {
  connected: boolean;
  issues: InboxIssue[] | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onIssueSelected: (issue: InboxIssue) => void;
}) {
  const [question, setQuestion] = useState("");
  const [kind, setKind] = useState<InboxKind>("uncertainty");
  const [priorityHigh, setPriorityHigh] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = question.trim();
  const similar = useMemo(
    () =>
      expanded && trimmed.length >= 4 && issues
        ? similarOpenIssues(trimmed, issues, 2)
        : [],
    [expanded, trimmed, issues],
  );

  const submit = async () => {
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onCapture({
        kind,
        question: trimmed,
        context: "",
        priorityHigh,
        note: null,
      });
      setQuestion("");
      setPriorityHigh(false);
      setExpanded(false);
      inputRef.current?.focus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not log that gap.");
    } finally {
      setSaving(false);
    }
  };

  const showControls = expanded || trimmed.length > 0;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onBlur={(e) => {
        if (
          !trimmed &&
          !e.currentTarget.contains(e.relatedTarget as Node | null)
        ) {
          setExpanded(false);
        }
      }}
      className="rounded-lg border border-border bg-card p-2 transition-colors focus-within:border-ring/60"
      aria-label="Quick capture knowledge gap"
    >
      <div className="flex items-center gap-1.5">
        <Plus className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Input
          ref={inputRef}
          value={question}
          maxLength={300}
          placeholder="What's missing or unclear?"
          aria-label="Log a knowledge gap"
          onFocus={() => setExpanded(true)}
          onChange={(e) => {
            setQuestion(e.target.value);
            if (error) setError(null);
          }}
          className="h-8 border-0 bg-transparent px-1 text-[13.5px] shadow-none focus-visible:ring-0"
        />
        {trimmed.length > 0 && (
          <ShadcnButton
            type="submit"
            variant="default"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={saving}
          >
            {saving ? "Saving…" : connected ? "Log" : "Queue"}
          </ShadcnButton>
        )}
      </div>

      {showControls && (
        <div className="mt-2 flex flex-col gap-2 border-t border-border pt-2">
          <div className="flex flex-wrap items-center gap-1">
            {INBOX_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "cursor-pointer whitespace-nowrap rounded-sm px-2 py-1 text-[11.5px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  kind === k
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {QUICK_KIND_LABEL[k]}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={priorityHigh}
              onClick={() => setPriorityHigh((v) => !v)}
              className={cn(
                "ml-auto inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-sm px-2 py-1 text-[11.5px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                priorityHigh
                  ? "bg-destructive/15 text-destructive"
                  : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              <Flag className="size-3" aria-hidden="true" />
              High
            </button>
          </div>
          {!connected && (
            <p className="px-1 text-[11.5px] text-muted-foreground">
              Offline — saves to Queued until GitHub connects.
            </p>
          )}
          {similar.length > 0 && (
            <div className="flex flex-col gap-1 rounded-md bg-muted/60 px-2 py-1.5 text-xs">
              <span className="font-medium text-muted-foreground">Similar open gap</span>
              {similar.map((item) => (
                <button
                  key={item.number}
                  type="button"
                  onClick={() => onIssueSelected(item)}
                  className="cursor-pointer truncate text-left text-foreground underline-offset-2 hover:underline"
                >
                  #{item.number} · {item.title}
                </button>
              ))}
            </div>
          )}
          {error && (
            <p className="px-1 text-xs font-medium text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </form>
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
  activeIssueNumber = null,
  onRefresh,
  onSyncQueued,
  onDiscardQueued,
  onIssueSelected,
  onOpenNote,
  onCapture,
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
  activeIssueNumber?: number | null;
  onRefresh: () => void;
  onSyncQueued: () => void;
  onDiscardQueued?: (pendingId: number) => Promise<void>;
  onIssueSelected: (issue: InboxIssue) => void;
  onOpenNote: (slug: string, heading?: string) => void;
  onCapture?: (input: CaptureInput) => Promise<CaptureResult>;
  onNotice: (notice: Notice) => void;
  goGithub: () => void;
  onOpenPending?: () => void;
}) {
  const [tab, setTab] = useState<"open" | "queued" | "resolved">(
    !github && queued.length > 0 ? "queued" : "open",
  );
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<InboxKind | "all">("all");
  const [highOnly, setHighOnly] = useState(false);
  const [resolvedLimit, setResolvedLimit] = useState(20);
  const [queuedOpen, setQueuedOpen] = useState<number | null>(null);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const quickInputRef = useRef<HTMLInputElement>(null);
  const listRootRef = useRef<HTMLDivElement>(null);

  const open = useMemo(
    () => sortInboxIssues((issues ?? []).filter((i) => i.state === "open")),
    [issues],
  );
  const resolved = useMemo(
    () => sortInboxIssues((issues ?? []).filter((i) => i.state === "closed")),
    [issues],
  );
  const stats = useMemo(() => summarizeInbox(issues), [issues]);

  const needle = search.trim().toLowerCase();
  const visibleOpen = useMemo(
    () =>
      open.filter((issue) => {
        if (kindFilter !== "all" && issue.kind !== kindFilter) return false;
        if (highOnly && !issue.priorityHigh) return false;
        if (!needle) return true;
        return (
          issue.title.toLowerCase().includes(needle) ||
          (issue.linkedNoteTitle ?? "").toLowerCase().includes(needle) ||
          (issue.specialty ?? "").toLowerCase().includes(needle) ||
          `#${issue.number}`.includes(needle)
        );
      }),
    [open, kindFilter, highOnly, needle],
  );

  const groups = useMemo(() => groupOpenIssues(visibleOpen), [visibleOpen]);
  const hasActiveFilter = kindFilter !== "all" || highOnly || needle.length > 0;

  const handleListKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select")) return;
    const rows = Array.from(
      listRootRef.current?.querySelectorAll<HTMLButtonElement>("[data-inbox-row]") ?? [],
    );
    if (rows.length === 0) return;
    const focused = target.closest<HTMLButtonElement>("[data-inbox-row]");
    const currentIdx = focused ? rows.indexOf(focused) : -1;
    const nextIdx =
      e.key === "ArrowDown"
        ? Math.min(rows.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx <= 0 ? 0 : currentIdx - 1);
    const nextRow = rows[nextIdx];
    if (!nextRow) return;
    e.preventDefault();
    nextRow.focus();
    nextRow.scrollIntoView({ block: "nearest" });
  };

  return (
    <section
      ref={listRootRef}
      aria-label="Inbox"
      onKeyDown={handleListKeyDown}
      className="flex flex-col gap-3"
    >
      {onCapture && (
        <QuickCaptureBar
          connected={Boolean(github)}
          issues={issues}
          inputRef={quickInputRef}
          onCapture={onCapture}
          onIssueSelected={onIssueSelected}
        />
      )}

      <div className="flex items-center justify-between gap-2 px-0.5">
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {github
            ? loading && issues === null
              ? "Loading gaps…"
              : [
                  `${stats.openCount} open`,
                  ...(stats.resolvedThisWeek > 0
                    ? [`${stats.resolvedThisWeek} resolved this week`]
                    : []),
                  ...(stats.staleCount > 0 ? [`${stats.staleCount} stale`] : []),
                ].join(" · ")
            : queued.length > 0
              ? `${queued.length} queued offline`
              : "Not connected"}
        </p>
        {github ? (
          <ShadcnButton
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label="Refresh Inbox"
            disabled={loading}
            onClick={onRefresh}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
          </ShadcnButton>
        ) : (
          <ShadcnButton type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={goGithub}>
            Connect GitHub
          </ShadcnButton>
        )}
      </div>

      {error && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <span>{error}</span>
          <ShadcnButton type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive" onClick={onRefresh}>
            Retry
          </ShadcnButton>
        </div>
      )}
      {syncError && (
        <p
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          {syncError}
        </p>
      )}

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as "open" | "queued" | "resolved")}
      >
        <TabsList aria-label="Inbox sections">
          <TabsTrigger value="open" className="tabular-nums">
            {github && issues !== null ? `Open (${open.length})` : "Open"}
          </TabsTrigger>
          <TabsTrigger value="queued" className="tabular-nums">
            {queued.length > 0 ? `Queued (${queued.length})` : "Queued"}
          </TabsTrigger>
          <TabsTrigger value="resolved" className="tabular-nums">
            {github && issues !== null ? `Resolved (${resolved.length})` : "Resolved"}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="open" className="flex flex-col gap-2.5 pt-0.5">
          {github && issues !== null && open.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter gaps…"
                  aria-label="Filter open gaps"
                  className="h-9 pl-8 text-xs"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Select
                  aria-label="Filter by kind"
                  value={kindFilter}
                  onChange={(e) => setKindFilter(e.target.value as InboxKind | "all")}
                  className="flex-1 text-xs"
                >
                  <option value="all">All kinds</option>
                  {INBOX_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL_UI[k]}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  aria-pressed={highOnly}
                  onClick={() => setHighOnly((v) => !v)}
                  className={cn(
                    "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    highOnly
                      ? "border-destructive/40 bg-destructive/10 text-destructive"
                      : "border-input bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Flag className="size-3" aria-hidden="true" />
                  High
                </button>
              </div>
            </div>
          )}

          {!github ? (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-border bg-muted/40 p-4 text-sm">
              <p className="font-medium text-foreground">Connect GitHub to sync your gaps</p>
              <p className="text-xs text-muted-foreground">
                You can still capture questions above — they queue safely here until you connect.
              </p>
              <ShadcnButton type="button" variant="outline" size="sm" onClick={goGithub}>
                Connect GitHub
              </ShadcnButton>
            </div>
          ) : loading && issues === null ? (
            <div className="flex flex-col gap-1.5" role="status" aria-label="Loading open gaps">
              <div className="h-14 animate-pulse rounded-md bg-muted" />
              <div className="h-14 animate-pulse rounded-md bg-muted" />
              <div className="h-14 animate-pulse rounded-md bg-muted" />
            </div>
          ) : visibleOpen.length === 0 ? (
            <div className="flex flex-col items-start gap-2 py-6 px-1 text-sm">
              <p className="font-medium text-foreground">
                {hasActiveFilter ? "No matching gaps." : "All caught up."}
              </p>
              <p className="text-xs text-muted-foreground">
                {hasActiveFilter
                  ? "Try clearing your search or kind filter."
                  : "Record a question above whenever something feels unclear."}
              </p>
              {hasActiveFilter ? (
                <ShadcnButton
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setKindFilter("all");
                    setHighOnly(false);
                  }}
                >
                  Clear filters
                </ShadcnButton>
              ) : onCapture ? (
                <ShadcnButton
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => quickInputRef.current?.focus()}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Log first gap
                </ShadcnButton>
              ) : null}
            </div>
          ) : groups.length === 1 ? (
            <ul className="flex flex-col gap-0.5">
              {groups[0]!.items.map((issue) => (
                <InboxIssueRow
                  key={issue.number}
                  issue={issue}
                  notes={notes}
                  active={activeIssueNumber === issue.number}
                  onIssueSelected={onIssueSelected}
                />
              ))}
            </ul>
          ) : (
            <div className="flex flex-col gap-3">
              {groups.map((group) => {
                const isOpen = !(collapsedGroups[group.id] ?? false);
                return (
                  <Collapsible
                    key={group.id}
                    open={isOpen}
                    onOpenChange={(next) =>
                      setCollapsedGroups((prev) => ({ ...prev, [group.id]: !next }))
                    }
                  >
                    <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="inline-flex items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown className="size-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="size-3.5" aria-hidden="true" />
                        )}
                        {group.label}
                      </span>
                      <span className="tabular-nums">{group.items.length}</span>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="mt-0.5 flex flex-col gap-0.5">
                        {group.items.map((issue) => (
                          <InboxIssueRow
                            key={issue.number}
                            issue={issue}
                            notes={notes}
                            active={activeIssueNumber === issue.number}
                            onIssueSelected={onIssueSelected}
                          />
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="queued" className="flex flex-col gap-2 pt-0.5">
          {queued.length === 0 ? (
            <p className="px-1 py-6 text-xs text-muted-foreground">
              No offline captures waiting to sync.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-xs text-muted-foreground">
                  Waiting to sync to GitHub
                </span>
                <div className="flex items-center gap-1.5">
                  {onOpenPending && (
                    <ShadcnButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={onOpenPending}
                    >
                      All pending
                    </ShadcnButton>
                  )}
                  {github && (
                    <ShadcnButton
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      disabled={syncing}
                      onClick={onSyncQueued}
                    >
                      <RefreshCw
                        className={cn("size-3", syncing && "animate-spin")}
                        aria-hidden="true"
                      />
                      {syncing ? "Syncing…" : "Sync now"}
                    </ShadcnButton>
                  )}
                </div>
              </div>
              <Separator />
              <ul className="flex flex-col gap-1">
                {queued.map((q) => {
                  const expanded = queuedOpen === q.pendingId;
                  const linked = q.draft.notePath
                    ? notes.find(
                        (n) => n.repoPath.toLowerCase() === q.draft.notePath?.toLowerCase(),
                      )
                    : q.draft.noteTitle
                      ? notes.find(
                          (n) => normText(n.title) === normText(q.draft.noteTitle ?? ""),
                        )
                      : undefined;
                  return (
                    <li
                      key={q.pendingId}
                      className="rounded-md border border-border bg-card transition-colors"
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "Hide" : "Show"} queued capture: ${q.draft.question}`}
                        onClick={() => setQueuedOpen(expanded ? null : q.pendingId)}
                        className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-3 py-2.5 text-left outline-none min-h-[44px] focus-visible:ring-2 focus-visible:ring-ring hover:bg-accent/50"
                      >
                        <span className="line-clamp-2 text-[13.5px] font-medium leading-snug text-foreground">
                          {q.draft.question}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums">
                          {q.draft.priorityHigh && (
                            <>
                              <span className="inline-flex items-center gap-0.5 font-medium text-destructive">
                                <Flag className="size-3" aria-hidden="true" />
                                High
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>
                            {KIND_LABEL_UI[q.draft.kind]} · {ageLabel(q.createdAt)}
                            {q.draft.noteTitle ? ` · ${q.draft.noteTitle}` : ""}
                            {" · queued"}
                          </span>
                        </span>
                      </button>
                      {expanded && (
                        <div className="flex flex-col gap-2 border-t border-border px-3 py-2.5 text-xs">
                          {q.draft.context && (
                            <p className="leading-relaxed text-muted-foreground">
                              {q.draft.context}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            {linked && (
                              <ShadcnButton
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => onOpenNote(linked.slug)}
                              >
                                <FileText className="size-3" aria-hidden="true" />
                                {linked.title}
                              </ShadcnButton>
                            )}
                            {onDiscardQueued && (
                              <ConfirmButton
                                variant="text"
                                danger
                                type="button"
                                confirmLabel="Discard? Tap again"
                                onConfirm={() => {
                                  setDiscardError(null);
                                  onDiscardQueued(q.pendingId).catch((e: unknown) =>
                                    setDiscardError(
                                      e instanceof Error
                                        ? e.message
                                        : "Could not discard that capture.",
                                    ),
                                  );
                                }}
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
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
              {discardError && (
                <p className="px-1 text-xs font-medium text-destructive" role="alert">
                  {discardError}
                </p>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="resolved" className="flex flex-col gap-2 pt-0.5">
          {resolved.length === 0 ? (
            <p className="px-1 py-6 text-xs text-muted-foreground">
              Resolved gaps will appear here as a record of what you learned.
            </p>
          ) : (
            <>
              <ul className="flex flex-col gap-0.5">
                {resolved.slice(0, resolvedLimit).map((issue) => (
                  <InboxIssueRow
                    key={issue.number}
                    issue={issue}
                    notes={notes}
                    active={activeIssueNumber === issue.number}
                    onIssueSelected={onIssueSelected}
                  />
                ))}
              </ul>
              {resolved.length > resolvedLimit && (
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  onClick={() => setResolvedLimit((c) => c + 20)}
                >
                  Show more ({resolved.length - resolvedLimit} remaining)
                </ShadcnButton>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
