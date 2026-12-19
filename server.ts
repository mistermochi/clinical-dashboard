import express, { type Request, type Response } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { accessAllowed } from "./src/access";
import {
  getLocalDocumentSections,
  ingestLocalDocument,
  isActionName,
  runLocalAction,
  type ParsedSection,
} from "./src/local-store";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const isProd = process.env.NODE_ENV === "production";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES },
});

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

  app.post("/api/documents", upload.single("pdf"), (req, res) => {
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
        sections?: ParsedSection[];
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
      const result = ingestLocalDocument({
        pdfBytes: pdf.buffer,
        title: meta.title,
        issuer: meta.issuer,
        year: meta.year,
        doi: meta.doi,
        sourceUrl: meta.sourceUrl,
        inboxId: meta.inboxId,
        pageCount: meta.pageCount,
        sections,
      });
      sendJson(res, { result });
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

  app.get("/api/documents/:id/sections", (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendJson(res, { error: "Invalid document id." }, 400);
      return;
    }
    const sections = getLocalDocumentSections(id);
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
      const result = await runLocalAction(name, args);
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
