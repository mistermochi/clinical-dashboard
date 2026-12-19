/**
 * Clinical Dashboard Worker.
 *
 * - `/api/actions/<name>` (POST) — the panel's server actions on D1,
 *   same contract the Muse space exposed (see shared/actions.ts).
 * - `/api/health` (GET) — liveness + whether the Access gate is on.
 * - Everything else — static assets (the built panel) via the ASSETS
 *   binding, with SPA fallback configured in wrangler.toml.
 *
 * GitHub / Evidence / Copilot calls are NOT proxied: the browser talks
 * to api.github.com, PubMed, OpenRouter etc. directly, exactly as on
 * the phone today. The GitHub PAT never reaches this Worker.
 */
import { isActionName, runAction } from "./actions";
import { accessAllowed, type AccessEnv } from "./access";
import { runSurveillance } from "./surveillance";

export interface Env extends AccessEnv {
  DB: D1Database;
  DOCS?: R2Bucket;
  ASSETS: Fetcher;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

const MAX_PDF_BYTES = 50 * 1024 * 1024;

async function ingestDocument(request: Request, env: Env): Promise<Response> {
  if (!env.DOCS) return json({ error: "R2 document store is not bound yet." }, 503);
  const form = await request.formData().catch(() => null);
  const pdf = form?.get("pdf") as File | string | null | undefined;
  const metaRaw = form?.get("meta");
  if (!pdf || typeof pdf === "string" || typeof metaRaw !== "string")
    return json({ error: "Expected multipart pdf + meta." }, 400);
  if (pdf.size > MAX_PDF_BYTES) return json({ error: "PDF over 50MB limit." }, 413);
  if (pdf.type && !pdf.type.includes("pdf"))
    return json({ error: "File is not a PDF." }, 415);
  let meta: { title?: string; issuer?: string; year?: number; doi?: string;
    sourceUrl?: string; inboxId?: number; pageCount?: number;
    sections?: { heading: string; pageStart: number; pageEnd: number; text: string }[] };
  try { meta = JSON.parse(metaRaw); } catch { return json({ error: "meta must be JSON." }, 400); }
  const sections = (meta.sections ?? []).slice(0, 500);
  if (!meta.title || !sections.length)
    return json({ error: "Parsed sections are required — parse in the browser first." }, 400);
  const bytes = await pdf.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const existing = await env.DB.prepare("SELECT id FROM documents WHERE sha256=?").bind(sha256).first<{ id: number }>();
  if (existing) {
    // Re-upload refreshes parsed sections (e.g. page markers added).
    await env.DB.prepare("DELETE FROM doc_sections WHERE document_id=?").bind(existing.id).run();
    await storeSections(env, existing.id, sections);
    // Already-ingested duplicate still completes the inbox item, so
    // it does not sit in Accepted inviting another Ingest tap.
    if (meta.inboxId)
      await env.DB.prepare("UPDATE evidence_inbox SET status='ingested' WHERE id=?").bind(meta.inboxId).run();
    return json({ result: { id: existing.id, duplicate: true, sections: sections.length } });
  }
  const r2Key = `pdf/${sha256}.pdf`;
  await env.DOCS.put(r2Key, bytes, { httpMetadata: { contentType: "application/pdf" } });
  const ins = await env.DB.prepare(
    `INSERT INTO documents(inbox_id,title,issuer,year,doi,source_url,r2_key,sha256,page_count,status,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,'parsed',?)`,
  ).bind(meta.inboxId ?? null, meta.title.slice(0, 500), meta.issuer ?? null,
    meta.year ?? null, meta.doi ?? null, meta.sourceUrl ?? null, r2Key, sha256,
    meta.pageCount ?? 0, Date.now()).run();
  const docId = Number(ins.meta.last_row_id);
  await storeSections(env, docId, sections);
  if (meta.inboxId)
    await env.DB.prepare("UPDATE evidence_inbox SET status='ingested' WHERE id=?").bind(meta.inboxId).run();
  await env.DB.prepare("INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)")
    .bind(Date.now(), "kwan", "document.ingested", String(docId),
      JSON.stringify({ pages: meta.pageCount ?? 0, sections: sections.length })).run();
  return json({ result: { id: docId, duplicate: false, sections: sections.length } });
}


/** Store all section texts as one R2 object + one D1 batch.
 *  Per-section sequential R2+D1 ops exceeded the Worker subrequest
 *  limit on large guidelines (46 sections -> partial ingest +
 *  "Failed to fetch" despite the document row persisting). */
async function storeSections(env: Env, docId: number,
  sections: { heading: string; pageStart: number; pageEnd: number; text: string }[]) {
  const key = `sections/${docId}/all.json`;
  await env.DOCS!.put(key, JSON.stringify(sections.map((s) => s.text)),
    { httpMetadata: { contentType: "application/json" } });
  await env.DB.batch(sections.map((s, i) => env.DB.prepare(
    `INSERT INTO doc_sections(document_id,ord,heading,page_start,page_end,text_r2_key,char_count)
     VALUES(?,?,?,?,?,?,?)`,
  ).bind(docId, i, s.heading.slice(0, 300), s.pageStart, s.pageEnd, key, s.text.length)));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({
        ok: true,
        service: "clinical-dashboard",
        accessGate: Boolean(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD),
      });
    }

