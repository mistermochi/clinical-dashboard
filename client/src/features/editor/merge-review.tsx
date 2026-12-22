/* Merge review surface (editor Phase 4): when the note changed on
 * GitHub since editing began, combine versions here before anything
 * is saved. A clean merge shows the combined result as a diff against
 * the newer version; conflicts are calm cards — context, each side,
 * Mine / Theirs / Keep both (frontmatter fields: Mine / Theirs).
 * Nothing is committed from here: Continue hands the resolved text
 * back for the normal diff review + atomic commit, and Abandon
 * returns to the draft untouched. */
import { ShadcnButton } from "../../components/ui/button";
import { DiffReview } from "./diff-review";
import {
  type MergeChoice,
  type MergeConflict,
  type MergeContext,
  mergeStages,
  planThreeWayMerge,
  resolveMerge,
} from "./merge";
import { useEffect, useMemo, useState } from "react";

function Lines({ lines, emptyLabel }: { lines: string[]; emptyLabel: string }) {
  if (!lines.length)
    return <p className="merge-lines merge-lines--empty">{emptyLabel}</p>;
  return (
    <pre className="merge-lines" aria-label={undefined}>
      {lines.join("\n")}
    </pre>
  );
}

function ConflictCard({
  conflict,
  mineLabel,
  theirsLabel,
  choice,
  onChoice,
}: {
  conflict: MergeConflict;
  mineLabel: string;
  theirsLabel: string;
  choice: MergeChoice | undefined;
  onChoice: (choice: MergeChoice) => void;
}) {
  const mineButton = mineLabel === "Your version" ? "Mine" : mineLabel;
  const theirsButton =
    theirsLabel === "Newer version" ? "Theirs" : theirsLabel;
  const options: { id: MergeChoice; label: string }[] = [
    { id: "mine", label: mineButton },
    { id: "theirs", label: theirsButton },
    ...(conflict.allowBoth
      ? [{ id: "both" as MergeChoice, label: "Keep both" }]
      : []),
  ];
  return (
    <section
      className="merge-card"
      aria-label={
        conflict.kind === "frontmatter"
          ? `Property conflict: ${conflict.field}`
          : "Conflicting change"
      }
    >
      {conflict.kind === "frontmatter" ? (
        <>
          <h4 className="merge-card-title">
            Property <span className="mono">{conflict.field}</span>
          </h4>
          <p className="merge-card-context">
            Before: {conflict.baseDisplay}
          </p>
          <div className="merge-sides">
            <div className="merge-side merge-side--mine">
              <p className="merge-side-label">{mineLabel}</p>
              <p className="merge-side-value">{conflict.mineDisplay}</p>
            </div>
            <div className="merge-side merge-side--theirs">
              <p className="merge-side-label">{theirsLabel}</p>
              <p className="merge-side-value">{conflict.theirsDisplay}</p>
            </div>
          </div>
        </>
      ) : (
        <>
          {conflict.contextBefore.length > 0 && (
            <pre className="merge-context" aria-hidden="true">
              {conflict.contextBefore.join("\n")}
            </pre>
          )}
          <div className="merge-sides">
            <div className="merge-side merge-side--mine">
              <p className="merge-side-label">{mineLabel}</p>
              <Lines lines={conflict.mine} emptyLabel="(deleted)" />
            </div>
            <div className="merge-side merge-side--theirs">
              <p className="merge-side-label">{theirsLabel}</p>
              <Lines lines={conflict.theirs} emptyLabel="(deleted)" />
            </div>
          </div>
          {conflict.contextAfter.length > 0 && (
            <pre className="merge-context" aria-hidden="true">
              {conflict.contextAfter.join("\n")}
            </pre>
          )}
        </>
      )}
      <div
        className="merge-choices"
        role="group"
        aria-label={
          conflict.kind === "frontmatter"
            ? `Choose ${conflict.field}`
            : "Choose what to keep"
        }
      >
        {options.map((option) => (
          <ShadcnButton
            key={option.id}
            variant={choice === option.id ? "default" : "outline"}
            size="sm"
            type="button"
            aria-pressed={choice === option.id}
            onClick={() => onChoice(option.id)}
            className="h-9 flex-1 text-xs"
          >
            {option.label}
          </ShadcnButton>
        ))}
      </div>
    </section>
  );
}

