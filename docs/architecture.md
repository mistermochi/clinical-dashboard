# Architecture and state map

How the Clinical Dashboard is put together, and where every piece of state lives. Written against the code
as of the 2026-12-19 refactor stack (audit item 10); when this doc and the code disagree, the code wins and
this doc should be fixed in the same PR.

## System overview

Three systems, one direction of truth:

- **The vault on GitHub is the source of truth for note content.** Repo `mistermochi/Obsidian` (`GH_REPO` in
  `client/src/github/base.ts`); clinical notes live under `clinical/` (`GH_CLINICAL_DIR`), with
  `clinical/condition/endo` as the pilot specialty (`GH_NOTES_DIR`). The panel never writes to the base
  branch: every change lands as a pull request the user reviews and merges (see Sync / PR model). Notes are
  read live from GitHub — there are no hardcoded seed notes or summaries in the client.
- **The Cloudflare Worker + D1 + R2 hold staging state, never note content of record.** Shared
  transport-agnostic handlers live in `src/server-core.ts` and are wired into both `src/index.ts`
  (Cloudflare Worker + R2 + D1) and `server.ts` (local Express dev server over `src/db-shim.ts`,
  in-memory `better-sqlite3`). API endpoints: `POST /api/actions/<name>` (zod contract in
  `shared/actions.ts`, domain-split handlers under `src/actions/` re-exported by `src/actions.ts`, types
  shared type-only so zod never ships to the browser), document ingest (`POST /api/documents`, `GET
  /api/documents/:id/sections`), and `GET /api/health`. D1 (`DB` binding) holds review/queue/evidence
  staging (tables below); R2 (`DOCS` bucket `clinical-dashboard-docs`) holds ingested guideline PDFs and
  their parsed section text. A weekly cron (`0 1 * * 1` UTC = Mon 09:00 HKT, `wrangler.toml` `[triggers]`)
  runs evidence surveillance.
- **Secrets live in the browser only.** The GitHub fine-grained PAT, the OpenRouter key (Copilot), and the
  optional Tavily / OpenAlex keys are stored in this device's `localStorage` and sent only to their own APIs
  (`api.github.com`, `openrouter.ai`, …). They never reach the Worker, D1, or this repo, and Disconnect
  clears the PAT. GitHub, evidence-search and Copilot calls go browser-direct; the Worker proxies none of
  them. Each browser needs its own paste.

The app is a removable layer over the vault: deleting the Worker, D1 and R2 loses queue/review/evidence
staging, not notes.

## Feature map

Client root is `client/` (`index.html`, `preview.html`, `public/` PWA manifest/icons/service worker,
`src/`). `client/src/App.tsx` wires hooks to screens; it renders little itself.

- `client/src/app/` — shell wiring: `routing.ts` (hand-rolled history routing), `server-state.ts` (the one
  `getState` query + invalidation, no react-query), `lazy-screens.tsx` (all `lazy()` surfaces),
  `shell-chrome.tsx` / `left-panel.tsx` / `main-pane.tsx` / `right-sidebar.tsx` / `overlays.tsx` (screen
  composition), `shell-state.ts` (the one wiring object App builds per render), `resolve-top-note.ts`, and
  hooks: `use-vault-connection`, `use-note-stack` (one note open), `use-shell-panels`,
  `use-shell-overlays`, `use-pending-tray`, `use-route-sync`, `use-scroll-sync`, `use-app-keyboard`,
  `use-capture`, `use-inbox-sync`, `use-review-sync`, `use-files-sync`, plus `helpers.tsx`, `vault-merge.ts`
  (live vault notes merged with D1 review state) and `desktop-panel.ts` (panel sizing rules).
