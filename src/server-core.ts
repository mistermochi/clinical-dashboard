/**
 * Shared server-side HTTP handler logic used by both the Cloudflare Worker
 * (src/index.ts) and the local Express server (server.ts).
 *
 * Transport-agnostic: returns `{ status, body }` payloads and delegates
 * PDF/section blob persistence to a tiny `DocumentBlobStore` interface
 * (R2 in production, in-memory map in local dev).
 */
import type { AccessEnv } from "./access";
import { isActionName, runAction } from "./actions";
import type { DbLike, DbStmt } from "./db-shim";

export const MAX_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_SECTIONS = 500;

export interface DocumentSectionInput {
  heading: string;
  pageStart: number;
  pageEnd: number;
  text: string;
}

export interface DocumentMetaInput {
  title?: string;
  issuer?: string;
  year?: number;
  doi?: string;
  sourceUrl?: string;
  inboxId?: number;
  pageCount?: number;
  sections?: DocumentSectionInput[];
}

export interface DbWithBatch extends DbLike {
  batch?(stmts: DbStmt[]): Promise<unknown>;
}

export interface DocumentBlobStore {
  putPdf(sha256: string, bytes: Uint8Array): Promise<string>;
  putSections(docId: number, texts: string[]): Promise<string>;
  getText(key: string): Promise<string | null>;
}

export interface CoreResult {
  status: number;
  body: unknown;
}

export function healthPayload(env: AccessEnv): CoreResult {
  return {
    status: 200,
    body: {
      ok: true,
      service: "clinical-dashboard",
      accessGate: Boolean(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD),
    },
  };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = new Uint8Array(bytes.byteLength);
  buf.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", buf.buffer);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function storeSections(
  db: DbWithBatch,
  store: DocumentBlobStore,
  docId: number,
  sections: DocumentSectionInput[],
): Promise<void> {
  const key = await store.putSections(
    docId,
    sections.map((s) => s.text),
  );
  const stmts = sections.map((s, i) =>
    db
      .prepare(
        `INSERT INTO doc_sections(document_id,ord,heading,page_start,page_end,text_r2_key,char_count)
         VALUES(?,?,?,?,?,?,?)`,
      )
      .bind(
        docId,
        i,
        s.heading.slice(0, 300),
        s.pageStart,
        s.pageEnd,
        key,
        s.text.length,
      ),
  );
  if (typeof db.batch === "function") {
    await db.batch(stmts);
  } else {
    for (const stmt of stmts) {
      await stmt.run();
    }
  }
}

export async function ingestDocumentCore(
  db: DbWithBatch,
  store: DocumentBlobStore,
  input: {
    pdfBytes: Uint8Array;
    pdfType?: string;
    metaRaw: string;
    actor?: string;
  },
): Promise<CoreResult> {
  if (input.pdfBytes.byteLength > MAX_PDF_BYTES) {
    return { status: 413, body: { error: "PDF over 50MB limit." } };
  }
  if (input.pdfType && !input.pdfType.includes("pdf")) {
    return { status: 415, body: { error: "File is not a PDF." } };
  }
  let meta: DocumentMetaInput;
  try {
    meta = JSON.parse(input.metaRaw) as DocumentMetaInput;
  } catch {
    return { status: 400, body: { error: "meta must be JSON." } };
  }
  const sections = (meta.sections ?? []).slice(0, MAX_SECTIONS);
  if (!meta.title || !sections.length) {
    return {
      status: 400,
      body: {
        error: "Parsed sections are required — parse in the browser first.",
      },
    };
  }

  const sha256 = await sha256Hex(input.pdfBytes);
  const existing = await db
    .prepare("SELECT id FROM documents WHERE sha256=?")
    .bind(sha256)
    .first<{ id: number }>();

  if (existing) {
    // Re-upload refreshes parsed sections (e.g. page markers added).
    await db
      .prepare("DELETE FROM doc_sections WHERE document_id=?")
      .bind(existing.id)
      .run();
    await storeSections(db, store, existing.id, sections);
    if (meta.inboxId) {
      await db
        .prepare("UPDATE evidence_inbox SET status='ingested' WHERE id=?")
        .bind(meta.inboxId)
        .run();
    }
    return {
      status: 200,
      body: {
        result: { id: existing.id, duplicate: true, sections: sections.length },
      },
    };
  }

  const r2Key = await store.putPdf(sha256, input.pdfBytes);
  const ins = await db
    .prepare(
      `INSERT INTO documents(inbox_id,title,issuer,year,doi,source_url,r2_key,sha256,page_count,status,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,'parsed',?)`,
    )
    .bind(
      meta.inboxId ?? null,
      meta.title.slice(0, 500),
      meta.issuer ?? null,
      meta.year ?? null,
      meta.doi ?? null,
      meta.sourceUrl ?? null,
      r2Key,
      sha256,
      meta.pageCount ?? 0,
      Date.now(),
    )
    .run();
  const docId = Number(ins.meta.last_row_id);
  await storeSections(db, store, docId, sections);
  if (meta.inboxId) {
    await db
      .prepare("UPDATE evidence_inbox SET status='ingested' WHERE id=?")
      .bind(meta.inboxId)
      .run();
  }
  await db
    .prepare(
      "INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)",
    )
    .bind(
      Date.now(),
      input.actor ?? "",
      "document.ingested",
      String(docId),
      JSON.stringify({ pages: meta.pageCount ?? 0, sections: sections.length }),
    )
    .run();

  return {
    status: 200,
    body: { result: { id: docId, duplicate: false, sections: sections.length } },
  };
}

export async function getDocumentSectionsCore(
  db: DbLike,
  store: DocumentBlobStore,
  docId: number,
): Promise<CoreResult> {
  if (!Number.isInteger(docId) || docId <= 0) {
    return { status: 400, body: { error: "Invalid document id." } };
  }
  const { results } = await db
    .prepare("SELECT * FROM doc_sections WHERE document_id=? ORDER BY ord")
    .bind(docId)
    .all<Record<string, unknown>>();
  const combinedKey = results[0]?.text_r2_key
    ? String(results[0].text_r2_key)
    : "";
  let combined: string[] | null = null;
  if (combinedKey.endsWith("/all.json")) {
    const raw = await store.getText(combinedKey);
    if (raw !== null) {
      try {
        combined = JSON.parse(raw) as string[];
      } catch {
        combined = null;
      }
    }
  }
  const sections = [];
  for (const r of results) {
    let text = combined?.[Number(r.ord)] ?? "";
    if (!combined && r.text_r2_key) {
      text = (await store.getText(String(r.text_r2_key))) ?? "";
    }
    sections.push({
      ord: Number(r.ord),
      heading: String(r.heading),
      pageStart: Number(r.page_start),
      pageEnd: Number(r.page_end),
      text,
    });
  }
  return { status: 200, body: { result: { sections } } };
}

export async function executeActionCore(
  db: DbLike,
  name: string,
  args: unknown,
): Promise<CoreResult> {
  if (!isActionName(name)) {
    return { status: 404, body: { error: `Unknown action: ${name}` } };
  }
  try {
    const result = await runAction(db, name, args);
    return { status: 200, body: { result } };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Something went wrong.";
    return { status: 400, body: { error: message } };
  }
}
