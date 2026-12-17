/* Moved verbatim from App.tsx (refactor Pass 2): lines 1085-1249. */
import { api } from "../../api";
import { dueLabel } from "../../app/helpers";
import { type DisplayNote } from "../../app/types";
import { Ic, IconArrow, IconBack, IconCheck, IconChev, IconFlag } from "../../ui/icons";
import { Button, IconButton, ListRow, ProgressBar } from "../../ui/primitives";
import { OUTCOME_CLASS, OUTCOME_ICON } from "../note/flag-banner";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

export interface StudyBatch {
  due: string;
  items: DisplayNote[];
}

export function studyBatches(notes: DisplayNote[]): StudyBatch[] {
  const map = new Map<string, DisplayNote[]>();
  // Study queue: saved pilot notes only.
  for (const n of notes.filter((x) => x.id > 0)) {
    const list = map.get(n.batchDue) ?? [];
    list.push(n);
    map.set(n.batchDue, list);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([due, items]) => ({ due, items }));
}

export function Study({
  batches,
  batchIdx,
  onBatchIdx,
  onOpenNote,
  goNotes,
}: {
  batches: StudyBatch[];
  batchIdx: number;
  onBatchIdx: (idx: number) => void;
  onOpenNote: (slug: string) => void;
  goNotes: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const redo = useMutation({
    mutationFn: (batchDue: string) => api.clearBatchOutcomes({ batchDue }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
    onError: (e) =>
      setError(e instanceof Error ? e.message : "Could not reset. Try again."),
  });
  const batch = batches[Math.min(batchIdx, Math.max(batches.length - 1, 0))];
  if (!batch) return <p className="state-msg">No notes yet.</p>;
  const doneCount = batch.items.filter((n) => n.outcome).length;
  const complete = doneCount === batch.items.length;
  const next = batch.items.find((n) => !n.outcome);
  return (
    <section aria-label="Study">
      <div className="batch-head">
        <IconButton
          type="button"
         
          aria-label="Previous batch"
          disabled={batchIdx === 0}
          onClick={() => onBatchIdx(batchIdx - 1)}
        >
          {IconBack}
        </IconButton>
        <div className="batch-head-main">
          <span className="batch-title">
            {batchIdx === 0 ? "Next batch" : `Batch ${batchIdx + 1} of ${batches.length}`}
          </span>
          <span className="batch-sub">
            Due {dueLabel(batch.due)} · {doneCount}/{batch.items.length}
          </span>
        </div>
        <IconButton
          type="button"
          className="batch-next-btn"
          aria-label="Next batch"
          disabled={batchIdx >= batches.length - 1}
          onClick={() => onBatchIdx(batchIdx + 1)}
        >
          {IconBack}
        </IconButton>
      </div>
      <ProgressBar
        className="batch-progress"
        label="Batch progress"
        value={doneCount}
        max={batch.items.length}
      />
      {error && <p className="form-error">{error}</p>}
      <ul className="notes-list">
        {batch.items.map((n) => (
          <li className="note-row" key={n.slug}>
            <ListRow
              type="button"
              className={n.outcome ? OUTCOME_CLASS[n.outcome] : undefined}
              onClick={() => onOpenNote(n.slug)}
              aria-label={`Open ${n.title}${n.outcome ? `, ${n.outcome.replace("_", " ")}` : ""}`}
            >
              <span className={`row-state${n.outcome ? ` ${OUTCOME_CLASS[n.outcome] ?? ""}` : ""}`} aria-hidden="true">
                {n.outcome ? (
                  OUTCOME_ICON[n.outcome]
                ) : n.slug === next?.slug ? (
                  IconArrow
                ) : (
                  <Ic size={15}>
                    <circle cx="12" cy="12" r="4" />
                  </Ic>
                )}
              </span>
              <span className="row-main">
                <span className="row-title">{n.title}</span>
                <span className="row-meta">
                  {n.folderSpecialty || n.specialty}
                  {n.flag ? " · possible update" : ""}
                  {n.outcome ? ` · ${n.outcome.replace("_", " ")}` : ""}
                </span>
              </span>
              {n.flag && (
                <span className="row-flag" aria-hidden="true">
                  {IconFlag}
                </span>
              )}
              <span className="row-chev row-chev-right" aria-hidden="true">
                {IconChev}
              </span>
            </ListRow>
          </li>
        ))}
      </ul>
      {complete ? (
        <div className="batch-done">
          <p className="batch-done-title">{IconCheck} Batch complete</p>
          <div className="session-actions">
            {batchIdx < batches.length - 1 ? (
              <Button variant="primary"
                type="button"
               
                onClick={() => onBatchIdx(batchIdx + 1)}
              >
                Next batch {IconArrow}
              </Button>
            ) : (
              <Button variant="primary" type="button" onClick={goNotes}>
                Notes {IconArrow}
              </Button>
            )}
            <Button variant="quiet"
              type="button"
             
              disabled={redo.isPending}
              onClick={() => redo.mutate(batch.due)}
            >
              Redo
            </Button>
          </div>
        </div>
      ) : (
        next && (
          <Button variant="primary"
            type="button"
            className="continue-btn"
            onClick={() => onOpenNote(next.slug)}
          >
            {doneCount === 0 ? "Start" : "Continue"} — {next.title} {IconArrow}
          </Button>
        )
      )}
    </section>
  );
}

/* ---------- evidence (PubMed + Europe PMC, client-side) ---------- */
