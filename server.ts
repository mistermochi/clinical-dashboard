import express, { type Request, type Response } from "express";
import multer from "multer";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { accessAllowed } from "./src/access";
import {
  isActionName,
  runAction,
} from "./src/actions";
import { D1Shim } from "./src/db-shim";
import { readFileSync } from "node:fs";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const isProd = process.env.NODE_ENV === "production";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES },
});

/* Single DB for local dev: in-memory better-sqlite3 shim running the
 * same migration SQL and action handlers as the Worker. Real D1 is used
 * in production (src/index.ts). */
const db = new D1Shim();
for (const migration of [
  "0001_init.sql",
  "0002_evidence.sql",
  "0003_documents.sql",
  "0004_recommendations.sql",
]) {
  db.exec(readFileSync(path.resolve(`migrations/${migration}`), "utf8"));
}

/* R2 is not available in local dev: PDF bytes and section text live in
 * memory. Keyed by document id. */
const pdfStore = new Map<number, Buffer>();
const sectionStore = new Map<number, string[]>();
let docIdCounter = 0;

const accessEnv = {
  ACCESS_TEAM_DOMAIN: process.env.ACCESS_TEAM_DOMAIN,
  ACCESS_AUD: process.env.ACCESS_AUD,
};

function sendJson(res: Response, body: unknown, status = 200): void {
  res
    .status(status)
    .setHeader("cache-control", "no-store")
    .setHeader("x-content-type-options", "nosniff")
    .json(body);
}

async function isAllowed(req: Request): Promise<boolean> {
  const headerVal = req.headers["cf-access-jwt-assertion"];
  const headers = new Headers();
  if (typeof headerVal === "string") {
    headers.set("cf-access-jwt-assertion", headerVal);
  }
  const webReq = new globalThis.Request("http://localhost" + req.originalUrl, {
    method: req.method,
    headers,
  });
  return accessAllowed(webReq, accessEnv);
}

