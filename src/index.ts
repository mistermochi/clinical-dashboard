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
import { accessTokenAllowed, type AccessEnv } from "./access";
import {
  executeActionCore,
  getDocumentSectionsCore,
  healthPayload,
  ingestDocumentCore,
  MAX_PDF_BYTES,
  type DocumentBlobStore,
} from "./server-core";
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

function r2BlobStore(bucket: R2Bucket): DocumentBlobStore {
  return {
    async putPdf(sha256, bytes) {
      const key = `pdf/${sha256}.pdf`;
      await bucket.put(key, bytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      return key;
    },
    async putSections(docId, texts) {
      const key = `sections/${docId}/all.json`;
      await bucket.put(key, JSON.stringify(texts), {
        httpMetadata: { contentType: "application/json" },
      });
      return key;
    },
    async getText(key) {
      const obj = await bucket.get(key);
      return obj ? await obj.text() : null;
    },
  };
}

async function ingestDocument(request: Request, env: Env): Promise<Response> {
  if (!env.DOCS) return json({ error: "R2 document store is not bound yet." }, 503);
  const form = await request.formData().catch(() => null);
  const pdf = form?.get("pdf") as File | string | null | undefined;
  const metaRaw = form?.get("meta");
  if (!pdf || typeof pdf === "string" || typeof metaRaw !== "string")
    return json({ error: "Expected multipart pdf + meta." }, 400);
  if (pdf.size > MAX_PDF_BYTES) return json({ error: "PDF over 50MB limit." }, 413);
  const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
  const out = await ingestDocumentCore(env.DB, r2BlobStore(env.DOCS), {
    pdfBytes,
    pdfType: pdf.type,
    metaRaw,
    actor: "worker",
  });
  return json(out.body, out.status);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const out = healthPayload(env);
      return json(out.body, out.status);
    }

    if (url.pathname.startsWith("/api/")) {
      if (!(await accessTokenAllowed(request.headers.get("cf-access-jwt-assertion") ?? undefined, env))) {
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
        const out = await getDocumentSectionsCore(
          env.DB,
          r2BlobStore(env.DOCS),
          Number(secMatch[1]),
        );
        return json(out.body, out.status);
      }
      const match = url.pathname.match(/^\/api\/actions\/([A-Za-z]+)$/);
      if (!match || request.method !== "POST") {
        return json({ error: "Unknown API route." }, 404);
      }
      const name = match[1] ?? "";
      let args: unknown = {};
      try {
        const body = (await request.json()) as { args?: unknown };
        args = body?.args ?? {};
      } catch {
        return json({ error: "Request body must be JSON." }, 400);
      }
      const out = await executeActionCore(env.DB, name, args);
      return json(out.body, out.status);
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
