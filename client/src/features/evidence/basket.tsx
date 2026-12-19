/* Moved verbatim from App.tsx (refactor Pass 2): lines 1250-1651. */

import "./evidence.css";
import { cap, copyText, dueLabel } from "../../app/helpers";
import { useBasket } from "./basket-store";
export { BASKET_EVENT, BASKET_KEY, loadBasket, saveBasket, useBasket } from "./basket-store";
export { copyText } from "../../app/helpers";
import { type DisplayNote, type Notice } from "../../app/types";
import { type EvidenceItem, type EvidenceTypeFilter, crossrefCheck, numberedVancouverList, obsidianReference, obsidianReferenceList } from "../../evidence";
import { type GithubConnection, createCitePullRequest } from "../../github";
import { IconExt } from "../../ui/icons";
import { Badge, Button, Chip, Select, Sheet } from "../../ui/primitives";
import { useState } from "react";

export const EVIDENCE_EMAIL_KEY = "clinical-notes.evidence-email";
export const TYPE_FILTERS: { id: EvidenceTypeFilter; label: string }[] = [
  { id: "guideline", label: "Guidelines" },
  { id: "review", label: "Reviews & meta-analyses" },
  { id: "trial", label: "Trials" },
];
export const WINDOWS: { months: number; label: string }[] = [
  { months: 12, label: "1y" },
  { months: 36, label: "3y" },
  { months: 60, label: "5y" },
  { months: 120, label: "10y" },
  { months: 0, label: "All" },
];
export const RECENT_SEARCHES_KEY = "clinical-notes.evidence-recent";


export function evidenceDateLabel(item: EvidenceItem): string {
  if (item.date && /^\d{4}-\d{2}-\d{2}$/.test(item.date)) return dueLabel(item.date);
  return item.year;
}
export function evidenceTypeLabel(item: EvidenceItem): string | null {
  const meaningful = item.types.filter(
    (t) => !/journal article/i.test(t) && !/english abstract/i.test(t),
  );
  const first = meaningful[0];
  return first ? cap(first.toLowerCase()) : null;
}

/**
 * Basket strip (redesign Phase 4): a flat inline row on evidence
 * surfaces — never a floating pill. The count also lives in the
 * status bar / right panel; this opens the basket panel with the
 * cite picker, copy-all and cite-all.
 */
export function BasketBar({
  allNotes,
  fixedNote,
  targetSlug,
  onTargetSlug,
  github,
  onNotice,
  above = "tab",
}: {
  allNotes: DisplayNote[];
  fixedNote: DisplayNote | null;
  targetSlug?: string;
  onTargetSlug?: (slug: string) => void;
  github: GithubConnection | null;
  onNotice: (notice: Notice) => void;
  above?: "tab" | "note";
}) {
  const basket = useBasket();
  const [open, setOpen] = useState(false);
  if (basket.items.length === 0 && !open) return null;
  const count = basket.items.length;
  return (
    <>
      {count > 0 && (
        <button
          type="button"
          className={`basket-strip basket-strip--${above}`}
          aria-label={`Review and cite ${count} picked`}
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <span className="basket-strip-count">{count} picked</span>
          <span className="basket-strip-action">Review &amp; cite →</span>
        </button>
      )}
      {open && (
        <Sheet label="Citation basket" onClose={() => setOpen(false)}>
          <div className="refine-sheet-head">
            <h2 className="refine-sheet-title">Basket ({count})</h2>
            <Button variant="text" type="button" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
          <BasketPanel
            allNotes={allNotes}
            fixedNote={fixedNote}
            targetSlug={targetSlug}
            onTargetSlug={onTargetSlug}
            github={github}
            onNotice={onNotice}
          />
        </Sheet>
      )}
    </>
  );
}

