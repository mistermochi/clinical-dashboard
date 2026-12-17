/* Phase 2 ingestion UI: upload / URL intake, document list + sections. */
import { api } from "../../api";
import { Button, TextField } from "../../ui/primitives";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: number; title: string; issuer: string | null; year: number | null;
  pageCount: number; status: string; failure: string | null; sections: number };
type Detail = { id: number; title: string; pageCount: number; status: string;
  sections: { ord: number; heading: string; pageStart: number; pageEnd: number; charCount: number }[] };

export async function ingestFile(file: File, extra: { inboxId?: number; sourceUrl?: string; title?: string } = {}) {
  const { parsePdf } = await import("./pdf-parse");
  const parsed = await parsePdf(file);
  const form = new FormData();
  form.set("pdf", file);
  form.set("meta", JSON.stringify({
    title: extra.title || parsed.title, pageCount: parsed.pageCount,
    inboxId: extra.inboxId, sourceUrl: extra.sourceUrl,
    sections: parsed.sections,
  }));
  const res = await fetch("/api/documents", { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as { result?: { id: number; duplicate: boolean }; error?: string } | null;
  if (!res.ok || body?.error) throw new Error(body?.error ?? `Upload failed (${res.status}).`);
  return body?.result;
}

export function DocumentsPanel() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setDocs((await api.listDocuments({})).documents); } catch { /* pre-migration */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError(null);
    try { await fn(); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Ingestion failed."); }
    finally { setBusy(""); }
  };

  return (
    <section aria-label="Guideline documents">
      <h2>Documents</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button type="button" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          {busy === "upload" ? "Parsing…" : "Upload PDF"}
        </Button>
        <input ref={fileRef} type="file" accept="application/pdf" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void run("upload", async () => { await ingestFile(f); }); e.target.value = ""; }} />
        <TextField value={url} placeholder="PDF URL or DOI" aria-label="PDF URL or DOI"
          onChange={(e) => setUrl(e.target.value)} />
        <Button variant="quiet" type="button" disabled={!!busy || !url.trim()}
          onClick={() => void run("url", async () => {
            const { fetchPdfFromUrl } = await import("./pdf-parse");
            const target = /^10\.\d+\//.test(url.trim()) ? `https://doi.org/${url.trim()}` : url.trim();
            await ingestFile(await fetchPdfFromUrl(target), { sourceUrl: target });
            setUrl("");
          })}>
          {busy === "url" ? "Fetching…" : "Fetch"}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {docs.length === 0 ? <p>No documents ingested yet.</p> : docs.map((d) => (
        <article key={d.id} style={{ padding: "10px 0", borderTop: "1px solid var(--border)" }}>
          <Button variant="quiet" type="button"
            onClick={() => void api.getDocument({ id: d.id }).then(setDetail).catch(() => {})}>
            {d.title}
          </Button>
          <div>{[d.issuer, d.year, `${d.pageCount} pages`, `${d.sections} sections`, d.status, d.failure].filter(Boolean).join(" · ")}</div>
          {detail?.id === d.id && (
            <ol>{detail.sections.map((s) => (
              <li key={s.ord}>{s.heading} — pp. {s.pageStart}–{s.pageEnd}</li>
            ))}</ol>
          )}
        </article>
      ))}
    </section>
  );
}
