/* Phase 2 ingestion UI: upload / URL intake, document list +
 * sections (audit P1-11). Styled with the shared guideline-*
 * classes in evidence.css (app tokens, both themes); load, detail,
 * extracted-list and extract failures surface inline per document
 * with a Retry instead of being swallowed, extract progress/result
 * renders only under its own document, and intake/extract are
 * busy-guarded against double-taps. Extract keeps tranche 4's
 * single two-tap confirm (credit named when LLM is on); an
 * already-extracted document is labelled Re-extract and its
 * confirm names replacing the extracted rows. */
import "./evidence.css";
import { api } from "../../api";
import { Badge, Button, ConfirmButton, Notice, TextField } from "../../ui/primitives";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: number; title: string; issuer: string | null; year: number | null;
  pageCount: number; status: string; failure: string | null; sections: number };
type Detail = { id: number; title: string; pageCount: number; status: string;
  sections: { ord: number; heading: string; pageStart: number; pageEnd: number; charCount: number }[] };
type Rec = { id: number; kind: string; label: string; chapter: string | null; statement: string;
  grade: string | null; population: string | null;
  thresholds: { marker: string; op: string; value: number; unit: string; context?: string }[];
  quote: string; page: number; method: string; confidence: string };

/** Raw worker status → what it means for the next action. */
export function documentStatusLabel(status: string): string {
  switch (status) {
    case "parsed": return "Ready to extract";
    case "extracted": return "Extracted";
    case "extracted-empty": return "Extracted — none found";
    case "failed": return "Failed";
    default: return status.replace(/[-_]+/g, " ");
  }
}

export function isExtracted(status: string): boolean {
  return status === "extracted" || status === "extracted-empty";
}

/** The one Extract confirm (tranche 4); re-extract names the
 *  replacement + credit so a second spend is never a surprise. */
