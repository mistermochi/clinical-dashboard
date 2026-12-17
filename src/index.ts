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

    return env.ASSETS.fetch(request);
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await runSurveillance(env.DB);
  },
} satisfies ExportedHandler<Env>;
