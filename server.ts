import express, { type Express, type Response } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { accessTokenAllowed, type AccessEnv } from "./src/access";
import { applyMigrations, D1Shim } from "./src/db-shim";
import {
  executeActionCore,
  getDocumentSectionsCore,
  healthPayload,
  ingestDocumentCore,
  MAX_PDF_BYTES,
  type DbWithBatch,
  type DocumentBlobStore,
} from "./src/server-core";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const isProd = process.env.NODE_ENV === "production";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES },
});

/** In-memory blob store behind the DocumentBlobStore interface. */
export function createMemoryBlobStore(): DocumentBlobStore {
  const pdfStore = new Map<string, Uint8Array>();
  const textStore = new Map<string, string>();
  return {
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
}

function sendJson(res: Response, body: unknown, status = 200): void {
  res
    .status(status)
    .setHeader("cache-control", "no-store")
    .setHeader("x-content-type-options", "nosniff")
    .json(body);
}

export interface ApiAppOptions {
  db: DbWithBatch;
  blobStore: DocumentBlobStore;
  accessEnv?: AccessEnv;
}

/** Express app wired with all /api/* routes (used by both runtime and tests). */
export function createApiApp({
  db,
  blobStore,
  accessEnv = {},
}: ApiAppOptions): Express {
  const app = express();

  app.get("/api/health", (_req, res) => {
    const out = healthPayload(accessEnv);
    sendJson(res, out.body, out.status);
  });

  app.use("/api", async (req, res, next) => {
    const headerVal = req.headers["cf-access-jwt-assertion"];
    const token = typeof headerVal === "string" ? headerVal : undefined;
    try {
      if (!(await accessTokenAllowed(token, accessEnv))) {
        sendJson(
          res,
          { error: "Not authorised. Sign in through Cloudflare Access." },
          401,
        );
        return;
      }
      next();
    } catch {
      sendJson(res, { error: "Access verification failed." }, 401);
    }
  });

  app.post("/api/documents", upload.single("pdf"), async (req, res) => {
    try {
      const pdf = req.file;
      const metaRaw = req.body?.meta;
      if (!pdf || typeof metaRaw !== "string") {
        sendJson(res, { error: "Expected multipart pdf + meta." }, 400);
        return;
      }
      const out = await ingestDocumentCore(db, blobStore, {
        pdfBytes: new Uint8Array(pdf.buffer),
        pdfType: pdf.mimetype,
        metaRaw,
        actor: "express",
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
      blobStore,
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

  return app;
}

/** Attach static asset serving with SPA fallback (404ing missing /assets/* chunks). */
export function attachStaticFallback(app: Express, distDir = path.resolve("dist")): void {
  const safeDist = path.resolve(distDir);
  app.use(express.static(safeDist));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    if (req.path.startsWith("/assets/")) {
      res.status(404).send("Asset not found");
      return;
    }
    const indexHtml = path.join(safeDist, "index.html");
    if (fs.existsSync(indexHtml)) {
      res.sendFile(indexHtml);
    } else {
      res.status(404).send("Not found");
    }
  });
}

async function startServer() {
  const dbPath = process.env.DATABASE_PATH?.trim() || ":memory:";
  const db = new D1Shim(dbPath);
  await applyMigrations(db);

  const accessEnv: AccessEnv = {
    ACCESS_TEAM_DOMAIN: process.env.ACCESS_TEAM_DOMAIN,
    ACCESS_AUD: process.env.ACCESS_AUD,
  };

  const app = createApiApp({
    db,
    blobStore: createMemoryBlobStore(),
    accessEnv,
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
    attachStaticFallback(app);
  }

  app.listen(PORT, HOST, () => {
    console.log(
      `Clinical Dashboard listening on http://${HOST}:${PORT} (${isProd ? "production" : "dev"})`,
    );
  });
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