export function extractConfirmLabel(status: string, useLlm: boolean): string {
  if (isExtracted(status))
    return useLlm
      ? "Re-extract — replaces rows, may use Copilot credit? Tap again"
      : "Re-extract — replaces extracted rows? Tap again";
  return useLlm
    ? "Extract — may use Copilot credit? Tap again"
    : "Extract recommendations? Tap again";
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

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
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailBusyId, setDetailBusyId] = useState<number | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recs, setRecs] = useState<Record<number, Rec[]>>({});
  const [recsBusyId, setRecsBusyId] = useState<number | null>(null);
  const [docErrors, setDocErrors] = useState<Record<number, string>>({});
  const [extractMsgs, setExtractMsgs] = useState<Record<number, string>>({});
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
  /* Synchronous guard: a double-tap can land before React
   * re-renders the disabled button. */
  const busyRef = useRef<Set<string>>(new Set());
  const guard = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    try { await fn(); } finally { busyRef.current.delete(key); }
  };

  const load = useCallback(async () => {
    try {
      setDocs((await api.listDocuments({})).documents);
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e, "Could not load documents."));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const setDocError = (docId: number, message: string) =>
    setDocErrors((prev) => ({ ...prev, [docId]: message }));
  const setExtractMsg = (docId: number, message: string) =>
    setExtractMsgs((prev) => ({ ...prev, [docId]: message }));

  const run = (label: string, fn: () => Promise<void>) =>
    guard(label, async () => {
      setBusy(label); setError(null);
      try { await fn(); await load(); }
      catch (e) { setError(errorText(e, "Ingestion failed.")); }
      finally { setBusy(""); }
    });

  const toggleDetail = (docId: number) => {
    if (detail?.id === docId) { setDetail(null); return; }
    void guard(`detail-${docId}`, async () => {
      setDetailBusyId(docId);
      setDocError(docId, "");
      try { setDetail(await api.getDocument({ id: docId })); }
      catch (e) { setDocError(docId, `Couldn’t load sections. ${errorText(e, "")}`.trim()); }
      finally { setDetailBusyId(null); }
    });
  };

  const extract = (docId: number) =>
    guard(`extract-${docId}`, async () => {
    setBusy(`extract-${docId}`); setDocError(docId, ""); setExtractMsg(docId, "Loading sections…");
    try {
      const res = await fetch(`/api/documents/${docId}/sections`);
      const body = (await res.json().catch(() => null)) as { result?: { sections: never[] }; error?: string } | null;
      if (!res.ok || !body?.result) throw new Error(body?.error ?? "Could not load document sections.");
      const { extractRecommendations, applyLlmFields, buildLlmPrompt, parseLlmFields,
        buildLlmExtractionPrompt, parseLlmRows, llmRowsToRecommendations } =
        await import("./extraction");
      setExtractMsg(docId, "Extracting statements…");
      const result = extractRecommendations(body.result.sections);
      let rows = result.rows;
      let llmNote = "";
      const { loadCopilotSettings, streamChat } = await import("../copilot/openrouter");
      const settings = loadCopilotSettings();
      if (useLlmFor(docId) && settings.apiKey.trim() && rows.length >= 5) {
        setExtractMsg(docId, "Structuring with Copilot key…");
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
          llmNote = ` LLM assist skipped (${errorText(e, "failed")}); deterministic fields kept.`;
        }
      } else if (useLlmFor(docId) && settings.apiKey.trim() && rows.length < 5) {
        // Unstructured guideline: LLM extraction per section chunk,
        // every row verbatim-quote gated against its source section.
        setExtractMsg(docId, "Extracting with Copilot key (quote-gated)…");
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
              setExtractMsg(docId, `Extracting with Copilot key… ${rows.length} rows so far`);
            }
          }
          llmNote = ` LLM extraction quote-gate rejected ${rej}.`;
        } catch (e) {
          llmNote = ` LLM extraction skipped (${errorText(e, "failed")}).`;
        }
      } else if (useLlmFor(docId) && !settings.apiKey.trim()) {
        llmNote = " No OpenRouter key in Settings — deterministic only.";
      }
      setExtractMsg(docId, "Saving…");
      const saved = await api.saveRecommendations({ documentId: docId, rows });
      const listed = await api.listRecommendations({ documentId: docId });
      setRecs((prev) => ({ ...prev, [docId]: listed.recommendations }));
      setExtractMsg(docId, saved.saved === 0
        ? `No recommendations found in this format — recorded as extracted-empty. Try LLM extraction with an OpenRouter key, or check the PDF has selectable text.${llmNote}`
        : `Extracted ${saved.graded} graded + ${saved.practicePoints} practice points; ` +
          `${result.rejected.length} rejected, ${result.duplicatesSkipped} duplicates skipped.${llmNote}`);
      await load();
    } catch (e) {
      setDocError(docId, `Extraction failed. ${errorText(e, "")}`.trim());
      setExtractMsg(docId, "");
    } finally { setBusy(""); }
    });

  const toggleRecs = (docId: number) => {
    if (recs[docId]) {
      setRecs((prev) => {
        const next = { ...prev };
        delete next[docId];
        return next;
      });
      return;
    }
    void guard(`recs-${docId}`, async () => {
      setRecsBusyId(docId);
      setDocError(docId, "");
      try {
        const r = await api.listRecommendations({ documentId: docId });
        setRecs((prev) => ({ ...prev, [docId]: r.recommendations }));
      } catch (e) {
        setDocError(docId, `Couldn’t load extracted recommendations. ${errorText(e, "")}`.trim());
      } finally { setRecsBusyId(null); }
    });
  };

  return (
    <section className="guideline-section" aria-label="Guideline documents">
      <div className="guideline-head">
        <h2 className="guideline-heading">Documents</h2>
      </div>
      <div className="documents-intake">
        <Button variant="quiet" type="button" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          {busy === "upload" ? "Parsing…" : "Upload PDF"}
        </Button>
        <input ref={fileRef} type="file" accept="application/pdf" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void run("upload", async () => { await ingestFile(f); }); e.target.value = ""; }} />
        <TextField className="documents-url" value={url} placeholder="PDF URL or DOI" aria-label="PDF URL or DOI"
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
      {error && (
        <Notice tone="error" className="guideline-notice">
          <span role="alert">{error}</span>
        </Notice>
      )}
      {loadError ? (
        <Notice tone="error" className="guideline-notice">
          <span role="alert">Couldn’t load documents. {loadError}</span>
          <Button variant="text" type="button" onClick={() => void load()}>
            Retry
          </Button>
        </Notice>
      ) : loading ? (
        <p className="guideline-empty" role="status">Loading documents…</p>
      ) : docs.length === 0 ? (
        <p className="guideline-empty">No documents ingested yet.</p>
      ) : (
        <div className="guideline-list">
          {docs.map((d) => {
            const extracted = isExtracted(d.status);
            const noSections = d.sections === 0;
            return (
              <article key={d.id} className="guideline-item">
                <Button
                  variant="text"
                  type="button"
                  className="documents-title"
                  aria-expanded={detail?.id === d.id}
                  aria-label={`${detail?.id === d.id ? "Hide" : "Show"} sections: ${d.title}`}
                  onClick={() => toggleDetail(d.id)}
                >
                  {d.title}
                </Button>
                <p className="guideline-meta">
                  {[d.issuer, d.year, `${d.pageCount} pages`, `${d.sections} sections`]
                    .filter(Boolean).join(" · ")}{" "}
                  <Badge className={d.failure || d.status === "failed"
                    ? "guideline-badge-failed" : undefined}>
                    {documentStatusLabel(d.status)}
                  </Badge>
                </p>
                {d.failure && (
                  <p className="guideline-item-error" role="alert">{d.failure}</p>
                )}
                {detailBusyId === d.id && (
                  <p className="guideline-empty" role="status">Loading sections…</p>
                )}
                {detail?.id === d.id && (
                  <ol className="documents-sections">
                    {detail.sections.map((s) => (
                      <li key={s.ord}>{s.heading} — pp. {s.pageStart}–{s.pageEnd}</li>
                    ))}
                  </ol>
                )}
                <div className="guideline-actions">
                  <ConfirmButton
                    variant="quiet"
                    type="button"
                    disabled={!!busy || noSections}
                    confirmLabel={extractConfirmLabel(d.status, useLlmFor(d.id))}
                    confirmAriaLabel={`Confirm ${extracted ? "re-extract" : "extract"} recommendations: ${d.title}`}
                    aria-label={`${extracted ? "Re-extract" : "Extract"} recommendations: ${d.title}`}
                    onConfirm={() => void extract(d.id)}
                  >
                    {busy === `extract-${d.id}`
                      ? "Extracting…"
                      : extracted
                        ? "Re-extract recommendations"
                        : "Extract recommendations"}
                  </ConfirmButton>
                  <label className="documents-llm-toggle">
                    <input
                      type="checkbox"
                      checked={useLlmFor(d.id)}
                      disabled={!!busy}
                      onChange={(e) => setUseLlmFor(d.id, e.target.checked)}
                    />
                    LLM extraction/structuring
                  </label>
                  <Button
                    variant="text"
                    type="button"
                    disabled={recsBusyId === d.id}
                    aria-expanded={!!recs[d.id]}
                    onClick={() => toggleRecs(d.id)}
                  >
                    {recsBusyId === d.id
                      ? "Loading…"
                      : recs[d.id]
                        ? "Hide extracted"
                        : "Show extracted"}
                  </Button>
                </div>
                {noSections && (
                  <p className="guideline-meta">
                    No sections parsed — re-upload a PDF with selectable text to extract.
                  </p>
                )}
                {docErrors[d.id] && (
                  <p className="guideline-item-error" role="alert">
                    {docErrors[d.id]}{" "}
                    <Button variant="text" type="button" onClick={() => void load()}>
                      Reload list
                    </Button>
                  </p>
                )}
                {extractMsgs[d.id] && (
                  <p className="guideline-extract-msg" role="status">
                    {extractMsgs[d.id]}
                  </p>
                )}
                {recs[d.id] && recs[d.id]!.length === 0 && (
                  <p className="guideline-empty">No extracted recommendations yet.</p>
                )}
                {(recs[d.id]?.length ?? 0) > 0 && (
                  <div className="documents-recs">
                    <p className="guideline-meta">
                      {recs[d.id]?.filter((r) => r.kind === "graded").length} graded ·{" "}
                      {recs[d.id]?.filter((r) => r.kind === "practice-point").length} practice points
                    </p>
                    {[...new Set(recs[d.id]?.map((r) => r.chapter ?? ""))].map((ch) => (
                      <div key={ch}>
                        <h3 className="guideline-subheading">Chapter {ch}</h3>
                        {(recs[d.id] ?? []).filter((r) => (r.chapter ?? "") === ch).map((r) => (
                          <article key={r.id} className="documents-rec">
                            <p className="documents-rec-head">
                              <strong>
                                {r.kind === "graded" ? "Recommendation" : "Practice Point"} {r.label}
                              </strong>
                              {r.grade ? ` (${r.grade})` : ""} · p. {r.page} · {r.method}
                              {r.confidence === "verify" ? " · verify" : ""}
                            </p>
                            <p className="documents-rec-statement">{r.statement}</p>
                            {r.population && (
                              <p className="guideline-meta">Population: {r.population}</p>
                            )}
                            {r.thresholds.length > 0 && (
                              <p className="guideline-meta">
                                {r.thresholds.map((th, i) => (
                                  <span key={i}>
                                    {th.marker} {th.op} {th.value}{th.unit}
                                    {th.context ? ` (${th.context})` : ""}
                                    {i < r.thresholds.length - 1 ? " · " : ""}
                                  </span>
                                ))}
                              </p>
                            )}
                            <blockquote className="documents-rec-quote">{r.quote}</blockquote>
                          </article>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
