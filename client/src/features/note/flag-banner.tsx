/* Moved verbatim from App.tsx (refactor Pass 2): lines 603-750. */
import { api } from "../../api";
import { dueLabel } from "../../app/helpers";
import { type DisplayNote, type Notice, typeLabel } from "../../app/types";
import type { GithubConnection } from "../../github/base";
import { createIssue, specialtyLabel } from "../../github/inbox";

import { Ic, IconCheck, IconFlag, IconHelp } from "../../ui/icons";
import { Button, ConfirmButton } from "../../ui/primitives";
import { invalidateServerState, useAsyncAction } from "../../app/server-state";
import { type ReactNode, useState } from "react";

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

/* ---------- note pieces ---------- */
export function Meta({ note }: { note: DisplayNote }) {
  const parts: string[] = [
    `${typeLabel(note.noteType)}${note.folderSpecialty ? ` · ${note.folderSpecialty}` : ""}`,
  ];
  if (note.status) parts.push(note.status);
  if (note.reviewDue) parts.push(`Due ${dueLabel(note.reviewDue)}`);
  if (note.evidenceLastChecked)
    parts.push(`Checked ${dueLabel(note.evidenceLastChecked)}`);
  if (note.aliases.length) parts.push(note.aliases.join(", "));
  if (note.outcome) parts.push(note.outcome.replace("_", " "));
  return <p className="note-meta">{parts.join(" · ")}</p>;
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
    <div className="flag" role="note">
      <div className="flag-head">
        {IconFlag}
        <span>Possible update</span>
        <span className="pending">Unverified</span>
      </div>
      <p>{note.flag.reason}</p>
      <p className="flag-src">
        {note.flag.source} · flagged {dueLabel(note.flag.flaggedOn)}
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="flag-actions">
        <ConfirmButton
          variant="text"
          type="button"
          disabled={busy}
          resetKey={flag.id}
          confirmLabel={
            github
              ? "Accept — opens an issue? Tap again"
              : "Accept — queues an issue? Tap again"
          }
          onConfirm={() => void accept()}
        >
          {ghBusy ? "Opening issue…" : "Accept"}
        </ConfirmButton>
        {fallback && (
          <Button variant="text"
            type="button"
           
            disabled={busy}
            onClick={() => decide.mutate({ decision: "accepted", queueOutbox: true })}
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
        >
          Dismiss
        </ConfirmButton>
      </div>
    </div>
  );
}

/* ---------- uncertainty capture ---------- */

/**
 * Duplicate hint: open Inbox issues that look like the same question,
 * each with an append-instead action. Shown only when issues are loaded
 * (GitHub connected); offline captures queue without it.
 */
