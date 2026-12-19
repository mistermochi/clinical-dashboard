# Clinical Dashboard

The Clinical Notes panel as a standalone full-stack app on Cloudflare
Workers — same UI, same behaviour as the Muse space, but running at
your own URL with no iframe around it, so GitHub / Evidence / Copilot
calls go straight from the browser to their APIs on every device,
desktop Firefox included.

- **Client** (`client/`): the panel, built to static assets with Bun +
  Tailwind. Installable as a PWA.
- **Worker** (`src/index.ts`): serves the assets and `/api/*`.
- **Actions** (`src/actions.ts` + `shared/actions.ts`): the exact
  server actions the Muse space exposed (`getState`, `recordOutcome`,
  `queueUpdatePr`, …), validated with zod, stored in **D1**
  (`migrations/`). Wire format: `POST /api/actions/<name>` with
  `{"args": {…}}`, response `{"result": {…}}` or `{"error": "…"}`.
- **Direct browser calls unchanged**: GitHub (your fine-grained PAT,
  localStorage only, sent only to `api.github.com`), PubMed / Europe
  PMC / OpenAlex / MAGICapp / Tavily evidence search, and OpenRouter
  Copilot (your key, localStorage only) never touch this Worker.

Account: `b47b4d73e0d2563ce8be8a56f2f990d5` · Worker name:
`clinical-dashboard` · Repo: `mistermochi/clinical-dashboard`

> **URL note:** with Worker name `clinical-dashboard` the default URL
> is `https://clinical-dashboard.mochitravels.workers.dev`. The
> `obsidian.mochitravels.workers.dev` Worker you already created is a
> different Worker — either ignore/delete it, or rename `name` in
> `wrangler.toml` to `obsidian` to deploy onto that URL instead.

## One-time setup

### 1. Create the D1 database

```sh
bun install
bun x wrangler login            # opens browser, authorises wrangler
bun x wrangler d1 create clinical-dashboard
```

Paste the printed `database_id` into `wrangler.toml`, replacing
`REPLACE_WITH_D1_DATABASE_ID`. Commit that change — the ID is not a
secret.

### 2. Create a Cloudflare API token for GitHub Actions

Cloudflare dashboard → My Profile → API Tokens → Create Token →
**Edit Cloudflare Workers** template. Make sure the token also has
**D1 Edit** permission for this account (the template may need it
added: Account → D1 → Edit), scoped to account
`b47b4d73e0d2563ce8be8a56f2f990d5`.

Then in the GitHub repo: Settings → Secrets and variables → Actions →
New repository secret → name `CLOUDFLARE_API_TOKEN`, value = the
token. **Never paste the token in chat or commit it.**

### 3. Push this tree to the repo

Push to `main` of `mistermochi/clinical-dashboard`. The
`.github/workflows/deploy.yml` workflow then runs on every push to
`main`: install → typecheck → test → build → apply D1 migrations
(remote) → `wrangler deploy`. First deploy takes ~2 minutes; check
the Actions tab.

(Prefer deploying by hand? `bun run deploy` does build + migrations +
deploy from your machine after `wrangler login`.)

### 4. First open

Open the workers.dev URL — it lands on Notes search. Notes come solely
from live GitHub data (no hardcoded seed notes or summaries). Connect
GitHub in Settings with your fine-grained PAT —
each browser needs its own paste, same as before. On phone/desktop,
use "Add to Home Screen" / "Install app" for the PWA.

## Lock it down (do this before sharing the URL)

Until Cloudflare Access is on, **anyone who knows the URL can read
the review state and queue** via `/api/*` (they still cannot touch
your vault — that needs your PAT, which never leaves your browser).
The URL is guessable, so treat Access as required, not optional:

1. Cloudflare dashboard → Zero Trust → Access → Applications → Add
   an application → Self-hosted. Domain: your workers.dev hostname
   (or a custom domain). Policy: Allow → Emails → your email.
   Login method: one-time PIN (email code) is enough.
2. Copy the application's **Audience (AUD) tag** and your team domain
   (`<team>.cloudflareaccess.com`, shown under Zero Trust → Settings).
3. Uncomment `[vars]` in `wrangler.toml`, fill in
   `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`, push. The Worker then
   verifies the Access JWT on every `/api/*` request itself
   (`src/access.ts`), so the API stays locked even if the Access
   application is misconfigured. `GET /api/health` reports
   `"accessGate": true` once active (health itself stays public).

## Local development

Develop and preview locally first; open a PR only after the change
has been seen working in a browser (light and dark, phone width for
UI changes).

```sh
bun install
bun run dev                # Vite dev server (client only)
bun run test
bun run typecheck
bun run build
```

- Full app: `bun run dev`, then open the printed localhost URL.
  GitHub/Evidence/Copilot calls work from localhost exactly as
  deployed (your PAT/key stay in that browser's localStorage).
- Editor harness: with the dev server running, open
  `/preview.html` — the visual (MDXEditor) editor over a sample
  note, no GitHub connection needed. Dev-only: it is not part of
  the production build.
- Worker + local D1: `bun run db:migrate:local` once, then
  `bun run build && bun x wrangler dev` (local D1 simulation, no
  Cloudflare account needed).

## Data notes

- D1 holds staging state, never note content of record: review
  state, flags, uncertainties, and the pending sync queue (queued
  PRs/captures waiting for GitHub), plus the evidence pipeline —
  watch sources, evidence inbox, surveillance jobs, audit log,
  ingested documents/sections metadata, and extracted
  recommendations. Ingested guideline PDFs and their parsed
  section text live in R2 (`DOCS` bucket
  `clinical-dashboard-docs`); a weekly cron (Mon 09:00 HKT) runs
  surveillance into the evidence inbox. Your vault stays the
  source of truth on GitHub; PAT/API keys stay in the browser.
  Full state map: [docs/architecture.md](docs/architecture.md).
- The Muse space's existing queue/state does **not** migrate
  automatically. If anything is sitting in the Muse space's Pending
  tray, sync it from there first (or accept re-queueing it here).
- Backups: `bun x wrangler d1 export clinical-dashboard --remote
  --output backup.sql`.

## Layout

```
client/            panel source (src/) + index.html + preview.html
                   (dev-only editor harness) + public/ (PWA)
client/src/app/    shell wiring: routing, lazy screens, panels, hooks
client/src/features/  lookup, note, editor, review, study, evidence,
                   files, inbox, capture, pending, copilot, settings
                   (per-feature CSS beside its components)
client/src/github/ browser-direct GitHub API modules (github.ts shim)
client/src/evidence/ deterministic evidence-search modules (evidence.ts shim)
docs/architecture.md  architecture + state map (four stores, sync/PR
                   model, evidence pipeline, known gaps)
shared/actions.ts  zod contract shared by client (types) and Worker
src/index.ts       Worker entry: /api routing, document ingest, cron
src/actions.ts     server actions on D1
src/surveillance.ts weekly evidence surveillance (cron)
src/access.ts      optional Cloudflare Access JWT verification
migrations/        D1 schema (0001 review/queue, 0002 evidence inbox,
                   0003 documents, 0004 recommendations)
vite.config.ts     Vite build (React + Tailwind v4 -> dist/, code-split)
client/src/app/routing.ts  URL routes: /review /notes/:slug /evidence /inbox /settings
tests/             worker action + surveillance tests (D1 shim)
wrangler.toml      Worker + assets + D1 + R2 (DOCS) + cron config
```
