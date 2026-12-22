/* Whole-change diff review surface (editor Phase 2): summary,
 * frontmatter field-by-field, then the exact diff — unified on
 * phone, side-by-side on desktop (toggle either way). Read-only;
 * the only actions are the whole-change ones the parent renders
 * (back to editing / open PR / discard draft). Unchanged context
 * collapses behind an expandable row. */
import { ShadcnButton } from "../../components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import {
  type DiffModel,
  type DiffRow,
  buildDiffModel,
  diffSummaryText,
} from "./diff-model";
import { useEffect, useMemo, useState } from "react";

function RowText({ row }: { row: DiffRow }) {
  if (!row.segments) return <>{row.text || " "}</>;
  return (
    <>
      {row.segments.map((segment, index) =>
        segment.changed ? (
          <mark key={index} className="diff-word">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
      {row.text === "" ? " " : null}
    </>
  );
}

function UnifiedRow({ row }: { row: DiffRow }) {
  const sign = row.kind === "add" ? "+" : row.kind === "remove" ? "−" : " ";
  return (
    <div className={`diff-row diff-row--${row.kind}`}>
      <span className="diff-gutter" aria-hidden="true">
        <span className="diff-lineno">{row.oldLine ?? ""}</span>
        <span className="diff-lineno">{row.newLine ?? ""}</span>
        <span className="diff-sign">{sign}</span>
      </span>
      <span className="diff-text">
        <span className="diff-sr">
          {row.kind === "add"
            ? "Added: "
            : row.kind === "remove"
              ? "Removed: "
              : ""}
        </span>
        <RowText row={row} />
      </span>
    </div>
  );
}

function SplitCell({ row, side }: { row: DiffRow | null; side: "old" | "new" }) {
  if (!row)
    return <div className="diff-cell diff-cell--blank" aria-hidden="true" />;
  return (
    <div className={`diff-cell diff-row--${row.kind}`}>
      <span className="diff-gutter" aria-hidden="true">
        <span className="diff-lineno">
          {(side === "old" ? row.oldLine : row.newLine) ?? ""}
        </span>
      </span>
      <span className="diff-text">
        <span className="diff-sr">
          {row.kind === "add"
            ? "Added: "
            : row.kind === "remove"
              ? "Removed: "
              : ""}
        </span>
        <RowText row={row} />
      </span>
    </div>
  );
}

function GapRow({
  count,
  expanded,
  onToggle,
}: {
  count: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="diff-gap"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {expanded
        ? "Hide unchanged lines"
        : `Show ${count} unchanged line${count === 1 ? "" : "s"}`}
    </button>
  );
}

export function DiffReview({
  before,
  after,
  ariaLabel = "Changes",
}: {
  before: string;
  after: string;
  ariaLabel?: string;
}) {
  const model: DiffModel = useMemo(
    () => buildDiffModel(before, after),
    [before, after],
  );
  const [wide, setWide] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches,
  );
  const [layoutChoice, setLayoutChoice] = useState<"unified" | "split" | null>(
    null,
  );
  const [expandedGaps, setExpandedGaps] = useState<Set<number>>(new Set());

  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    setExpandedGaps(new Set());
  }, [before, after]);

  const layout = layoutChoice ?? (wide ? "split" : "unified");
  const toggleGap = (index: number) =>
    setExpandedGaps((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div className="diff-review">
      <div className="diff-review-head justify-between">
        <p className="diff-summary" role="status">
          {diffSummaryText(model)}
          {model.sections.length > 0 && (
            <span className="diff-sections">
              {" — "}
              {model.sections.join(", ")}
            </span>
          )}
        </p>
        {model.items.length > 0 && (
          <Tabs
            value={layout}
            onValueChange={(next) =>
              setLayoutChoice(next === "split" ? "split" : "unified")
            }
          >
            <TabsList aria-label="Diff layout" className="h-8">
              <TabsTrigger value="unified" className="px-2.5 py-1 text-xs">
                Unified
              </TabsTrigger>
              <TabsTrigger value="split" className="px-2.5 py-1 text-xs">
                Side by side
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>

      {model.frontmatter.malformed && (
        <div className="diff-fm-warning" role="alert">
          <p>
            {model.frontmatter.malformed} It is shown raw in the diff below —
            check it before submitting.
          </p>
          <details>
            <summary>Raw frontmatter</summary>
            {model.frontmatter.beforeRaw && (
              <>
                <p className="diff-fm-raw-label">Original</p>
                <pre className="diff-fm-raw mono">
                  {model.frontmatter.beforeRaw}
                </pre>
              </>
            )}
            {model.frontmatter.afterRaw &&
              model.frontmatter.afterRaw !== model.frontmatter.beforeRaw && (
                <>
                  <p className="diff-fm-raw-label">New</p>
                  <pre className="diff-fm-raw mono">
                    {model.frontmatter.afterRaw}
                  </pre>
                </>
              )}
          </details>
        </div>
      )}

      {model.frontmatter.changes.length > 0 && (
        <ul className="diff-fm" aria-label="Property changes">
          {model.frontmatter.changes.map((change) => (
            <li key={change.key}>
              <span className="mono">{change.key}</span>:{" "}
              <span className="diff-fm-from">{change.from ?? "(added)"}</span>
              {" → "}
              <span className="diff-fm-to">{change.to ?? "(removed)"}</span>
            </li>
          ))}
        </ul>
      )}

      {!model.changed ? (
        <p className="diff-empty">No changes to review.</p>
      ) : model.items.length === 0 ? (
        <p className="diff-empty">
          Note body unchanged — only the properties above change.
        </p>
      ) : layout === "unified" ? (
        <div className="diff-body" role="region" aria-label={ariaLabel}>
          {model.items.map((item, index) =>
            item.kind === "row" ? (
              <UnifiedRow key={index} row={item.row} />
            ) : (
              <div key={index}>
                <GapRow
                  count={item.rows.length}
                  expanded={expandedGaps.has(index)}
                  onToggle={() => toggleGap(index)}
                />
                {expandedGaps.has(index) &&
                  item.rows.map((row, rowIndex) => (
                    <UnifiedRow key={rowIndex} row={row} />
                  ))}
              </div>
            ),
          )}
        </div>
      ) : (
        <div
          className="diff-body diff-body--split"
          role="region"
          aria-label={ariaLabel}
        >
          <div className="diff-split-head" aria-hidden="true">
            <span>Original</span>
            <span>New</span>
          </div>
          {model.splitItems.map((item, index) =>
            item.gapRows ? (
              <div key={index}>
                <GapRow
                  count={item.gapRows.length}
                  expanded={expandedGaps.has(index)}
                  onToggle={() => toggleGap(index)}
                />
                {expandedGaps.has(index) &&
                  item.gapRows.map((row, rowIndex) => (
                    <div key={rowIndex} className="diff-split-row">
                      <SplitCell row={row} side="old" />
                      <SplitCell row={row} side="new" />
                    </div>
                  ))}
              </div>
            ) : (
              <div key={index} className="diff-split-row">
                <SplitCell row={item.left} side="old" />
                <SplitCell row={item.right} side="new" />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** Whole-change discard with an inline confirm (no dialog). */
export function DiscardDraftButton({
  onDiscard,
  disabled,
}: {
  onDiscard: () => void;
  disabled?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming)
    return (
      <ShadcnButton
        variant="ghost"
        size="sm"
        type="button"
        disabled={disabled}
        onClick={() => setConfirming(true)}
        className="h-9 px-3 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        Discard draft
      </ShadcnButton>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs font-medium text-foreground">
      <span>Discard this draft?</span>
      <ShadcnButton
        variant="destructive"
        size="sm"
        type="button"
        disabled={disabled}
        onClick={() => {
          setConfirming(false);
          onDiscard();
        }}
        className="h-8 px-3 text-xs"
      >
        Discard
      </ShadcnButton>
      <ShadcnButton
        variant="ghost"
        size="sm"
        type="button"
        disabled={disabled}
        onClick={() => setConfirming(false)}
        className="h-8 px-2.5 text-xs"
      >
        Keep editing
      </ShadcnButton>
    </span>
  );
}
