/* Phase 2 ingestion UI: upload / URL intake, document list + sections. */
import { api } from "../../api";
import { Button, ConfirmButton, TextField } from "../../ui/primitives";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: number; title: string; issuer: string | null; year: number | null;
  pageCount: number; status: string; failure: string | null; sections: number };
type Detail = { id: number; title: string; pageCount: number; status: string;
  sections: { ord: number; heading: string; pageStart: number; pageEnd: number; charCount: number }[] };
type Rec = { id: number; kind: string; label: string; chapter: string | null; statement: string;
  grade: string | null; population: string | null;
  thresholds: { marker: string; op: string; value: number; unit: string; context?: string }[];
  quote: string; page: number; method: string; confidence: string };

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
  let res: Response;
  try { res = await fetch("/api/documents", { method: "POST", body: form }); }
  catch { throw new Error("Upload connection dropped — the document may still have saved. Check the list below; re-uploading the same PDF refreshes it safely."); }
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
  const [recs, setRecs] = useState<Record<number, Rec[]>>({});
  const [extractMsg, setExtractMsg] = useState("");
  const [llmByDoc, setLlmByDoc] = useState<Record<number, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("clinical-notes.llm-by-doc") ?? "{}") as Record<number, boolean>; }
    catch { return {}; }
  });
  const useLlmFor = (docId: number) => llmByDoc[docId] ?? true;
  const setUseLlmFor = (docId: number, v: boolean) => setLlmByDoc((prev) => {
    const next = { ...prev, [docId]: v };
    try { localStorage.setItem("clinical-notes.llm-by-doc", JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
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

  const extract = async (docId: number) => {
    setBusy(`extract-${docId}`); setError(null); setExtractMsg("Loading sections…");
    try {
      const res = await fetch(`/api/documents/${docId}/sections`);
      const body = (await res.json().catch(() => null)) as { result?: { sections: never[] }; error?: string } | null;
      if (!res.ok || !body?.result) throw new Error(body?.error ?? "Could not load document sections.");
      const { extractRecommendations, applyLlmFields, buildLlmPrompt, parseLlmFields,
        buildLlmExtractionPrompt, parseLlmRows, llmRowsToRecommendations } =
        await import("./extraction");
      setExtractMsg("Extracting statements…");
      const result = extractRecommendations(body.result.sections);
      let rows = result.rows;
      let llmNote = "";
      const { loadCopilotSettings, streamChat } = await import("../copilot/openrouter");
      const settings = loadCopilotSettings();
      if (useLlmFor(docId) && settings.apiKey.trim() && rows.length >= 5) {
        setExtractMsg("Structuring with Copilot key…");
        try {
          const batches: typeof rows[] = [];
          for (let i = 0; i < rows.length; i += 20) batches.push(rows.slice(i, i + 20));
          let acc = 0, rej = 0;
          for (const batch of batches) {
            const reply = await streamChat({ settings, messages: [
              { role: "system", content: "Extract structured fields from guideline statements. JSON only. No patient data." },
              { role: "user", content: buildLlmPrompt(batch) },
            ] });
            const merged = applyLlmFields(rows, parseLlmFields(reply.text));
            rows = merged.rows; acc += merged.accepted; rej += merged.rejected;
          }
          llmNote = ` LLM fields accepted ${acc}, quote-gate rejected ${rej}.`;
        } catch (e) {
          llmNote = ` LLM assist skipped (${e instanceof Error ? e.message : "failed"}); deterministic fields kept.`;
        }
      } else if (useLlmFor(docId) && settings.apiKey.trim() && rows.length < 5) {
        // Unstructured guideline: LLM extraction per section chunk,
        // every row verbatim-quote gated against its source section.
        setExtractMsg("Extracting with Copilot key (quote-gated)…");
        try {
          const sections = body.result.sections as unknown as
            { heading: string; pageStart: number; pageEnd: number; text: string }[];
          let rej = 0;
          for (const [ord, sec] of sections.entries()) {
            if (/front matter|table of contents|references|abbreviations/i.test(sec.heading)) continue;
            for (let off = 0; off < sec.text.length; off += 6500) {
              const chunk = sec.text.slice(off, off + 6500);
              if (chunk.trim().length < 400) continue;
              const reply = await streamChat({ settings, messages: [
                { role: "system", content: "Extract guideline recommendations. JSON only. No patient data." },
                { role: "user", content: buildLlmExtractionPrompt(chunk, sec.heading) },
              ] });
              const gated = llmRowsToRecommendations(parseLlmRows(reply.text),
                { ...sec, text: chunk }, ord, rows.length);
              rows = [...rows, ...gated.rows]; rej += gated.rejected;
              setExtractMsg(`Extracting with Copilot key… ${rows.length} rows so far`);
            }
          }
          llmNote = ` LLM extraction quote-gate rejected ${rej}.`;
        } catch (e) {
          llmNote = ` LLM extraction skipped (${e instanceof Error ? e.message : "failed"}).`;
        }
      } else if (useLlmFor(docId) && !settings.apiKey.trim()) {
        llmNote = " No OpenRouter key in Settings — deterministic only.";
      }
      setExtractMsg("Saving…");
      const saved = await api.saveRecommendations({ documentId: docId, rows });
      const listed = await api.listRecommendations({ documentId: docId });
      setRecs((prev) => ({ ...prev, [docId]: listed.recommendations }));
      setExtractMsg(saved.saved === 0
        ? `No recommendations found in this format — recorded as extracted-empty. Try LLM extraction with an OpenRouter key, or check the PDF has selectable text.${llmNote}`
        : `Extracted ${saved.graded} graded + ${saved.practicePoints} practice points; ` +
          `${result.rejected.length} rejected, ${result.duplicatesSkipped} duplicates skipped.${llmNote}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Extraction failed.");
      setExtractMsg("");
    } finally { setBusy(""); }
  };

  const showRecs = async (docId: number) => {
    try { setRecs((prev) => ({ ...prev, [docId]: [] }));
      const r = await api.listRecommendations({ documentId: docId });
      setRecs((prev) => ({ ...prev, [docId]: r.recommendations })); } catch { /* pre-migration */ }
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
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <ConfirmButton variant="quiet" type="button" disabled={!!busy}
              confirmLabel={
                useLlmFor(d.id)
                  ? "Extract — may use Copilot credit? Tap again"
                  : "Extract recommendations? Tap again"
              }
              onConfirm={() => void extract(d.id)}>
              {busy === `extract-${d.id}` ? "Extracting…" : "Extract recommendations"}
            </ConfirmButton>
            <label>
              <input type="checkbox" checked={useLlmFor(d.id)}
                onChange={(e) => setUseLlmFor(d.id, e.target.checked)} /> LLM extraction/structuring
            </label>
            <Button variant="quiet" type="button" onClick={() => void showRecs(d.id)}>
              Show extracted
            </Button>
          </div>
          {busy === `extract-${d.id}` && extractMsg && <p role="status">{extractMsg}</p>}
          {!busy && extractMsg && <p role="status">{extractMsg}</p>}
          {(recs[d.id]?.length ?? 0) > 0 && (
            <div>
              <p>{recs[d.id]?.filter((r) => r.kind === "graded").length} graded ·{" "}
                {recs[d.id]?.filter((r) => r.kind === "practice-point").length} practice points</p>
              {[...new Set(recs[d.id]?.map((r) => r.chapter ?? ""))].map((ch) => (
                <div key={ch}>
                  <h3>Chapter {ch}</h3>
                  {(recs[d.id] ?? []).filter((r) => (r.chapter ?? "") === ch).map((r) => (
                    <article key={r.id} style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}>
                      <div>
                        <strong>{r.kind === "graded" ? "Recommendation" : "Practice Point"} {r.label}</strong>
                        {r.grade ? ` (${r.grade})` : ""} · p. {r.page} · {r.method}
                        {r.confidence === "verify" ? " · verify" : ""}
                      </div>
                      <p>{r.statement}</p>
                      {r.population && <div>Population: {r.population}</div>}
                      {r.thresholds.length > 0 && (
                        <div>{r.thresholds.map((th, i) => (
                          <span key={i}>{th.marker} {th.op} {th.value}{th.unit}
                            {th.context ? ` (${th.context})` : ""}{i < r.thresholds.length - 1 ? " · " : ""}</span>
                        ))}</div>
                      )}
                      <blockquote>{r.quote}</blockquote>
                    </article>
                  ))}
                </div>
              ))}
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