async function startServer() {
  const app = express();

  app.get("/api/health", (_req, res) => {
    sendJson(res, {
      ok: true,
      service: "clinical-dashboard",
      accessGate: Boolean(
        accessEnv.ACCESS_TEAM_DOMAIN && accessEnv.ACCESS_AUD,
      ),
    });
  });

  app.use("/api", async (req, res, next) => {
    if (!(await isAllowed(req))) {
      sendJson(
        res,
        { error: "Not authorised. Sign in through Cloudflare Access." },
        401,
      );
      return;
    }
    next();
  });

  app.post("/api/documents", upload.single("pdf"), async (req, res) => {
    try {
      const pdf = req.file;
      const metaRaw = req.body?.meta;
      if (!pdf || typeof metaRaw !== "string") {
        sendJson(res, { error: "Expected multipart pdf + meta." }, 400);
        return;
      }
      if (pdf.mimetype && !pdf.mimetype.includes("pdf")) {
        sendJson(res, { error: "File is not a PDF." }, 415);
        return;
      }
      let meta: {
        title?: string;
        issuer?: string;
        year?: number;
        doi?: string;
        sourceUrl?: string;
        inboxId?: number;
        pageCount?: number;
        sections?: { heading: string; pageStart: number; pageEnd: number; text: string }[];
      };
      try {
        meta = JSON.parse(metaRaw);
      } catch {
        sendJson(res, { error: "meta must be JSON." }, 400);
        return;
      }
      const sections = (meta.sections ?? []).slice(0, 500);
      if (!meta.title || !sections.length) {
        sendJson(
          res,
          { error: "Parsed sections are required — parse in the browser first." },
          400,
        );
        return;
      }
      const pdfBytes = pdf.buffer;
      const digest = crypto.createHash("sha256").update(pdfBytes).digest("hex");
      const existing = await db
        .prepare("SELECT id FROM documents WHERE sha256=?")
        .bind(digest)
        .first<{ id: number }>();
      if (existing) {
        await db.prepare(
          "DELETE FROM doc_sections WHERE document_id=?",
        ).bind(existing.id).run();
        const docId = existing.id;
        await db.prepare(
          `INSERT INTO doc_sections(document_id,ord,heading,page_start,page_end,text_r2_key,char_count)
           VALUES(?,?,?,?,?,?,?)`,
        ).bind(
          docId, 0, "local", 0, 0, `local/${docId}/all.json`, sections.reduce((s, t) => s + t.text.length, 0),
        ).run();
        sectionStore.set(docId, sections.map((s) => s.text));
        pdfStore.set(docId, pdfBytes);
        if (meta.inboxId) {
          await db.prepare(
            "UPDATE evidence_inbox SET status='ingested' WHERE id=?",
          ).bind(meta.inboxId).run();
        }
        sendJson(res, { result: { id: docId, duplicate: true, sections: sections.length } });
        return;
      }
      docIdCounter++;
      const docId = docIdCounter;
      const r2Key = `local/${digest}.pdf`;
      await db.prepare(
        `INSERT INTO documents(inbox_id,title,issuer,year,doi,source_url,r2_key,sha256,page_count,status,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,'parsed',?)`,
      ).bind(
        meta.inboxId ?? null, meta.title.slice(0, 500), meta.issuer ?? null,
        meta.year ?? null, meta.doi ?? null, meta.sourceUrl ?? null, r2Key, digest,
        meta.pageCount ?? 0, Date.now(),
      ).run();
      for (let i = 0; i < sections.length; i++) {
        const s = sections[i]!;
        await db.prepare(
          `INSERT INTO doc_sections(document_id,ord,heading,page_start,page_end,text_r2_key,char_count)
           VALUES(?,?,?,?,?,?,?)`,
        ).bind(docId, i, s.heading.slice(0, 300), s.pageStart, s.pageEnd, `local/${docId}/all.json`, s.text.length);
      }
      sectionStore.set(docId, sections.map((s) => s.text));
      pdfStore.set(docId, pdfBytes);
      if (meta.inboxId) {
        await db.prepare("UPDATE evidence_inbox SET status='ingested' WHERE id=?").bind(meta.inboxId).run();
      }
      await db.prepare(
        "INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)",
      ).bind(Date.now(), "local", "document.ingested", String(docId),
        JSON.stringify({ pages: meta.pageCount ?? 0, sections: sections.length })).run();
      sendJson(res, { result: { id: docId, duplicate: false, sections: sections.length } });
    } catch (err) {
      sendJson(
        res,
        {
          error: `Ingest failed on server: ${err instanceof Error ? err.message : "unknown"}.`,
        },
        500,
      );
    }
  });

  app.get("/api/documents/:id/sections", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendJson(res, { error: "Invalid document id." }, 400);
      return;
    }
    const rows = await db
      .prepare(
        "SELECT ord,heading,page_start,page_end,char_count FROM doc_sections WHERE document_id=? ORDER BY ord",
      )
      .bind(id)
      .all<{ ord: number; heading: string; page_start: number; page_end: number; char_count: number }>();
    const texts = sectionStore.get(id) ?? [];
    const sections = rows.results.map((r, i) => ({
      ord: r.ord,
      heading: r.heading,
      pageStart: r.page_start,
      pageEnd: r.page_end,
      text: texts[i] ?? "",
    }));
    sendJson(res, { result: { sections } });
  });

  app.use("/api/actions", express.json({ limit: "25mb" }));

  app.post("/api/actions/:name", async (req, res) => {
    const name = req.params.name ?? "";
    if (!isActionName(name)) {
      sendJson(res, { error: `Unknown action: ${name}` }, 404);
      return;
    }
    try {
      const args = (req.body as { args?: unknown } | undefined)?.args ?? {};
      const result = await runAction(db, name, args);
      sendJson(res, { result });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Something went wrong.";
      sendJson(res, { error: message }, 400);
    }
  });

  app.use("/api", (_req, res) => {
    sendJson(res, { error: "Unknown API route." }, 404);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: path.resolve("vite.config.ts"),
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    // Vite 8's /@vite/client unconditionally calls transport.connect() even
    // when hmr/ws are false, which triggers an unhandled WebSocket rejection
    // in environments that disable HMR WebSockets.
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const mod = await vite.transformRequest("/@vite/client");
        if (!mod) {
          next();
          return;
        }
        const code = mod.code.replace(
          "transport.connect(createHMRHandler(handleMessage));",
          "/* HMR WebSocket disabled */",
        );
        res
          .status(200)
          .setHeader("content-type", "application/javascript; charset=utf-8")
          .setHeader("cache-control", "no-store")
          .send(code);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve("dist");
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) {
        next();
        return;
      }
      if (req.path.startsWith("/assets/")) {
        res.status(404).send("Asset not found");
        return;
      }
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Not found");
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(
      `Clinical Dashboard listening on http://${HOST}:${PORT} (${isProd ? "production" : "dev"})`,
    );
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
