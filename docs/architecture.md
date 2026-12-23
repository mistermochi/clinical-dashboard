# Architecture and State Map

How **Clinical Notes** is structured, where every piece of state lives, and the conventions that guide future development. Written against the current codebase after the structural refactors (Express single runtime, per-domain shell slices, centralized effective-vault selector, unified MDXEditor `NoteEditor`, direct submodule imports, and unified shadcn/ui overlay and view restyling). When this document and the code disagree, the code wins — update this doc in the same PR.

## System overview

Three boundaries, one direction of truth:

1. **GitHub vault (`mistermochi/Obsidian`) is the source of truth for note content.** Constants live in `client/src/github/base.ts`: clinical notes live under `clinical/` (`GH_CLINICAL_DIR`), with `clinical/condition/endo` (`GH_NOTES_DIR`) as the pilot specialty. The panel never writes to the base branch and never force-pushes — every edit, review update, and file batch opens or updates a pull request for user review. There are no hardcoded seed notes or summaries in the client.
2. **Express server (`server.ts` + `src/`) holds staging state, never notes of record.** One single runtime handles both local development (Vite middleware with HMR/WebSockets disabled) and production (`dist/` static assets with SPA fallback that returns `404` for missing `/assets/*` chunks). Endpoints:
   - `GET /api/health` — public liveness + `"accessGate": boolean`
   - `POST /api/actions/<name>` — 19 zod-validated actions (`shared/actions.ts`, handlers split across `src/actions/{state,review,outbox,evidence,documents}.ts` and dispatched by `src/actions.ts`; client imports types type-only so zod never ships to the browser)
   - `POST /api/documents` — multipart PDF + pre-parsed section ingest (50 MB cap, SHA-256 deduplication)
   - `GET /api/documents/:id/sections` — parsed section retrieval
   - Database: SQLite via `better-sqlite3` behind `DbLike` / `D1Shim` (`src/db-shim.ts`). Set `DATABASE_PATH` to persist to disk; defaults to `:memory:`. Migrations are loaded dynamically in sorted order from `migrations/` and tracked in `_migrations` by `applyMigrations()`.
   - Document blobs: `DocumentBlobStore` interface (`src/server-core.ts`), currently implemented by `createMemoryBlobStore()` in `server.ts`.
3. **Secrets live in the browser only.** GitHub PAT, OpenRouter Copilot key, and optional Tavily / OpenAlex keys are stored in this device's `localStorage` and sent only to their respective APIs (`api.github.com`, `openrouter.ai`, PubMed, Europe PMC, Crossref, MAGICapp, etc.). Nothing proxies through the server.

## Runtime & build architecture