- `client/src/features/` — one folder per surface, CSS beside the component that imports it (see Routing /
  lazy chunks):
  - `lookup/` — Notes search (whole-vault lookup, ranking).
  - `note/` — reading view: note page, sidebar (Properties / Evidence / Copilot / Outline / Links / Basket
    sections), related notes, flag banner.
  - `editor/` — the MDXEditor visual editor (`mdx-editor.tsx`: wikilink node for `[[links]]`/`![[embeds]]`,
    HTML-as-text so `<5`/`<=` thresholds parse as text, source-preserving `reconcile.ts` so untouched blocks
    keep original bytes), Properties frontmatter form (`properties*.tsx/ts` — frontmatter is edited there,
    never in the body editor), inline-edit session (`use-editor-session.ts`), IndexedDB drafts
    (`draft-store.ts`), diff review, three-way merge review (`merge.ts`), image pipeline, completion,
    `pr-record.ts`.
  - `review/` — calm weekly review loop: queue scoring, this-week set/sessions (`review-state.ts`),
    `update-editor.tsx` (the older review update flow, still a second editing path), and `update-preview.ts`
    (pure preview, merge-overlay, override, and label helpers).
  - `study/` — study batches inside Review.
  - `evidence/` — Evidence home/view, citation basket (`basket.tsx`, shared `constants.ts`), evidence inbox
    + documents panel (ingest/extract UI), PDF parse (`pdf-parse.ts`, pdf.js lazy), sectioning, extraction.
  - `files/` — folder tree and staged file ops (create/rename/move/ delete/trash, link rewrites, bulk ops)
    inside Notes > Folders (`file-preview.tsx` and `use-files-prefs.ts` extracted from `files.tsx`).
  - `inbox/` — uncertainty inbox UI over GitHub Issues + capture form. `capture/` — quick-add / share-target
    capture sheet and cited-source capture. `pending/` — the one Pending tray model (staged ops, drafts,
    basket, queued rows counted once).
  - `copilot/` — OpenRouter BYOK live-edit assistant: visible context, draft-only inserts, never auto-save.
  - `settings/` — GitHub connection panel (+ Copilot/evidence key fields via `ui/settings-fields.tsx`).
- `client/src/github/` — browser-direct GitHub API, split by seam; `client/src/github.ts` is a re-export
  shim so consumers import one surface: `base.ts` (repo constants, token key, types), `token.ts` (paste
  cleanup/format), `errors.ts` (error taxonomy), `transport.ts` (rate-limit budget, timeouts,
  ETag/raw/blob), `frontmatter.ts` (parse/render, practice-change log), `diagnostics.ts` (token verify,
  storage probe), `vault.ts` (tree index, GraphQL batched bodies, note/image fetch), `inbox.ts` (uncertainty
  inbox on GitHub Issues), `panel-prs.ts` (list/fetch panel PRs, snapshots, review/cite PRs), `update-pr.ts`
  (atomic commit + conflict handling), `files-pr.ts` (staged file ops as one atomic PR).
- `client/src/evidence/` — deterministic evidence search engine; `client/src/evidence.ts` is the re-export
  shim: `types.ts`, `concepts.ts` (concepts/synonyms from the note), `query.ts` (query assembly, Scholar
  operators), `search.ts` (auto-widen ladder over lanes), lanes `pubmed.ts` / `europepmc.ts` / `magic.ts` /
  `guideline-sites.ts` (Tavily domain-restricted) / `openalex.ts` (enrichment), `proposals.ts` (MeSH/synonym
  proposals), `ranking.ts` + `region.ts` (HK > Global > UK/US > AUS > EU hierarchy), `citations.ts`
  (Crossref check, citation formats), `cache.ts` (IndexedDB), `transport.ts`, `text.ts`, and
  `data/landmarks.ts` (verified landmark-guideline registry, ordered by the same hierarchy).
- `client/src/lib/` — pure lower-layer shared helpers (no imports from `app/` or `features/`): `text.ts`
  (`escapeRegExp`, `normName`, `cap`, `normNoteText`), `note-links.ts` (generic wikilink/backlink/related
  helpers), and `openrouter.ts` (OpenRouter BYOK client and draft-insert helpers).
- Root client files: `markdown.tsx` (reading renderer barrel over `markdown/{shared,inline,blocks,prepare}`
  — separate from the editor on purpose), `vault-cache.ts` + `vault-image.tsx` + `image-resolve.ts`
  (IndexedDB vault cache, image rendering), `api.ts` (typed actions client), `storage.ts` (`STORAGE_KEYS`
  registry + `localStorage` helpers), `theme.css` (entrypoint importing ordered `styles/{tokens,markdown,
  shell,editor-review,redesign,shadcn-overrides}.css`), `ui/` (app shell, primitives, `select.tsx`,
  `modal-trap.ts`, `sheet.tsx`, icons, error boundary, settings fields).
