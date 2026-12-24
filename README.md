# Clinical Notes

A standalone full-stack panel for managing a clinical Obsidian vault hosted on GitHub (`mistermochi/Obsidian`). It runs as a single Node.js + Express application serving both the built React SPA and the `/api/*` staging backend — with no iframe, so GitHub, evidence search, and Copilot calls go directly from the browser to their respective APIs.

- **Client** (`client/`): React 19 + TypeScript + Vite 8 + Tailwind CSS v4 SPA, installable as a PWA.
- **Server** (`server.ts` + `src/`): Express 5 serving `dist/` (with Vite middleware in dev) and `/api/*` backed by SQLite (`better-sqlite3` via `src/db-shim.ts`) with dynamic SQL migrations from `migrations/`.
- **Actions API** (`shared/actions.ts` + `src/actions.ts` + `src/actions/*`): 19 zod-validated server actions exposed at `POST /api/actions/<name>` (wire format: `{"args": {…}}` → `{"result": {…}}` or `{"error": "…"}`), plus document ingest (`POST /api/documents`, `GET /api/documents/:id/sections`) and `GET /api/health`.
- **Direct browser APIs**: Your GitHub fine-grained PAT, OpenRouter Copilot key, and optional Tavily / OpenAlex keys stay strictly in browser `localStorage` and are sent only to their own APIs (`api.github.com`, `openrouter.ai`, PubMed, Europe PMC, Crossref, MAGICapp, etc.). None of them pass through this server.

> Full architectural and state map: **[docs/architecture.md](docs/architecture.md)**.

## Quick start (local development)

Requires Node.js (CI uses Node 24) and npm (`packageManager: npm@10.9.2`).

```sh
npm install
npm run dev          # Express + Vite middleware on http://0.0.0.0:3000
```

Other common commands:

```sh
npm run typecheck        # tsc --noEmit on tsconfig.client.json and tsconfig.server.json
npm run lint             # tsc --noEmit -p tsconfig.client.json
npm run check:structure  # structural guardrails (cycles, localStorage, layer boundaries)
npm test                 # Vitest client suites + Express/surveillance suites
npm run build            # Vite production bundle -> dist/
NODE_ENV=production npm start   # Serve dist/ + /api/* via Express
```

### Editor harness

With `npm run dev` running, open **`/preview.html`** (`client/preview.html` + `client/src/preview-main.tsx`) to test the MDXEditor visual editor against a sample note with no GitHub connection required. It is dev-only and excluded from production builds.

### First open

Open `http://localhost:3000` (lands on `/notes`). Notes are read live from GitHub with no hardcoded seed notes or summaries. Open **Settings** (`/settings`) and paste your fine-grained GitHub PAT — each browser stores its own token in `localStorage`. On phone or desktop, the app can be installed via **Add to Home Screen** / **Install app**.

## Environment variables

Copy `.env.example` values into your runtime environment (never commit secrets):

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP port Express binds to on `0.0.0.0`. |
| `DATABASE_PATH` | No | `:memory:` | SQLite file path for persistent staging state across server restarts. |
| `ACCESS_TEAM_DOMAIN` | No | unset | Optional Cloudflare Access team domain (`<team>.cloudflareaccess.com`) to verify JWTs on `/api/*`. |
| `ACCESS_AUD` | No | unset | Optional Cloudflare Access application Audience (AUD) tag. |

### Locking down `/api/*`