| Aspect | Detail |
| --- | --- |
| Package manager & Node | `npm@10.9.2`, Node 24 in CI |
| Dev server | `npm run dev` → `tsx server.ts` on `0.0.0.0:3000` with Vite middleware (`hmr: false`, `ws: false`, plus `/@vite/client` patch disabling Vite 8's unconditional WebSocket connect) |
| Production build | `npm run build` → Vite 8 builds `client/` into `dist/` (Tailwind CSS v4, code-split, no sourcemaps) |
| Production start | `NODE_ENV=production npm start` → `tsx server.ts` serves `dist/` and `/api/*` |
| Editor dev harness | `/preview.html` (`client/preview.html` + `client/src/preview-main.tsx`), dev-only, excluded from `dist/` |
| Typechecking | `tsconfig.client.json` (strict React/Vite client) and `tsconfig.server.json` (`server.ts`, `src/**/*`, `shared/**/*`, `tests/**/*`, `scripts/**/*`) |
| Testing | `npm test` runs `vitest run client/src` (46 suites, 406 tests) and `vitest run --root . tests` (2 suites, 13 tests) for 48 suites and 419 tests in total |

`server.ts` exports `createApiApp()`, `createMemoryBlobStore()`, and `attachStaticFallback()` so tests mount the real Express router over an ephemeral loopback port without spawning a subprocess.

## Frontend architecture

### 1. Per-domain shell slices (replacing the monolithic `ShellState`)

`client/src/App.tsx` composes the shell hooks and builds seven independently `useMemo`-ized domain slices defined in `client/src/app/shell-state.ts`:

- `VaultSlice` — `vault`, `effective`, `stateQuery`, `state`, `disconnect`
- `ReviewSlice` — `review`, `reviewSync`, `queueEntries`, `batches`, `batchIdx`, `setBatchIdx`, `reviewComplete`, `advanceStudy`, `advanceAfterEditor`
- `InboxSlice` — `inbox`, `submitCapture`, `appendCapture`, `submitSearchMiss`, `inboxDetail`, `openInboxDetail`, `closeInboxDetail`
- `PendingSlice` — `filesSync`, `basket`, `pendingCount`, `pendingModel`, `pendingDrafts`, `pendingUpdatePaths`, `handlePendingAction`, `handlePendingDiscard`, `openDraftFromTray`
- `NavSlice` — `mode`, `lastMainMode`, `topEntry`, `topNote`, `canGoBack`, `notesSegment`, `chooseNotesSegment`, `setNotesSegment`, `revealPath`, `setRevealPath`, `filesIntent`, `setFilesIntent`, `setExtraNote`, `goMode`, `goNotes`, `setMode`, `setLastMainMode`, `selectNote`, `handleOpenNote`, `openEditor`, `closeNote`, `backNote`
- `OverlaysSlice` — `notice`, `setNotice`, `captureSource`, `setCaptureSource`, `editorNote`, `setEditorNote`, `mergeSheetOpen`, `setMergeSheetOpen`, `quickAddMenu`, `setQuickAddMenu`, `statusSheetOpen`, `setStatusSheetOpen`, `pendingTrayOpen`, `setPendingTrayOpen`, `basketSheetOpen`, `setBasketSheetOpen`, `quickAdd`, `setQuickAdd`, `notesVisited`, `foldersVisited`, `evidenceVisited`, `studyVisited`, `inboxVisited`
- `CopilotSlice` — `copilot`, `insertCopilotText`

Every shell component (`ShellAlerts`, `ShellHeader`, `ShellStatusBar`, `ShellOverlays`, `LeftPanel`, `MainPane`, `RightSidebar`) is wrapped in `React.memo` and accepts only the narrow props or slices it actually reads. That keeps unrelated updates (such as notices or sheet toggles) from invalidating downstream panes and allows unit tests (`shell-alerts.test.tsx`, `shell-chrome.test.tsx`) to pass typed props directly with zero casts.

### 2. Centralized effective-vault selector (`client/src/app/effective-vault.ts`)

Instead of scattering overlay assembly across `App.tsx`, `use-files-sync.ts`, and helper files, data flows in one direction:

```
useVaultConnection() + useStagedFiles() + extraNote
        │
        ▼
useEffectiveVault()   (client/src/app/effective-vault.ts)
  ├── fallbackFiles, baseFiles
  ├── allOps, overlayFiles, trashedPaths
  ├── visibleNotes        (non-trashed notes for review queue & batches)
  ├── searchableNotes     (notes overlaid with staged & committed ops via vault-merge.ts)
  ├── scanBodies          (raw loaded bodies for link scanning)
  ├── citable             (notes + best available body text for Evidence cited sources)
  ├── stagedContentAt()   (O(1) Map lookup over overlayFiles)
  └── resolveTopNote()    (active note with staged/cached overlay for extra notes)
        │
        ▼
useFilesSync(), scoreQueue(), studyBatches(), LeftPanel, MainPane, RightSidebar
```

`useStagedFiles()` (`client/src/features/files/staged.ts`) is mounted once in `App.tsx` and synced across tabs via a custom window event and the `storage` event. `useFilesSync()` (`client/src/app/use-files-sync.ts`) receives `staged` and `effective` and focuses solely on PR submission, link-plan drift checks, outbox syncing, and merge detection.

### 3. Unified MDXEditor note editor and reader symmetry

All note editing paths converge on one lazy-loaded component (`NoteEditor` in `client/src/app/lazy-screens.tsx`) backed by `MarkdownEditor` / `mdx-editor.tsx`:

- **Single unified header slot**: Note editing mounts its controls directly into the persistent `ShellHeader` via the `editorHeaderSlot` portal (`title`, status pill, `Cancel`, and `Done` buttons). This completely eliminates redundant double header bars on both desktop and mobile viewports.
- **Reader and editor column symmetry**: The editor's writing area is centered and constrained to match the reading view width, flanked by a flat hairline toolbar and a responsive Properties toggle drawer (`SlidersHorizontal`) on mobile.
- **Staged path** (when `stagedContent !== null`): renders `StagedNoteEditor` with the unified header controls, discard confirmation, `PropertiesEditor`, and `MarkdownEditor` (MDXEditor). Saves straight back into `files.staged.v1`.
- **Live / review path** (when `stagedContent === null`): renders `LiveNoteEditor` using `useEditorSession()` (IndexedDB drafts, snapshot SHAs, PR branch reuse, closed-PR restore), `PropertiesEditor`, `PendingImagesBar`, `MarkdownEditor` (MDXEditor), `DiffReview`, and lazy `MergeReview`. Plain edits show only the diff; review-context edits (or edits with basket items) reveal outcomes, basket references, practice-change log preview, and date updates.
- **Restructured note reading view** (`client/src/features/note/note-page.tsx`, `note-details.tsx`): Features an unboxed metadata header, overdue & open gaps indicators, inline action bar with touch-friendly icon buttons on mobile, collapsible Open Gaps section, and a 3-tab `NoteDetails` panel (Properties, References, Linked / Outlines).

The legacy separate `features/review/update-editor.tsx` and `features/files/staged-inline-editor.tsx` components have been removed.

### 4. Direct module imports (no barrel shims)

Consumers import directly from submodules under:

- `client/src/github/*`: `base`, `token`, `errors`, `transport`, `frontmatter`, `diagnostics`, `vault`, `inbox`, `panel-prs`, `update-pr`, `files-pr`.
- `client/src/evidence/*`: `types`, `concepts`, `query`, `region`, `ranking`, `pubmed`, `proposals`, `openalex`, `magic`, `guideline-sites`, `citations`, `cache`, `search`, `europepmc`, `transport`, `text`, `data/landmarks`.

The old `client/src/github.ts` and `client/src/evidence.ts` re-export shims were removed so imports reflect the actual dependency graph. (`client/src/markdown.tsx` remains the read-only markdown renderer entrypoint over `markdown/{prepare,shared,inline,blocks}` — kept intentionally separate from MDXEditor.)

### 5. Cohesive shadcn/ui foundation and modernized overlays

All modals, sheets, drawers, tabs, and action popups across the shell share a common design system based on shadcn/ui primitives (`client/src/components/ui/` backed by Radix UI and Tailwind CSS tokens):

- **Status popup & Quick Add** (`client/src/app/overlays.tsx`): Built with shadcn components (`Sheet variant="menu"`, `ShadcnBadge`, repository/branch indicators, direct pending changes shortcut button, animated refresh states, and clean card action rows). Legacy custom `.status-sheet-state`, `.quick-add-menu`, and `.quick-add-option` CSS classes were pruned.
- **Inbox & Inbox Detail** (`client/src/features/inbox/`): Redesigned with shadcn `Dialog`, `Sheet`, `Tabs`, `ShadcnBadge`, and `Separator`.
- **Settings Panel** (`client/src/features/settings/`): Redesigned with shadcn tabs, cards, and accessible form controls.

## Module map

- `client/src/app/`
  - Shell & slices: `shell-state.ts`, `shell-chrome.tsx`, `shell-alerts.tsx`, `left-panel.tsx`, `main-pane.tsx`, `right-sidebar.tsx`, `overlays.tsx`, `lazy-screens.tsx`, `desktop-panel.ts`, `helpers.tsx`, `types.ts`
  - Vault & state: `effective-vault.ts`, `vault-merge.ts`, `server-state.ts` (single `getState` cache + `invalidateServerState()`)
  - Routing & coordination hooks: `routing.ts`, `use-route-sync.ts`, `use-scroll-sync.ts`, `use-note-stack.ts`, `use-shell-panels.ts`, `use-shell-overlays.ts`, `use-app-keyboard.ts`
  - Domain sync hooks: `use-vault-connection.ts`, `use-files-sync.ts`, `use-review-sync.ts`, `use-inbox-sync.ts`, `use-capture.ts`, `use-pending-tray.ts`
- `client/src/features/` (CSS co-located beside components and loaded inside lazy chunks):
  - `capture/` — quick-add / share-target source capture & cited-source helpers
  - `copilot/` — OpenRouter BYOK live-edit assistant (visible context, draft-only inserts)
  - `editor/` — unified `note-editor.tsx`, `mdx-editor.tsx`, `markdown-editor.tsx`, `use-editor-session.ts`, `properties*.ts(x)`, `reconcile.ts`, `merge.ts`, `merge-review.tsx`, `diff-review.tsx`, `diff-model.ts`, `draft-store.ts`, `image-pipeline.ts`, `pr-record.ts`, `completion.ts`, `wikilink*.ts(x)`, `footnote-node.tsx`, `math-node.tsx`, `preload.ts`
  - `evidence/` — Evidence home/view, citation basket (`basket.tsx`, `basket-store.ts`, `constants.ts`), evidence inbox, documents panel, PDF parse (`pdf-parse.ts`, lazy pdf.js), sectioning, extraction
  - `files/` — folder tree, staged file ops (`ops.ts`, `staged.ts`, `tree.ts`, `links.ts`, `trash.ts`, `bulk.ts`), op/bulk/trash sheets, preview
  - `inbox/` — uncertainty inbox over GitHub Issues + capture form + queued offline rows
  - `lookup/` — whole-vault note search and ranking
  - `note/` — reading view (`note-page.tsx`), sidebar/details (`note-details.tsx`, `note-sidebar.tsx`), related notes, flag banner, original body
  - `notes/` — `notes-browser.tsx` combining Notes > Search and Notes > Folders tabs
  - `pending/` — unified Pending tray model across staged ops, drafts, basket, and outbox rows
  - `review/` — queue scoring, this-week review state (`review-state.ts`), `review-home.tsx`, `editor-context.ts`, `queued-update.ts`, `update-preview.ts`
  - `settings/` — GitHub connection panel (+ Copilot/evidence API key fields)
  - `study/` — study batch grouping inside Review
- `client/src/lib/` — pure lower-layer helpers (no imports from `app/` or `features/`): `text.ts`, `note-links.ts`, `openrouter.ts`, `utils.ts`
- `client/src/ui/` — `app-shell.tsx`, `primitives.tsx`, `icons.tsx`, `modal-trap.ts`, `select.tsx`, `settings-fields.tsx`, `sheet.tsx`, `error-boundary.tsx`
- `client/src/components/ui/` — Radix-based UI primitives (`badge`, `button`, `collapsible`, `dialog`, `dropdown-menu`, `file-tree`, `input`, `select`, `separator`, `sheet`, `tabs`, `textarea`)
- `client/src/styles/` + `client/src/theme.css` — ordered CSS layers (`tokens`, `markdown`, `shell`, `editor-review`, `redesign`, `shadcn-overrides`)
- Server (`server.ts` + `src/`): `access.ts`, `actions.ts`, `actions/{shared,state,review,outbox,evidence,documents}.ts`, `db-shim.ts`, `server-core.ts`, `surveillance.ts`

## State map: four stores

Rule of thumb: **note content → GitHub**; **cross-device staging → SQLite**; **device working state → `localStorage` / IndexedDB**; **ephemeral UI → React memory**. The service worker (`client/public/sw.js`) caches shell assets only — `/api/*` and cross-origin calls are never cached.

### 1. `localStorage` (`clinical-notes.*`, device-local)

All access goes through `client/src/storage.ts` (enforced by `npm run check:structure`; only `storage.ts` and `github/diagnostics.ts` are allowlisted). Key registry in `STORAGE_KEYS`:

- Secrets & settings: `github-token`, `openrouter-key`, `openrouter-model`, `tavily-key`, `openalex-key`, `evidence-email`
- Shell & layout: `desktop.left-panel-w`, `desktop.right-panel-w`, `shell.left-collapsed`, `shell.right-collapsed-v2`, `shell.detail-sections`, `notes.segment`
- Working state: `review.v1`, `citation-basket.v1`, `files.staged.v1`, `panel-pr.v1`, `evidence-recent`, `llm-by-doc`
- Files prefs: `files.expanded`, `files.pins`, `files.recent`, `files.sort`, `files.folders-first`, `files.sections`
- Small caches: `mesh-proposals.v1`, `magic-guidelines.v2`, `guideline-sites.v1`
- Transient probe: `storage-probe`

### 2. IndexedDB (device-local, structured/large)

- `clinical-notes-vault` (`vault-cache.ts`): `bodies`, `meta` (tree + ETag, image/file indexes), `images`. Cleared on Disconnect.
- `clinical-notes-editor` (`features/editor/draft-store.ts`): `drafts` per note path (text, frontmatter, snapshot base, pending image blobs). Separate DB so clearing vault cache never destroys unsaved edits. Autosaves with 500 ms debounce and flushes on `visibilitychange` / `pagehide`.
- `clinical-notes-evidence` (`evidence/cache.ts`): `searches` (24 h TTL), `seen` (per-note diffing), `enrichment` (OpenAlex by DOI).

All IndexedDB access fails soft; draft write failures surface a warning banner and never block typing.

### 3. Server SQLite + blob store (`migrations/`)

Migrations (`0001_init.sql` to `0004_recommendations.sql`, epoch-ms timestamps):

- `notes` — review state for interacted notes (slug, repo path, review/batch due, outcome). Legacy `excerpt`/`summary` columns are excluded from the `noteOut` contract.
- `flags`, `uncertainties`, `outbox`, `sync_state` — note verification flags, logged uncertainties, offline sync queue (`update_pr`, `files_pr`, inbox captures, search misses), and sync timestamps.
- `watch_sources`, `evidence_inbox`, `jobs`, `audit_log` — guideline surveillance sources, deduped hits, run history, and audit trail.
- `documents`, `doc_sections`, `recommendations` — ingested guideline PDFs, section metadata (text lives in `DocumentBlobStore`), and quote-gated extracted recommendations.
- `_migrations` — created by `applyMigrations()` in `src/db-shim.ts` to record applied SQL files idempotently.

Server actions (`shared/actions.ts`, 19 total): `getState`, `recordOutcome`, `logUncertainty`, `queueInboxCapture`, `queueUpdatePr`, `queueFilesPr`, `remapPendingPath`, `decideFlag`, `logSearchMiss`, `clearBatchOutcomes`, `markSynced`, `discardPending`, `listEvidenceInbox`, `decideEvidenceInbox`, `listDocuments`, `getDocument`, `listRecommendations`, `saveRecommendations`, `runSurveillanceNow`.

### 4. In-memory / transient state

React state inside feature hooks and `App.tsx`, plus `app/server-state.ts` (one cached `getState` response refetched on `invalidateServerState()`). Everything here is reconstructible from stores 1–3 and GitHub.

## Sync, PR, and conflict model

- **Atomic commits, never `main`**: File ops stage locally (`files.staged.v1`) and overlay via `useEffectiveVault()`. Note edits and file batches submit as one Git Data API commit (`github/update-pr.ts`, `github/files-pr.ts`): blobs → tree → commit → ref update with `force: false`.
- **Same-branch reuse**: Note edits target `panel/edit-<slug>-<date>` (legacy `panel/update-…` still recognised); file batches target `panel/files-<date>`. Open PRs are discovered and reused across devices.
- **Three-way merge & conflict safety**: If the base note moved on GitHub after editing began, `UpdateMergeNeededError` opens `MergeReview` (`node-diff3` line-level merge + field-by-field frontmatter merge). Nothing is silently overwritten.
- **Offline queue**: Failed or offline captures, review updates, and file batches queue in SQLite `outbox` and sync on reconnect through `use-capture`, `use-inbox-sync`, `use-review-sync`, and `use-files-sync`.
- **Inbox**: Uncertainties are GitHub Issues managed via `client/src/github/inbox.ts`; SQLite only holds unsynced offline captures.

## Evidence pipeline

1. **Client search** (`client/src/evidence/*` + `features/evidence/`): concept extraction → editable query → PubMed, Europe PMC, MAGICapp, Tavily guideline-site lane, OpenAlex enrichment, and landmark registry → dedupe, region ranking (HK > Global > UK/US > AUS > EU), auto-widen ladder, 24 h cache + seen-set diff.
2. **Surveillance** (`src/surveillance.ts`, triggered via `runSurveillanceNow` action): PubMed queries and issuer page hash checks over `watch_sources`, deduped into `evidence_inbox` with `jobs` and `audit_log` records.
3. **PDF ingestion**: Client-side parsing with lazy pdf.js (`pdf-parse.ts` + `sectioning.ts`), uploaded via `POST /api/documents` (50 MB cap, SHA-256 deduplication; re-uploading refreshes sections).
4. **Recommendation extraction** (`features/evidence/extraction.ts`): deterministic extraction first, optional OpenRouter BYOK assist per document. **Quote gate:** every extracted row must string-match the normalised source text or it is rejected and counted. Nothing auto-edits a note.

## Routing & lazy loading

Hand-rolled history routing (`client/src/app/routing.ts`, `use-route-sync.ts`, `use-scroll-sync.ts`, `use-note-stack.ts`) mirrors mode and open note:

- `/review[/:slug]`
- `/notes[/:slug]` (default; `/` and unknown paths redirect here)
- `/evidence[/:slug]`
- `/inbox[/:slug]`
- `/settings`

Heavy surfaces load lazily and stay mounted after first visit (`client/src/app/lazy-screens.tsx`): `EvidenceHome`, `EvidenceView`, `Files`, `NoteEditor` (MDXEditor loads inside it on edit / intent preload), `CaptureSheet`, `MergeReview`, `BasketPanel`, `CopilotPanel`, `GithubPanel`, `ReviewHome`, `Inbox`, `InboxDetailPage`, `CaptureForm`. Per-feature CSS loads inside the corresponding lazy chunk.

## Structural guardrails & testing

Run `npm run check:structure` (`scripts/check-structure.mjs`) to verify all 187 source files have:

1. Zero circular dependencies across `client/src`, `src`, and `shared`.
2. Zero direct `localStorage.` calls outside `client/src/storage.ts` and `client/src/github/diagnostics.ts`.
3. Zero client imports reaching into server modules (`src/` or `server.ts`).
4. Zero lower-layer (`client/src/lib/`, `client/src/evidence/`) imports from higher layers (`client/src/app/`, `client/src/features/`).

Tests (`npm test`):

- **Client** (`vitest run client/src`): 46 files, 406 tests covering shell components, routing, note stack, effective-vault/files ops/links/trash/bulk, editor reconcile/merge/properties/wikilink/inline-edit, GitHub PR/diagnostics/batch paths, capture, copilot, pending tray, evidence extraction/sectioning, note details, inbox, and settings panels.
- **Server** (`vitest run --root . tests`): 2 files, 13 tests covering `applyMigrations()` idempotency, all action handlers, Express HTTP routing, missing `/assets/*` 404 fallback, Access JWT gate rejection, and surveillance deduplication.
- **Total**: 48 test files, 419 tests passing.

## Known gaps & future work

- **Deployment pipeline**: Both `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` run the Node 24 verification and build pipeline (`npm ci` → `npm run typecheck` → `npm run check:structure` → `npm test` → `npm run build`). `deploy.yml` then applies D1 migrations and deploys the Cloudflare Worker (`src/index.ts` + `wrangler.toml`, D1 `DB`, R2 `DOCS`, static `dist/` assets) that serves clinical-dashboard.mochitravels.workers.dev. The Express runtime (`server.ts`) remains for local/AI Studio use and shares `src/server-core.ts` with the Worker; removing the Worker entry or the workflow deploy steps silently freezes the live site on the last deployed build.
- **In-memory document blobs & default `:memory:` SQLite**: `server.ts` stores uploaded PDF/section blobs in memory (`createMemoryBlobStore()`), and SQLite defaults to `:memory:` when `DATABASE_PATH` is unset. Add a persistent `DocumentBlobStore` (disk or object storage) if ingested PDFs must survive restarts, and set `DATABASE_PATH` in production.
- **Scheduled surveillance**: the Worker's cron trigger (`0 1 * * 1`, weekly Mon 09:00 HKT) runs surveillance in production; Express has no scheduler, where it runs on demand via the `runSurveillanceNow` action.
- **Cloudflare Access is optional/unconfigured by default**: Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in production to lock down `/api/*`.
- **Minor layering inversion remaining**: `client/src/github/update-pr.ts` imports `applyFrontmatterOverrides` and types (`FrontmatterOverrides`, `MergeContext`) from `client/src/features/editor/merge.ts`. Extract those shared merge primitives into `client/src/lib/` and add `client/src/github/` to `check-structure.mjs`'s lower-layer rule to make the layering completely strict.
- **Hand-rolled routing coordination**: `use-route-sync.ts`, `use-scroll-sync.ts`, `use-note-stack.ts`, and `routing.ts` continue to coordinate history/scroll/stack state manually; migrating to a standard router or tightening `advanceStudy` state updates is a worthwhile future cleanup.