- Server / Worker: `src/server-core.ts` (shared ingest, sections, health, and action execution),
  `src/index.ts` (Cloudflare Worker routing, R2 adapter, scheduled handler), `server.ts` (local Express
  dev server + in-memory blob store), `src/db-shim.ts` (`DbLike` interface + `D1Shim` over
  `better-sqlite3`), `src/actions.ts` (thin registry exporting `isActionName` / `runAction` over
  `src/actions/{shared,state,review,outbox,evidence,documents}.ts` — 19 actions), `src/surveillance.ts`
  (weekly watch), `src/access.ts` (optional Cloudflare Access JWT verification for `/api/*`).

## State map: four stores

Rule of thumb: note content → GitHub; cross-device staging → D1/R2; device working state →
localStorage/IndexedDB; ephemeral UI → memory. Nothing clinical is cached by the service worker
(`client/public/sw.js`: navigations network-first, hashed assets cache-first, `/api/*` and cross-origin
never cached).

### 1. localStorage (`clinical-notes.*`, this browser only)

Access goes through `storage.ts` (`STORAGE_KEYS`, `storageGet/Set/Remove`, `storageGetJson/SetJson`,
fail-soft to session-only); direct `localStorage.` access outside `storage.ts` and `diagnostics.ts` is
rejected by `npm run check:structure`. Every key in the code:

- Secrets/settings: `github-token` (PAT), `openrouter-key`, `openrouter-model`, `tavily-key`,
  `openalex-key`, `evidence-email` (contact email sent with evidence queries).
- Shell/layout: `desktop.left-panel-w`, `desktop.right-panel-w`, `shell.left-collapsed`,
  `shell.right-collapsed-v2`, `shell.detail-sections` (open right-sidebar sections), `notes.segment` (Search
  vs Folders).
- Working state: `review.v1` (this-week set, snoozes, per-note review sessions), `citation-basket.v1`,
  `files.staged.v1` (staged + committed file ops and their PR/queue record), `panel-pr.v1` (last panel PR
  per note, to tell closed-unmerged from never-existed), `evidence-recent` (recent searches), `llm-by-doc`
  (per-document LLM-extraction toggle).
- Files view prefs: `files.expanded`, `files.pins`, `files.recent`, `files.sort`, `files.folders-first`,
  `files.sections`.
- Small caches: `mesh-proposals.v1`, `magic-guidelines.v2`, `guideline-sites.v1` (Tavily guideline-site
  results).
- Transient: `storage-probe` (written/read/removed by diagnostics to prove localStorage works in this
  frame).

Why here: per-device, survives reload, no server round-trip, and secrets must never leave the device. Cost:
not shared across devices — each browser pastes its own PAT/keys.

### 2. IndexedDB (this browser only, larger/structured)

- `clinical-notes-vault` (`vault-cache.ts`): `bodies` (note bodies by path+SHA for whole-vault search),
  `meta` (tree + ETag, image and file indexes), `images` (fetched vault images). Disconnecting GitHub clears
  it; bodies never go to the Worker.
- `clinical-notes-editor` (`features/editor/draft-store.ts`): `drafts`, one per note path — draft
  text/frontmatter, the snapshot it started from (base commit + blob SHAs + original text, for three-way
  merge), and pending image blobs. Separate DB so clearing the vault cache never destroys unsaved writing.
  Autosaved (500ms debounce, flushed on hide); Restore/Discard is offered, never silently overwritten.
