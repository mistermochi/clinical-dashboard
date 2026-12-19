/* Guideline surveillance inbox (audit P1-11): new guidelines from
 * the watch sources, Accept → Ingest the PDF into Documents.
 * Styled with the shared guideline-* classes in evidence.css (app
 * tokens, both themes); load/action failures surface inline with a
 * Retry instead of reading as "Nothing new", and every action is
 * busy-guarded so a double-tap cannot double-ingest. */
import "./evidence.css";
import { api } from "../../api";
import { Badge, Button, ConfirmButton, Notice } from "../../ui/primitives";
import { useCallback, useEffect, useRef, useState } from "react";

type Item = { id:number; title:string; url:string; doi:string|null; publishedAt:string|null; status:string; sourceLabel:string|null; tier:string|null };

/** "2026-12-02" / ISO timestamp → "2 Dec 2026"; unparseable as-is. */
export function formatPublishedDate(value: string | null): string | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

export function EvidenceInbox() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [decidingId, setDecidingId] = useState<number | null>(null);
  const [ingestingId, setIngestingId] = useState<number | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<number, string>>({});
  /* Synchronous guard: state alone cannot stop the second tap of a
   * double-tap landing before React re-renders the disabled button. */
  const busyRef = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      setItems((await api.listEvidenceInbox({})).items);
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e, "Could not load new guidelines."));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const guard = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    try { await fn(); } finally { busyRef.current.delete(key); }
  };

  const decide = (id: number, decision: "accepted" | "dismissed") =>
    guard(`decide-${id}`, async () => {
      setDecidingId(id);
      setItemErrors((prev) => ({ ...prev, [id]: "" }));
      try {
        await api.decideEvidenceInbox({ id, decision });
        await load();
      } catch (e) {
        setItemErrors((prev) => ({
          ...prev,
          [id]: errorText(e, decision === "accepted" ? "Accept failed." : "Dismiss failed."),
        }));
      } finally { setDecidingId(null); }
    });

  const ingest = (item: Item) =>
    guard(`ingest-${item.id}`, async () => {
      setIngestingId(item.id);
      setItemErrors((prev) => ({ ...prev, [item.id]: "" }));
      try {
        const { fetchPdfFromUrl } = await import("./pdf-parse");
        const { ingestFile } = await import("./documents-panel");
        await ingestFile(await fetchPdfFromUrl(item.url), {
          inboxId: item.id, sourceUrl: item.url, title: item.title,
        });
        setNotice(`Ingested “${item.title}” — extract it under Documents below.`);
        await load();
      } catch (e) {
        setItemErrors((prev) => ({
          ...prev,
          [item.id]: `${errorText(e, "Ingestion failed.")} You can also upload the PDF under Documents below.`,
        }));
      } finally { setIngestingId(null); }
    });

  const checkNow = () =>
    guard("check", async () => {
      setChecking(true);
      setNotice(null);
      try {
        const result = await api.runSurveillanceNow({});
        await load();
        if (result.errors.length)
          setNotice(`Check finished with errors: ${result.errors.join(" · ")}`);
        else if (result.added === 0)
          setNotice("Checked — nothing new from the watch sources.");
      } catch (e) {
        setNotice(`Check failed: ${errorText(e, "surveillance unavailable.")}`);
      } finally { setChecking(false); }
    });

  const fresh = items.filter((i) => i.status === "new");
  const accepted = items.filter((i) => i.status === "accepted");

  const renderItem = (i: Item) => (
    <article key={i.id} className="guideline-item">
      <a className="guideline-title-link" href={i.url} target="_blank" rel="noopener">
        {i.title}
      </a>
      <p className="guideline-meta">
        {[i.sourceLabel, i.tier, formatPublishedDate(i.publishedAt)]
          .filter(Boolean).join(" · ")}
        {i.status === "accepted" && (
          <> <Badge className="guideline-badge-accepted">Accepted</Badge></>
        )}
      </p>
      {itemErrors[i.id] && (
        <p className="guideline-item-error" role="alert">{itemErrors[i.id]}</p>
      )}
      <div className="guideline-actions">
        {i.status === "accepted" ? (
          <Button
            variant="quiet"
            type="button"
            disabled={ingestingId !== null}
            aria-label={`Ingest ${i.title}`}
            onClick={() => void ingest(i)}
          >
            {ingestingId === i.id ? "Ingesting…" : "Ingest"}
          </Button>
        ) : (
          <>
            <ConfirmButton
              variant="quiet"
              type="button"
              disabled={decidingId !== null}
              confirmLabel="Accept — then Ingest PDF? Tap again"
              confirmAriaLabel={`Confirm accept guideline: ${i.title}`}
              aria-label={`Accept guideline: ${i.title}`}
              onConfirm={() => void decide(i.id, "accepted")}
            >
              {decidingId === i.id ? "Accepting…" : "Accept"}
            </ConfirmButton>
            <ConfirmButton
              variant="quiet"
              danger
              type="button"
              disabled={decidingId !== null}
              confirmLabel="Dismiss guideline? Tap again"
              confirmAriaLabel={`Confirm dismiss guideline: ${i.title}`}
              aria-label={`Dismiss guideline: ${i.title}`}
              onConfirm={() => void decide(i.id, "dismissed")}
            >
              Dismiss
            </ConfirmButton>
          </>
        )}
      </div>
    </article>
  );

  return (
    <section className="guideline-section" aria-label="Evidence inbox">
      <div className="guideline-head">
        <h2 className="guideline-heading">
          New guidelines{fresh.length ? ` (${fresh.length})` : ""}
        </h2>
        <Button variant="text" type="button" disabled={checking}
          onClick={() => void checkNow()}>
          {checking ? "Checking…" : "Check now"}
        </Button>
      </div>
      {loadError ? (
        <Notice tone="error" className="guideline-notice">
          <span role="alert">Couldn’t load new guidelines. {loadError}</span>
          <Button variant="text" type="button" onClick={() => void load()}>
            Retry
          </Button>
        </Notice>
      ) : loading ? (
        <p className="guideline-empty" role="status">Loading new guidelines…</p>
      ) : (
        <>
          {notice && <p className="guideline-notice-text" role="status">{notice}</p>}
          {fresh.length === 0 && accepted.length === 0 ? (
            <p className="guideline-empty">Nothing new.</p>
          ) : (
            <>
              {fresh.length > 0 && (
                <div className="guideline-list">{fresh.map(renderItem)}</div>
              )}
              {accepted.length > 0 && (
                <>
                  <h3 className="guideline-subheading">
                    Accepted — ready to ingest ({accepted.length})
                  </h3>
                  <div className="guideline-list">{accepted.map(renderItem)}</div>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
