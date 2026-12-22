import express, { type Request, type Response } from "express";
import multer from "multer";
import path from "node:path";
import fs, { readFileSync } from "node:fs";
import { accessAllowed } from "./src/access";
import { D1Shim } from "./src/db-shim";
import {
  executeActionCore,
  getDocumentSectionsCore,
  healthPayload,
  ingestDocumentCore,
  MAX_PDF_BYTES,
  type DocumentBlobStore,
} from "./src/server-core";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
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

/* R2 is not available in local dev: PDF bytes and section JSON live in
 * memory behind the shared DocumentBlobStore interface. */
const pdfStore = new Map<string, Uint8Array>();
const textStore = new Map<string, string>();
const memoryBlobStore: DocumentBlobStore = {
  async putPdf(sha256, bytes) {
    const key = `local/pdf/${sha256}.pdf`;
    pdfStore.set(key, bytes);
    return key;
  },
  async putSections(docId, texts) {
    const key = `local/sections/${docId}/all.json`;
    textStore.set(key, JSON.stringify(texts));
    return key;
  },
  async getText(key) {
    return textStore.get(key) ?? null;
  },
};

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
    const out = healthPayload(accessEnv);
    sendJson(res, out.body, out.status);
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
      const out = await ingestDocumentCore(db, memoryBlobStore, {
        pdfBytes: new Uint8Array(pdf.buffer),
        pdfType: pdf.mimetype,
        metaRaw,
        actor: "local",
      });
      sendJson(res, out.body, out.status);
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
    const out = await getDocumentSectionsCore(
      db,
      memoryBlobStore,
      Number(req.params.id),
    );
    sendJson(res, out.body, out.status);
  });

  app.use("/api/actions", express.json({ limit: "25mb" }));

  app.post("/api/actions/:name", async (req, res) => {
    const name = req.params.name ?? "";
    const args = (req.body as { args?: unknown } | undefined)?.args ?? {};
    const out = await executeActionCore(db, name, args);
    sendJson(res, out.body, out.status);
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
