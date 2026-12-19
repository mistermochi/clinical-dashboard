import { api } from "../../api";
import { Button, ConfirmButton } from "../../ui/primitives";
import { useCallback, useEffect, useState } from "react";

type Item = { id:number; title:string; url:string; doi:string|null; publishedAt:string|null; status:string; sourceLabel:string|null; tier:string|null };

export function EvidenceInbox() {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setItems((await api.listEvidenceInbox({})).items); } catch { /* inbox unavailable pre-migration */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const decide = async (id:number, decision:"accepted"|"dismissed") => {
    await api.decideEvidenceInbox({ id, decision }); void load();
  };
  const checkNow = async () => { setBusy(true); try { await api.runSurveillanceNow({}); await load(); } finally { setBusy(false); } };
  return (
    <section aria-label="Evidence inbox">
      <div style={{display:"flex",alignItems:"center",gap:8}}>
        <h2 style={{flex:1}}>New guidelines{items.some(i=>i.status==="new") ? ` (${items.filter(i=>i.status==="new").length})` : ""}</h2>
        <Button variant="quiet" type="button" disabled={busy} onClick={() => void checkNow()}>{busy ? "Checking…" : "Check now"}</Button>
      </div>
      {items.length === 0 ? <p>Nothing new.</p> : items.map((i) => (
        <article key={i.id} style={{padding:"10px 0",borderTop:"1px solid var(--border)"}}>
          <a href={i.url} target="_blank" rel="noopener">{i.title}</a>
          <div>{[i.sourceLabel, i.tier, i.publishedAt, i.status === "accepted" ? "accepted" : null].filter(Boolean).join(" · ")}</div>
          {i.status === "accepted" && (
            <div style={{display:"flex",gap:8,marginTop:6}}>
              <Button type="button" onClick={() => void (async () => {
                try {
                  const { fetchPdfFromUrl } = await import("./pdf-parse");
                  const { ingestFile } = await import("./documents-panel");
                  await ingestFile(await fetchPdfFromUrl(i.url), { inboxId: i.id, sourceUrl: i.url, title: i.title });
                  void load();
                } catch (e) { alert(e instanceof Error ? e.message : "Ingestion failed — upload the PDF under Documents."); }
              })()}>Ingest</Button>
            </div>
          )}
          {i.status === "new" && (
            <div style={{display:"flex",gap:8,marginTop:6}}>
              <ConfirmButton type="button" confirmLabel="Accept guideline? Tap again" onConfirm={() => void decide(i.id,"accepted")}>Accept</ConfirmButton>
              <ConfirmButton variant="quiet" danger type="button" confirmLabel="Dismiss guideline? Tap again" onConfirm={() => void decide(i.id,"dismissed")}>Dismiss</ConfirmButton>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