    if (url.pathname.startsWith("/api/")) {
      if (!(await accessAllowed(request, env))) {
        return json(
          { error: "Not authorised. Sign in through Cloudflare Access." },
          401,
        );
      }
      if (url.pathname === "/api/documents" && request.method === "POST") {
        try { return await ingestDocument(request, env); }
        catch (err) { return json({ error: `Ingest failed on server: ${err instanceof Error ? err.message : "unknown"}. If the document appears in the list, re-uploading the same PDF refreshes it.` }, 500); }
      }
      const secMatch = url.pathname.match(/^\/api\/documents\/(\d+)\/sections$/);
      if (secMatch && request.method === "GET") {
        if (!env.DOCS) return json({ error: "R2 document store is not bound yet." }, 503);
        const { results } = await env.DB.prepare(
          "SELECT * FROM doc_sections WHERE document_id=? ORDER BY ord",
        ).bind(Number(secMatch[1])).all<Record<string, unknown>>();
        const combinedKey = results[0]?.text_r2_key ? String(results[0].text_r2_key) : "";
        let combined: string[] | null = null;
        if (combinedKey.endsWith("/all.json")) {
          const obj = await env.DOCS.get(combinedKey);
          if (obj) { try { combined = JSON.parse(await obj.text()) as string[]; } catch { combined = null; } }
        }
        const sections = [];
        for (const r of results) {
          let text = combined?.[Number(r.ord)] ?? "";
          if (!combined && r.text_r2_key) {
            const obj = await env.DOCS.get(String(r.text_r2_key));
            text = obj ? await obj.text() : "";
          }
          sections.push({ ord: Number(r.ord), heading: String(r.heading),
            pageStart: Number(r.page_start), pageEnd: Number(r.page_end), text });
        }
        return json({ result: { sections } });
      }
      const match = url.pathname.match(/^\/api\/actions\/([A-Za-z]+)$/);
      if (!match || request.method !== "POST") {
        return json({ error: "Unknown API route." }, 404);
      }
      const name = match[1] ?? "";
      if (!isActionName(name)) {
        return json({ error: `Unknown action: ${name}` }, 404);
      }
      let args: unknown = {};
      try {
        const body = (await request.json()) as { args?: unknown };
        args = body?.args ?? {};
      } catch {
        return json({ error: "Request body must be JSON." }, 400);
      }
      try {
        const result = await runAction(env.DB, name, args);
        return json({ result });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Something went wrong.";
        return json({ error: message }, 400);
      }
    }

    const assetRes = await env.ASSETS.fetch(request);
    // SPA fallback returns index.html (200) for missing hashed chunks;
    // a dynamic import then dies inside Suspense ("Loading editor…"
    // forever after a redeploy changes chunk hashes). 404 instead so
    // the client error boundary can offer reload.
    if (
      url.pathname.startsWith("/assets/") &&
      (assetRes.headers.get("content-type") ?? "").includes("text/html")
    ) {
      return new Response("Asset not found", { status: 404 });
    }
    return assetRes;
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await runSurveillance(env.DB);
  },
} satisfies ExportedHandler<Env>;