- `clinical-notes-evidence` (`evidence/cache.ts`): `searches` (24h search cache), `seen` (per-note seen-set
  so re-checks surface only what's new), `enrichment` (OpenAlex by DOI).

All IndexedDB access fails soft: no DB means no cache, not a crash (draft save failures are named in the UI
and never block typing).

### 3. D1 + R2 (server staging, shared across devices)

D1 tables (`migrations/0001_init.sql` to `0004_recommendations.sql`, epoch-ms timestamps):

- `notes` — review state for notes the user has interacted with (slug, repo path, review/batch due,
  outcome); content still comes from GitHub and is merged client-side (`vault-merge.ts`). Legacy
  `excerpt`/`summary` columns remain in the schema but are not in the `noteOut` contract and never reach the
  client.
- `flags` — note flags pending verification. `uncertainties` — logged uncertainties. `outbox` — pending sync
  queue (`update_pr`, `files_pr`, inbox captures, search misses) waiting for GitHub; `synced_at` null =
  still pending. `sync_state` — single-row last synced/refresh timestamps.
- `watch_sources` — surveillance sources (PubMed queries, issuer registry pages; seeded Endo pilot + global
  issuers in `0002`). `evidence_inbox` — detected guideline hits, deduped by `dedupe_key`, with status and
  matched note slugs. `jobs` — surveillance job runs. `audit_log` — actor/action/entity trail.
- `documents` — ingested PDFs (title, issuer, DOI, SHA-256, `r2_key`, status). `doc_sections` — parsed
  sections (heading, page range; text itself in R2). `recommendations` — extracted recommendations with
  verbatim `quote`, page, grade, thresholds, extraction method/confidence, unique per document+kind+label.

R2 (`DOCS`): `pdf/<sha256>.pdf` originals and `sections/<docId>/all.json` (all section texts as one object —
per-section objects blew the Worker subrequest limit on large guidelines). Re-uploading the same PDF (same
SHA-256) refreshes its sections instead of duplicating the document.

Why here: the queue, review state and evidence pipeline must be the same on phone and desktop, and the cron
needs server-side state. Nothing here is the note of record.

### 4. In-memory / server-state (ephemeral)

React state in App and feature hooks (open note, mode, panels, notices, in-progress searches/edits) plus
`app/server-state.ts`: one cached `getState` response, refetched on `invalidateServerState()` (previous data
stays on screen, one retry). Module-level caches mirror localStorage for the basket and staged files so the
shell can read counts without mounting the feature. All of it is reconstructible from stores 1–3 + GitHub.

## Sync / PR model

- **Staged, then one atomic commit.** File ops stage locally (`files.staged.v1`) and overlay the tree;
  editor saves and review updates build the exact proposed note text first (diff/merge review in the UI).
  Submission is one Git Data API commit — blobs → tree on the parent → commit → ref update with `force:
  false` (`github/update-pr.ts: atomicCommitEntries`). Note text, references, frontmatter, practice-log
  entry and pending images land together or not at all. Never the base branch, never a force push.
- **Same-branch reuse.** Note edits use `panel/edit-<slug>-<date>` (legacy `panel/update-…` still
  recognised), file ops `panel/files-<date>`. An already-open PR for the note/batch is discovered from
  GitHub and reused, so follow-ups commit onto the same branch/PR across devices; a same-day branch whose PR
  creation failed is reused on retry. Committed file ops keep overlaying the tree until the PR merges.
- **Conflict handling.** Saves check the snapshot the edit started from (blob SHAs / base body). If the note
  moved underneath, nothing is submitted: `UpdateMergeNeededError` carries a three-way merge for review, or
  `UpdateConflictError` stops with a named reason; the draft/queue row is always kept. A branch that moves
  between check and ref update is rejected, not forced.
- **Offline queue.** Captures, review updates and file batches that can't reach GitHub queue as D1 `outbox`
  rows and sync on connect (`use-capture`, `use-inbox-sync`, `use-review-sync`, `use-files-sync`), then
  `markSynced`. The Pending tray lists staged ops, drafts, basket and queued rows in one place.
- **Inbox** uncertainties are GitHub Issues (labels, comments, close/reopen via `github/inbox.ts`), not D1
  rows; D1 only queues captures until they can be opened as issues.

## Evidence pipeline

Two halves: finding evidence for a note (client, deterministic), and watching for new guidelines (server +
client).

1. **Search** (`evidence/` + `features/evidence/`): concepts from the note → editable query → lanes (PubMed
   per evidence type, Europe PMC, MAGICapp, Tavily guideline sites, OpenAlex enrichment, landmark registry)
   → dedupe, region-hierarchy ranking (HK > Global > UK/US > AUS > EU), concept-match scoring, auto-widen
   ladder when too narrow, 24h cache + seen-set diff. Only search terms leave the device, browser-direct.
2. **Surveillance** (`src/surveillance.ts`, weekly cron or `runSurveillanceNow`): PubMed queries (last 8
   days) and issuer page hash checks over `watch_sources`; hits deduped into `evidence_inbox`; run recorded
   in `jobs` + `audit_log`. No PAT, no patient data — public endpoints only.
3. **Ingestion**: user uploads a PDF (or fetches a URL browser-direct; paywalls are never bypassed). Parsing
   is client-side (pdf.js lazy chunk, `pdf-parse.ts` + `sectioning.ts`: headings, page anchors, running-head
   removal), then `POST /api/documents` stores the PDF + section text in R2 and rows in
   `documents`/`doc_sections` (50MB cap, SHA-256 dedupe). The inbox item is marked `ingested`.
4. **Extraction** (`features/evidence/extraction.ts`): deterministic first (labelled Recommendation /
   Practice Point statements with grades); optional LLM assist (OpenRouter BYOK, per-document toggle)
   structures population/thresholds or extracts from unstructured guidelines. **Quote gate:** every row's
   quote must string-match the source text (normalised) or the row is rejected and counted — deterministic
   and LLM rows alike. Accepted rows save via `saveRecommendations` to `recommendations` with quote, page
   and confidence for review in the documents panel. Nothing auto-edits a note.

## Routing / lazy chunks

Hand-rolled routing (`app/routing.ts`, no router library): the URL mirrors mode + the one open note —
`/review[/:slug]`, `/notes[/:slug]` (default; `/` and unknown paths redirect here), `/evidence[/:slug]`,
`/inbox[/:slug]`, `/settings`. Deep links and back/forward work via `pushState`/`popstate`.

Heavy surfaces load on first use and stay mounted after (`app/lazy-screens.tsx`): Evidence home/view, Files,
Review, Inbox, capture, basket, Copilot, Settings, update editor, merge review; MDXEditor loads on first
Edit (preloaded on intent) and pdf.js on first PDF ingest. Per-feature CSS is imported by the lazy
component, so it ships in that chunk, not the initial load; `theme.css` holds tokens/shell/shared rules. The
Worker 404s missing `/assets/*` chunks instead of SPA-falling-back, so a stale tab after redeploy gets a
reload prompt, not a stuck spinner.

## Build / deploy

- npm (`packageManager: npm@10.9.2`). Vite 8 + React plugin + Tailwind v4 (`vite.config.ts`: root
  `client/`, out `dist/`, code-split). Tailwind is effectively preflight + safe-area; styling is semantic
  classes in `styles/*.css` (imported via `theme.css`) and per-feature CSS.
- CI & deploy: PRs run `.github/workflows/ci.yml` (`npm ci` → `typecheck` → `check:structure` → `test` →
  `build`). Pushes to `main` run `.github/workflows/deploy.yml` (same checks, then remote D1 migrations and
  `wrangler deploy`), or `npm run deploy` by hand.
- Preview first: `npm run dev` (runs `tsx server.ts` on port 3000 with Vite middleware and `D1Shim`), check
  light/dark at phone width before opening a PR. Editor harness: `/preview.html` (`client/preview.html` +
  `preview-main.tsx`, sample note, no GitHub needed) — dev-only, excluded from the production build.
  Worker + local D1: `npm run db:migrate:local`, then `npm run build && npx wrangler dev`.
- Agent pushes use snapshot `push-files`: UTF-8 text only, no deletions/binary/history, ≤2,000 files / 16MiB
  per push, one batched push per PR. Deleted files and workflow changes may need the user's own commit (App
  lacks Workflows permission).

