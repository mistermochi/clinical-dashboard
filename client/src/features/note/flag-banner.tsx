import { type ReactNode, useState } from "react";
import { Flag } from "lucide-react";
import { api } from "../../api";
import { dueLabel } from "../../app/helpers";
import { invalidateServerState, useAsyncAction } from "../../app/server-state";
import { type DisplayNote, type Notice, typeLabel } from "../../app/types";
import { type GithubConnection, todayLocal } from "../../github/base";
import { createIssue, specialtyLabel } from "../../github/inbox";
import { cn } from "../../lib/utils";
import { Ic, IconCheck, IconFlag, IconHelp } from "../../ui/icons";
import { Button, ConfirmButton } from "../../ui/primitives";

export const OUTCOME_ICON: Record<string, ReactNode> = {
  done: IconCheck,
  uncertain: IconHelp,
  needs_update: IconFlag,
  skipped: (
    <Ic size={15}>
      <path d="M5 12h14" />
    </Ic>
  ),
};
export const OUTCOME_CLASS: Record<string, string> = {
  done: "done-clear",
  uncertain: "done-uncertain",
  needs_update: "done-update",
  skipped: "done-skipped",
};

export function Meta({
  note,
  openGapCount = 0,
}: {
  note: DisplayNote;
  openGapCount?: number;
}) {
  const overdue = Boolean(note.reviewDue && note.reviewDue < todayLocal());
  const parts: string[] = [typeLabel(note.noteType)];
  if (note.folderSpecialty) parts.push(note.folderSpecialty);
  if (note.status) parts.push(note.status);
  if (note.evidenceLastChecked)
    parts.push(`Checked ${dueLabel(note.evidenceLastChecked)}`);

  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
      <span>{parts.join(" · ")}</span>
      {note.reviewDue && (
        <>
          <span aria-hidden="true">·</span>
          <span className={cn(overdue && "font-medium text-[var(--flag)]")}>
            {overdue ? `Overdue ${dueLabel(note.reviewDue)}` : `Due ${dueLabel(note.reviewDue)}`}
          </span>
        </>
      )}
      {openGapCount > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-[var(--flag)]">
            {`${openGapCount} open ${openGapCount === 1 ? "gap" : "gaps"}`}
          </span>
        </>
      )}
      {note.outcome && (
        <>
          <span aria-hidden="true">·</span>
          <span className="capitalize">{note.outcome.replace("_", " ")}</span>
        </>
      )}
    </div>
  );
}

export function FlagBanner({
  note,
  github,
  onNotice,
}: {
  note: DisplayNote;
  github: GithubConnection | null;
  onNotice: (notice: Notice) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [ghBusy, setGhBusy] = useState(false);
  const [fallback, setFallback] = useState(false);
  const decide = useAsyncAction({
    mutationFn: (args: { decision: "accepted" | "dismissed"; queueOutbox: boolean }) =>
      api.decideFlag({
        flagId: note.flag?.id ?? 0,
        decision: args.decision,
        queueOutbox: args.queueOutbox,
      }),
    onSuccess: () => invalidateServerState(),
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save. Try again."),
  });
  if (!note.flag) return null;
  const flag = note.flag;
  const busy = decide.isPending || ghBusy;

  const accept = async () => {
    setError(null);
    setFallback(false);
    if (!github) {
      decide.mutate({ decision: "accepted", queueOutbox: true });
      return;
    }
    setGhBusy(true);
    try {
      const issue = await createIssue(
        github,
        `Evidence flag accepted: ${note.title}`,
        [
          `Possible update flagged for **${note.title}** (\`${note.repoPath}\`).`,
          "",
          flag.reason,
          "",
          `- Source: ${flag.source}`,
          `- Flagged: ${flag.flaggedOn}`,
          "",
          "Accepted in the Clinical Notes panel. Check the source against the note and open a pull request with the correction, or close this issue if the note is already correct.",
        ].join("\n"),
        [
          "evidence-flag",
          ...(specialtyLabel(note.folderSpecialty || note.specialty)
            ? [specialtyLabel(note.folderSpecialty || note.specialty) as string]
            : []),
        ],
      );
      onNotice({
        text: `Evidence issue opened for ${note.title}.`,
        url: issue.url,
        urlLabel: `Issue #${issue.number}`,
      });
      decide.mutate({ decision: "accepted", queueOutbox: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : "GitHub request failed. Try again.");
      setFallback(true);
    } finally {
      setGhBusy(false);
    }
  };

  return (
    <div
      role="note"
      className="mb-5 flex flex-col gap-2 rounded-lg border border-[var(--flag-line)] bg-[var(--flag-bg)] p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--flag)]">
          <Flag className="size-3.5 shrink-0" aria-hidden="true" />
          Possible update
        </span>
        <span aria-hidden="true" className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">Unverified</span>
      </div>
      <p className="leading-relaxed text-foreground">{note.flag.reason}</p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {note.flag.source} · flagged {dueLabel(note.flag.flaggedOn)}
      </p>
      {error && (
        <p className="text-xs font-medium text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <ConfirmButton
          variant="quiet"
          type="button"
          disabled={busy}
          resetKey={flag.id}
          confirmLabel={
            github
              ? "Accept — opens an issue? Tap again"
              : "Accept — queues an issue? Tap again"
          }
          onConfirm={() => void accept()}
          className="h-8 border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-accent"
        >
          {ghBusy ? "Opening issue…" : "Accept"}
        </ConfirmButton>
        {fallback && (
          <Button
            variant="text"
            type="button"
            disabled={busy}
            onClick={() => decide.mutate({ decision: "accepted", queueOutbox: true })}
            className="h-8 px-2.5 text-xs"
          >
            Queue instead
          </Button>
        )}
        <ConfirmButton
          variant="text"
          danger
          type="button"
          disabled={busy}
          resetKey={flag.id}
          confirmLabel="Dismiss flag? Tap again"
          onConfirm={() =>
            decide.mutate({ decision: "dismissed", queueOutbox: !github })
          }
          className="h-8 px-2.5 text-xs"
        >
          Dismiss
        </ConfirmButton>
      </div>
    </div>
  );
}