When `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are unset, `/api/*` is open for local use (note content itself still requires the browser-local GitHub PAT). When both variables are set, `server.ts` enforces Cloudflare Access JWT verification via `accessTokenAllowed()` in `src/access.ts` on every `/api/*` route except `GET /api/health` (which reports `"accessGate": true` when enabled).

## Data & persistence summary

- **GitHub vault (`mistermochi/Obsidian`)**: Source of truth for note content. The app never writes directly to the base branch or force-pushes; every edit, review update, and staged file batch lands as an atomic pull request.
- **SQLite staging DB (`migrations/`)**: Review state, flags, uncertainties, pending outbox rows, surveillance watch sources/inbox/jobs, ingested PDF metadata, and extracted recommendations. Migrations load dynamically in sorted filename order and are tracked in a `_migrations` table via `applyMigrations()`.
- **In-memory blob store (`server.ts`)**: Holds uploaded PDF bytes and parsed section JSON behind the `DocumentBlobStore` interface (`src/server-core.ts`) for the current process.
- **Browser `localStorage` & IndexedDB**: Device-local secrets/settings, UI preferences, staged file ops (`files.staged.v1`), review state (`review.v1`), citation basket, cached vault bodies, editor drafts, and 24-hour evidence search caches.

See [docs/architecture.md](docs/architecture.md) for the complete four-store map, PR/merge flow, and evidence pipeline.

## Repository layout

```
client/
  index.html, preview.html, public/   SPA entry, dev-only editor harness, PWA assets
  src/
    App.tsx                           Shell composition over memoised per-domain slices
    app/                              Domain slices, effective-vault selector, routing,
                                      shell chrome/panels/overlays, sync hooks
    components/ui/                    Radix-backed UI primitives (badge, button, collapsible,
                                      dialog, dropdown-menu, file-tree, input, select,
                                      separator, sheet, tabs, textarea)
    evidence/                         Deterministic evidence-search engine modules (direct imports)
    features/                         Feature surfaces + co-located CSS:
                                      capture, copilot, editor (unified NoteEditor + MDXEditor),
                                      evidence, files, inbox, lookup, note, notes,
                                      pending, review, settings, study
    github/                           Browser-direct GitHub API modules (direct imports)
    lib/                              Pure lower-layer helpers (text, note-links, openrouter, utils)
    markdown.tsx + markdown/          Read-only Obsidian-flavoured markdown renderer
    styles/ + theme.css               Design tokens, shell, markdown, editor/review CSS
    ui/                               App shell, icons, modal trap, primitives, error boundary
    storage.ts                        Centralised localStorage registry & fail-soft helpers
    vault-cache.ts, vault-image.tsx   IndexedDB vault cache & image rendering
server.ts                             Single Express server runtime (API + Vite dev / dist static)
src/
  access.ts                           Optional Cloudflare Access JWT verification
  actions.ts + actions/               19 zod-validated action handlers by domain
  db-shim.ts                          DbLike interface, D1Shim (better-sqlite3), applyMigrations()
  server-core.ts                      Transport-agnostic health, ingest, sections, action handlers
  surveillance.ts                     Weekly guideline surveillance logic (PubMed + issuer pages)
shared/actions.ts                     Zod schemas & types shared with client (type-only in browser)
migrations/                           0001_init.sql .. 0004_recommendations.sql
scripts/
  check-structure.mjs                 CI/local guardrail for cycles, localStorage, layer boundaries
  measure-extraction.ts               Guideline extraction regression helper
tests/                                Express routing, actions, migrations & surveillance tests
docs/architecture.md                  Architecture, state map, contributor guide & known gaps
```

## Contributing & CI

- `.github/workflows/ci.yml` runs on PRs to `main` using Node 24: `npm ci` → `npm run typecheck` → `npm run check:structure` → `npm test` → `npm run build`.
- `.github/workflows/deploy.yml` runs on pushes to `main` using Node 24 with the same automated verification and build pipeline.
- **Import discipline**: Import directly from `client/src/github/*` and `client/src/evidence/*` submodules (the old barrel shims were removed). Keep `client/src/lib/` and `client/src/evidence/` free of imports from `app/` or `features/`.
- **Storage discipline**: Use `STORAGE_KEYS` and helpers in `client/src/storage.ts`; direct `localStorage.` calls elsewhere fail `npm run check:structure`.
- **Editor discipline**: All note editing (live, review, and staged) goes through `client/src/features/editor/note-editor.tsx` backed by MDXEditor with a single unified header slot in `ShellHeader`.
- **UI design discipline**: Dialogs, sheets, menus, tabs, and status overlays use shadcn/ui primitives backed by Radix UI and Tailwind CSS tokens, avoiding legacy custom overlay CSS.

## Evidence corpus

Evidence → Topics is a record store of guideline recommendations
(keyed topic.action.metric.scenario), typed records (immunisation
schedules, screening programmes, MEC matrix, dose conversions,
trigger sets, risk tables) and diagnostic score calculators,
ordered HK > Global > UK/US > AUS > EU with quote-gated provenance.

- Corpus data is JSONL, one record per line, so every evidence
  change is a reviewable one-line diff (GitHub search/blame work
  per record):
  - `evidence-corpus/topics/<topic>.jsonl` — records sorted by
    key, then source, then id
  - `evidence-corpus/sources.jsonl`, `evidence-corpus/scores.jsonl`
  - `evidence-corpus/meta.json` — corpus version + counts
  - `evidence-corpus/registries.json` — declared actions, types,
    metrics and scenarios per topic; validation rejects records
    using undeclared vocabulary, so declare additions there in
    the same PR
  - `evidence-corpus/index/` — generated by-source/conflicts
    indexes; regenerate with `npm run corpus:index`, never
    hand-edit
- Adding/updating a record: edit its line in the topic file
  (keep sort order), bump `meta.json` version/counts, run
  `npm run corpus:index && npm run corpus:validate`, open a PR.
  Same key from different sources is intended (comparison);
  duplicate ids are rejected.
- No database or seed step: `npm run build` validates the corpus
  and compiles it to static pages under `/corpus/*.json` (topic
  index, per-topic records, source pages, scores, search set),
  served as assets and fetched lazily by the Topics UI. Merging a
  corpus PR and deploying is the whole update path. The old D1
  corpus tables are dropped by `migrations/0006_*.sql`; the
  `seed-evidence` GitHub Action is obsolete and can be deleted.