## Testing

`npm run typecheck` (client, worker, and server tsconfigs, strict), `npm run check:structure`
(`scripts/check-structure.mjs`: zero circular deps, no direct `localStorage` leaks, no client→server or
lower→higher layer imports), and `npm test` (`vitest run client/src && vitest run --root . tests`): 394
tests across 45 files — 43 client suites (381 tests: files ops/links/trash, editor
reconcile/merge/properties/wikilink, github PR paths, evidence extraction/sectioning, routing, shell) plus
2 Worker/surveillance suites (13 tests) over `D1Shim`. `scripts/measure-extraction.ts` regression-measures
extraction against a real guideline PDF. UI changes also need the preview check above; tests alone don't
prove the deployed page.

## Known gaps

- **Cloudflare Access gate is not configured**: `[vars]` `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` are commented out
  in `wrangler.toml`, so `/api/*` is open to anyone who knows the URL (review state + queue readable; the
  vault still needs the PAT). `src/access.ts` verifies the Access JWT once configured; `GET /api/health`
  reports `"accessGate": true`. User's step — see README "Lock it down".
- **Seeded D1 rows**: rows from the removed seed notes still sit server-side in `notes` (outcomes
  preserved). The `noteOut` contract excludes `excerpt`/`summary`, so no seed content reaches the client; a
  one-off purge migration is optional hygiene, not done.
- Two editing paths (MDX editor + review `update-editor.tsx`) and thin test coverage on inbox sync / review
  UI state remain, per the 2026-12-19 audit.