export function MergeReview({
  context,
  noteTitle,
  onUse,
  onAbandon,
  onDirtyChange,
  useLabel = "Continue to review",
}: {
  context: MergeContext;
  noteTitle: string;
  /** Resolved text + the newer version it was diffed against. */
  onUse: (resolved: string, diffAgainst: string) => void | Promise<void>;
  onAbandon: () => void;
  /** Lets a hosting Sheet guard backdrop/Escape against losing choices. */
  onDirtyChange?: (dirty: boolean) => void;
  useLabel?: string;
}) {
  const [combinedNewer, setCombinedNewer] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, MergeChoice>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stages = useMemo(
    () => mergeStages(context, combinedNewer),
    [context, combinedNewer],
  );
  const stage = stages[stages.length - 1] as (typeof stages)[number];
  const plan = useMemo(() => planThreeWayMerge(stage), [stage]);
  const resolved = useMemo(
    () => (plan.clean ? plan.mergedText : resolveMerge(plan, choices)),
    [plan, choices],
  );
  const chosenCount = plan.conflicts.filter((c) => choices[c.id]).length;
  const dirty = chosenCount > 0 || combinedNewer !== null;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const allChosen = chosenCount === plan.conflicts.length;
  const isFirstOfTwo =
    stage.id === "newer" && context.branchRaw !== null;

  const continueMerge = async () => {
    if (resolved === null) return;
    if (isFirstOfTwo) {
      setCombinedNewer(resolved);
      setChoices({});
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onUse(resolved, stage.diffAgainst);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="merge-review">
      <h3>Combine versions — {noteTitle}</h3>
      <p className="merge-intro" role="status">
        {stage.intro} Nothing is saved until you review the result.
      </p>

      {plan.clean ? (
        <>
          <p className="merge-clean-notice" role="status">
            Combined with newer version — review before saving
          </p>
          {resolved !== null && (
            <DiffReview
              before={stage.diffAgainst}
              after={resolved}
              ariaLabel={`Combined changes to ${noteTitle}`}
            />
          )}
        </>
      ) : (
        <>
          <p className="merge-progress" role="status">
            {plan.conflicts.length === 1
              ? "One part needs your choice."
              : `${chosenCount} of ${plan.conflicts.length} parts chosen.`}
          </p>
          {plan.conflicts.map((conflict) => (
            <ConflictCard
              key={conflict.id}
              conflict={conflict}
              mineLabel={stage.mineLabel}
              theirsLabel={stage.theirsLabel}
              choice={choices[conflict.id]}
              onChoice={(choice) =>
                setChoices((prev) => ({ ...prev, [conflict.id]: choice }))
              }
            />
          ))}
          {allChosen && resolved !== null && (
            <>
              <p className="merge-clean-notice" role="status">
                Combined with newer version — review before saving
              </p>
              <DiffReview
                before={stage.diffAgainst}
                after={resolved}
                ariaLabel={`Combined changes to ${noteTitle}`}
              />
            </>
          )}
        </>
      )}

      {error && (
        <p className="evidence-error" role="alert">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4 pb-safe">
        <ShadcnButton
          variant="default"
          size="sm"
          type="button"
          disabled={busy || resolved === null || !allChosen}
          onClick={() => void continueMerge()}
          className="h-9 px-4 text-xs"
        >
          {busy
            ? "Working…"
            : isFirstOfTwo
              ? "Continue"
              : useLabel}
        </ShadcnButton>
        <ShadcnButton
          variant="outline"
          size="sm"
          type="button"
          disabled={busy}
          onClick={onAbandon}
          className="h-9 px-3 text-xs"
        >
          Abandon merge
        </ShadcnButton>
      </div>
      <p className="merge-draft-note">
        Your draft is kept as it is until you save the combined version.
      </p>
    </div>
  );
}