export function BasketPanel({
  allNotes,
  fixedNote,
  targetSlug,
  onTargetSlug,
  github,
  onNotice,
}: {
  allNotes: DisplayNote[];
  /** Per-note view: cite into this note. Null: picker shown. */
  fixedNote: DisplayNote | null;
  targetSlug?: string;
  onTargetSlug?: (slug: string) => void;
  github: GithubConnection | null;
  onNotice: (notice: Notice) => void;
}) {
  const basket = useBasket();
  const [ownSlug, setOwnSlug] = useState("");
  const slug = targetSlug ?? ownSlug;
  const setSlug = onTargetSlug ?? setOwnSlug;
  const [copied, setCopied] = useState<string | null>(null);
  const [citing, setCiting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmFlagged, setConfirmFlagged] = useState<{
    flagged: { item: EvidenceItem; label: string }[];
    clean: EvidenceItem[];
  } | null>(null);

  const copyAll = async (kind: "vancouver" | "obsidian") => {
    const text =
      kind === "vancouver"
        ? numberedVancouverList(basket.items)
        : obsidianReferenceList(basket.items);
    const ok = await copyText(text);
    setCopied(ok ? kind : null);
    if (!ok) setError("Copy failed.");
    window.setTimeout(() => setCopied(null), 2500);
  };

  const citeItems = async (items: EvidenceItem[]) => {
    const target = fixedNote ?? allNotes.find((n) => n.slug === slug) ?? null;
    if (!target) {
      setError("Pick a note to cite into first.");
      return;
    }
    if (!github) {
      setError("Connect GitHub (gear, top right) to cite into a note — or copy the Obsidian references instead.");
      return;
    }
    setCiting(true);
    setError(null);
    setConfirmFlagged(null);
    try {
      const pr = await createCitePullRequest(
        github,
        target,
        items.map((item) => obsidianReference(item)),
        `${items.length} basket reference${items.length === 1 ? "" : "s"}`,
      );
      if (pr.alreadyPresent) {
        onNotice({ text: `All already cited in ${target.title}.` });
      } else {
        onNotice({
          text: `Citation PR opened for ${target.title} (${pr.added ?? items.length} added${pr.skipped ? `, ${pr.skipped} already present` : ""}).`,
          url: pr.url,
          urlLabel: `PR #${pr.number}`,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open citation PR.");
    } finally {
      setCiting(false);
    }
  };

  /** Retraction/correction check per DOI before bulk cite; flagged
   *  items are named and excluded unless explicitly included. */
  const startCiteAll = async () => {
    if (!basket.items.length || citing || checking) return;
    const target = fixedNote ?? allNotes.find((n) => n.slug === slug) ?? null;
    if (!target) {
      setError("Pick a note to cite into first.");
      return;
    }
    if (!github) {
      setError("Connect GitHub (gear, top right) to cite into a note — or copy the Obsidian references instead.");
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const checks = await Promise.all(
        basket.items.map(async (item) => {
          const known = item.retracted ? "Retracted" : item.correctionFlag;
          if (known) return { item, label: known };
          if (!item.doi) return { item, label: null as string | null };
          try {
            const check = await crossrefCheck(item.doi);
            return {
              item,
              label: check.flagged
                ? `Crossref: ${check.detail ?? check.label ?? "updated"}`
                : null,
            };
          } catch {
            return { item, label: "Crossref retraction check could not be completed" };
          }
        }),
      );
      const flagged = checks.filter(
        (c): c is { item: EvidenceItem; label: string } => Boolean(c.label),
      );
      const clean = checks.filter((c) => !c.label).map((c) => c.item);
      if (flagged.length) setConfirmFlagged({ flagged, clean });
      else await citeItems(basket.items);
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="basket" aria-label="Citation basket">
      <div className="basket-head">
        {basket.items.length > 0 && (
          <Button variant="text" quiet type="button" onClick={basket.clear}>
            Clear
          </Button>
        )}
      </div>
      {basket.items.length === 0 ? (
        <p className="evidence-counts">Basket is empty.</p>
      ) : (
        <>
          <div className="ev-list">
            {basket.items.map((item) => (
              <article key={item.key} className="ev-item ev-item-nested">
                <div className="ev-item-main">
                  <a className="ev-title" href={item.url} target="_blank" rel="noopener">
                    {item.title} {IconExt}
                  </a>
                  <p className="ev-meta">
                    {[item.journal, evidenceDateLabel(item), item.authors]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {(item.retracted || item.correctionFlag) && (
                    <p className="ev-badges">
                      <Badge className="ev-badge-retracted">
                        {item.retracted ? "Retracted" : item.correctionFlag}
                      </Badge>
                    </p>
                  )}
                </div>
                <Chip small
                  type="button"
                 
                  aria-label={`Remove from basket: ${item.title}`}
                  onClick={() => basket.remove(item.key)}
                >
                  Remove
                </Chip>
              </article>
            ))}
          </div>
          {!fixedNote && (
            <label className="evidence-cite-picker">
              Cite into
              <Select
                aria-label="Note to cite basket into"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
              >
                <option value="">Pick a vault note…</option>
                {allNotes
                  .slice()
                  .sort((a, b) => a.title.localeCompare(b.title))
                  .map((n) => (
                    <option key={n.slug} value={n.slug}>
                      {n.title}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          <div className="ev-actions">
            <Chip small type="button" onClick={() => void copyAll("vancouver")}>
              {copied === "vancouver" ? "Copied" : "Copy all (Vancouver)"}
            </Chip>
            <Chip small type="button" onClick={() => void copyAll("obsidian")}>
              {copied === "obsidian" ? "Copied" : "Copy all (Obsidian)"}
            </Chip>
            <Chip small
              type="button"
             
              disabled={citing || checking}
              onClick={() => void startCiteAll()}
            >
              {checking
                ? "Checking retractions…"
                : citing
                  ? "Opening PR…"
                  : `Cite all in ${fixedNote ? fixedNote.title : "note"} (${basket.items.length})`}
            </Chip>
          </div>
          {confirmFlagged && (
            <div className="evidence-error ev-confirm" role="alert">
              <span>
                <strong>
                  {confirmFlagged.flagged.length} flagged item
                  {confirmFlagged.flagged.length === 1 ? "" : "s"}:
                </strong>{" "}
                {confirmFlagged.flagged
                  .map((f) => `${f.item.title} (${f.label})`)
                  .join("; ")}
              </span>
              <Chip small
                type="button"
               
                disabled={!confirmFlagged.clean.length || citing}
                onClick={() => void citeItems(confirmFlagged.clean)}
              >
                Cite excluding flagged ({confirmFlagged.clean.length})
              </Chip>
              <Chip small
                type="button"
               
                disabled={citing}
                onClick={() =>
                  void citeItems([
                    ...confirmFlagged.clean,
                    ...confirmFlagged.flagged.map((f) => f.item),
                  ])
                }
              >
                Include flagged &amp; cite all
              </Chip>
              <Chip small
                type="button"
               
                onClick={() => setConfirmFlagged(null)}
              >
                Cancel
              </Chip>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="evidence-error" role="alert">{error}</p>
      )}
    </section>
  );
}
