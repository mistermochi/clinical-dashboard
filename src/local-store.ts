/**
 * In-memory replacement for Cloudflare D1 + R2 so the panel runs on Node.js
 * in AI Studio without external database bindings.
 *
 * Implements the exact contract in `shared/actions.ts` plus document/section
 * storage for `/api/documents`. Data is ephemeral and resets on restart.
 */
import crypto from "node:crypto";
import {
  actionSchemas,
  type ActionName,
  type ActionRequest,
  type ActionResponse,
} from "../shared/actions";

interface NoteRecord {
  id: number;
  slug: string;
  title: string;
  specialty: string;
  volatility: string;
  depth: string;
  status: string;
  review_due: string;
  batch_due: string;
  evidence_last_checked: string | null;
  evidence_sources: string[];
  keywords: string;
  aliases: string[];
  repo_path: string;
  outcome: string | null;
  outcome_at: number | null;
  updated_at: number;
}

interface FlagRecord {
  id: number;
  note_id: number;
  reason: string;
  source: string;
  flagged_on: string;
  status: string;
  decided_at: number | null;
}

interface UncertaintyRecord {
  id: number;
  note_id: number | null;
  kind: string;
  text: string;
  created_at: number;
}

interface OutboxRecord {
  id: number;
  kind: string;
  note_id: number | null;
  note_slug: string;
  note_title: string;
  detail: Record<string, unknown>;
  created_at: number;
  synced_at: number | null;
}

interface WatchSource {
  id: number;
  kind: string;
  label: string;
  url_or_query: string;
  hierarchy_tier: string;
  last_checked_at: number | null;
  last_seen_hash: string | null;
}

interface EvidenceInboxRecord {
  id: number;
  source_id: number | null;
  title: string;
  url: string;
  doi: string | null;
  published_at: string | null;
  detected_at: number;
  dedupe_key: string;
  status: string;
}

export interface ParsedSection {
  heading: string;
  pageStart: number;
  pageEnd: number;
  text: string;
}

interface DocumentRecord {
  id: number;
  inbox_id: number | null;
  title: string;
  issuer: string | null;
  year: number | null;
  doi: string | null;
  source_url: string | null;
  sha256: string;
  page_count: number;
  status: string;
  failure: string | null;
  created_at: number;
  sections: ParsedSection[];
}

interface RecommendationRecord {
  id: number;
  document_id: number;
  kind: string;
  label: string;
  chapter: string | null;
  statement: string;
  grade: string | null;
  population: string | null;
  thresholds: {
    marker: string;
    op: string;
    value: number;
    unit: string;
    context?: string;
  }[];
  quote: string;
  page: number;
  section_heading: string | null;
  extraction_method: string;
  confidence: string;
}

let nextUncertaintyId = 1;
let nextOutboxId = 1;
let nextInboxId = 1;
let nextDocId = 1;
let nextRecId = 1;

const notes: NoteRecord[] = [];
const flags: FlagRecord[] = [];
const uncertainties: UncertaintyRecord[] = [];
const outbox: OutboxRecord[] = [];
const evidenceInbox: EvidenceInboxRecord[] = [];
const documents: DocumentRecord[] = [];
const recommendations: RecommendationRecord[] = [];

const syncState: { last_synced_at: number | null; last_refresh_at: number | null } = {
  last_synced_at: null,
  last_refresh_at: null,
};

// Seeded watch sources from migrations/0002_evidence.sql
const watchSources: WatchSource[] = [
  { id: 1, kind: "pubmed-query", label: "Diabetes guidelines", url_or_query: "(diabetes mellitus) AND (guideline[pt] OR consensus[pt])", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 2, kind: "pubmed-query", label: "Thyroid guidelines", url_or_query: "(thyroid diseases) AND (guideline[pt] OR consensus[pt])", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 3, kind: "pubmed-query", label: "Osteoporosis guidelines", url_or_query: "osteoporosis AND (guideline[pt] OR consensus[pt])", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 4, kind: "pubmed-query", label: "Obesity guidelines", url_or_query: "obesity AND (guideline[pt] OR consensus[pt])", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 5, kind: "pubmed-query", label: "Adrenal guidelines", url_or_query: "adrenal insufficiency AND (guideline[pt] OR consensus[pt])", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 6, kind: "pubmed-query", label: "CKD anemia guidelines", url_or_query: "(anemia AND chronic kidney disease) AND (guideline[pt] OR consensus[pt])", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 7, kind: "registry", label: "KDIGO", url_or_query: "https://kdigo.org/guidelines/", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
  { id: 8, kind: "registry", label: "NICE", url_or_query: "https://www.nice.org.uk/guidance", hierarchy_tier: "uk-us", last_checked_at: null, last_seen_hash: null },
  { id: 9, kind: "registry", label: "RACGP", url_or_query: "https://www.racgp.org.au/clinical-resources/clinical-guidelines", hierarchy_tier: "aus", last_checked_at: null, last_seen_hash: null },
  { id: 10, kind: "registry", label: "MAGICapp", url_or_query: "https://app.magicapp.org/", hierarchy_tier: "global", last_checked_at: null, last_seen_hash: null },
];

const iso = (ms: number | null): string | null =>
  ms == null ? null : new Date(ms).toISOString();

function addMonths(dateStr: string, months: number): string {
  const [y = 2027, m = 1, d = 1] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}

const today = (): string => new Date().toISOString().slice(0, 10);

function getNote(noteId: number): NoteRecord {
  const note = notes.find((n) => n.id === noteId);
  if (!note) throw new Error("Note not found. Reload and try again.");
  return note;
}

function insertOutbox(row: {
  kind: string;
  noteId: number | null;
  noteSlug: string;
  noteTitle: string;
  detail: Record<string, unknown>;
  createdAt: number;
}): number {
  const id = nextOutboxId++;
  outbox.push({
    id,
    kind: row.kind,
    note_id: row.noteId,
    note_slug: row.noteSlug,
    note_title: row.noteTitle,
    detail: structuredClone(row.detail),
    created_at: row.createdAt,
    synced_at: null,
  });
  return id;
}

function sha256Hex(input: Buffer | string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function normaliseTitle(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function dedupeKey(
  hit: { title: string; doi: string | null; publishedAt: string | null },
  issuer = "",
): string {
  const base = hit.doi
    ? `doi:${hit.doi.toLowerCase().trim()}`
    : `title:${normaliseTitle(hit.title)}|${issuer.toLowerCase()}|${(hit.publishedAt ?? "").slice(0, 4)}`;
  return sha256Hex(base);
}

function parseEsummary(json: unknown): {
  title: string;
  url: string;
  doi: string | null;
  publishedAt: string | null;
}[] {
  const result = (json as { result?: Record<string, unknown> })?.result;
  if (!result) return [];
  const uids = (result.uids as string[] | undefined) ?? [];
  return uids.flatMap((uid) => {
    const r = result[uid] as
      | {
          title?: string;
          pubdate?: string;
          articleids?: { idtype: string; value: string }[];
        }
      | undefined;
    if (!r?.title) return [];
    const doi = r.articleids?.find((a) => a.idtype === "doi")?.value ?? null;
    return [
      {
        title: r.title.replace(/\.$/, ""),
        url: `https://pubmed.ncbi.nlm.nih.gov/${uid}/`,
        doi,
        publishedAt: r.pubdate ?? null,
      },
    ];
  });
}

async function runSurveillance(): Promise<{
  checked: number;
  added: number;
  errors: string[];
}> {
  const now = Date.now();
  let added = 0;
  const errors: string[] = [];
  for (const s of watchSources) {
    try {
      let hits: {
        title: string;
        url: string;
        doi: string | null;
        publishedAt: string | null;
      }[] = [];
      if (s.kind === "pubmed-query") {
        const since = new Date(now - 8 * 864e5)
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", "/");
        const term = `${s.url_or_query} AND ${since}[dp]`;
        const searchRes = await fetch(
          `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=20&term=${encodeURIComponent(term)}`,
        );
        const search = (await searchRes.json()) as {
          esearchresult?: { idlist?: string[] };
        };
        const ids = search.esearchresult?.idlist ?? [];
        if (ids.length) {
          const sumRes = await fetch(
            `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}`,
          );
          hits = parseEsummary(await sumRes.json());
        }
      } else {
        const text = await (await fetch(s.url_or_query)).text();
        const hash = sha256Hex(text);
        if (s.last_seen_hash && s.last_seen_hash !== hash) {
          hits = [
            {
              title: `${s.label} guidelines page changed`,
              url: s.url_or_query,
              doi: null,
              publishedAt: new Date(now).toISOString().slice(0, 10),
            },
          ];
        }
        s.last_seen_hash = hash;
      }
      for (const hit of hits) {
        const key = dedupeKey(hit, s.label);
        if (!evidenceInbox.some((e) => e.dedupe_key === key)) {
          evidenceInbox.push({
            id: nextInboxId++,
            source_id: s.id,
            title: hit.title,
            url: hit.url,
            doi: hit.doi,
            published_at: hit.publishedAt,
            detected_at: now,
            dedupe_key: key,
            status: "new",
          });
          added++;
        }
      }
      s.last_checked_at = now;
    } catch (e) {
      errors.push(`${s.label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { checked: watchSources.length, added, errors };
}

function loadState(): ActionResponse<"getState"> {
  const sortedNotes = [...notes].sort(
    (a, b) => a.batch_due.localeCompare(b.batch_due) || a.id - b.id,
  );
  const pendingRows = outbox.filter((o) => o.synced_at == null);
  return {
    notes: sortedNotes.map((n) => {
      const flag = flags.find(
        (f) => f.note_id === n.id && f.status === "pending_verification",
      );
      return {
        id: n.id,
        slug: n.slug,
        title: n.title,
        specialty: n.specialty,
        volatility: n.volatility,
        depth: n.depth,
        status: n.status,
        reviewDue: n.review_due,
        batchDue: n.batch_due,
        evidenceLastChecked: n.evidence_last_checked,
        evidenceSources: n.evidence_sources,
        keywords: n.keywords,
        aliases: n.aliases,
        repoPath: n.repo_path,
        outcome: n.outcome,
        outcomeAt: iso(n.outcome_at),
        flag: flag
          ? {
              id: flag.id,
              reason: flag.reason,
              source: flag.source,
              flaggedOn: flag.flagged_on,
              status: flag.status,
            }
          : null,
        uncertainties: uncertainties
          .filter((u) => u.note_id === n.id)
          .map((u) => ({
            id: u.id,
            text: u.text,
            createdAt: new Date(u.created_at).toISOString(),
          })),
      };
    }),
    pending: pendingRows.map((o) => ({
      id: o.id,
      kind: o.kind,
      noteSlug: o.note_slug,
      noteTitle: o.note_title,
      detail: o.detail,
      createdAt: new Date(o.created_at).toISOString(),
      syncedAt: iso(o.synced_at),
    })),
    pendingCount: pendingRows.length,
    lastSyncedAt: iso(syncState.last_synced_at),
    lastRefreshAt: iso(syncState.last_refresh_at),
  };
}

type Handler<N extends ActionName> = (
  args: ActionRequest<N>,
) => Promise<ActionResponse<N>>;

const handlers: { [N in ActionName]: Handler<N> } = {
  async getState() {
    return loadState();
  },

  async recordOutcome(args) {
    const note = getNote(args.noteId);
    const now = Date.now();
    let reviewDue = note.review_due;
    const detail: Record<string, unknown> = { repoPath: note.repo_path };
    let evidenceLastChecked = note.evidence_last_checked;

    if (args.outcome === "done") {
      const months =
        note.volatility === "high" ? 6 : note.volatility === "low" ? 24 : 12;
      const checked = args.evidenceLastCheckedOverride ?? today();
      reviewDue = args.reviewDueOverride ?? addMonths(checked, months);
      evidenceLastChecked = checked;
      detail.evidenceLastChecked = checked;
      detail.reviewDue = reviewDue;
      detail.previousReviewDue = note.review_due;
    }
    if (args.outcome === "uncertain") {
      const text = (args.uncertaintyText ?? "").trim();
      if (!text) throw new Error("Write what you are unsure about first.");
      uncertainties.push({
        id: nextUncertaintyId++,
        note_id: note.id,
        kind: "uncertainty",
        text,
        created_at: now,
      });
      detail.uncertainty = text;
      detail.capture = {
        kind: "uncertainty",
        question: text,
        context: args.uncertaintyContext ?? "",
        priorityHigh: args.priorityHigh ?? false,
        noteTitle: note.title,
        notePath: note.repo_path,
        specialty: note.specialty,
      };
    }

    note.outcome = args.outcome;
    note.outcome_at = now;
    note.updated_at = now;
    note.review_due = reviewDue;
    note.evidence_last_checked = evidenceLastChecked;

    if (args.outcome !== "skipped" && args.queueOutbox !== false) {
      insertOutbox({
        kind: args.outcome,
        noteId: note.id,
        noteSlug: note.slug,
        noteTitle: note.title,
        detail,
        createdAt: now,
      });
    }
    return { ok: true, reviewDue };
  },

  async logUncertainty(args) {
    const note = getNote(args.noteId);
    const now = Date.now();
    const kind = args.kind ?? "uncertainty";
    uncertainties.push({
      id: nextUncertaintyId++,
      note_id: note.id,
      kind: "uncertainty",
      text: args.text,
      created_at: now,
    });
    if (args.queueOutbox !== false) {
      insertOutbox({
        kind: kind === "lookup-later" ? "lookup_later" : "uncertain",
        noteId: note.id,
        noteSlug: note.slug,
        noteTitle: note.title,
        detail: {
          repoPath: note.repo_path,
          uncertainty: args.text,
          capture: {
            kind,
            question: args.text,
            context: args.context ?? "",
            priorityHigh: args.priorityHigh ?? false,
            noteTitle: note.title,
            notePath: note.repo_path,
            specialty: note.specialty,
          },
        },
        createdAt: now,
      });
    }
    return { ok: true };
  },

  async queueInboxCapture(args) {
    const now = Date.now();
    uncertainties.push({
      id: nextUncertaintyId++,
      note_id: null,
      kind: args.kind === "search-miss" ? "search_miss" : "uncertainty",
      text: args.question,
      created_at: now,
    });
    insertOutbox({
      kind:
        args.kind === "search-miss"
          ? "search_miss"
          : args.kind === "lookup-later"
            ? "lookup_later"
            : "uncertain",
      noteId: null,
      noteSlug: "",
      noteTitle: args.noteTitle ?? args.question,
      detail: {
        repoPath: args.notePath ?? null,
        uncertainty: args.question,
        capture: {
          kind: args.kind,
          question: args.question,
          context: args.context ?? "",
          priorityHigh: args.priorityHigh ?? false,
          noteTitle: args.noteTitle ?? null,
          notePath: args.notePath ?? null,
          specialty: args.specialty ?? null,
        },
      },
      createdAt: now,
    });
    return { ok: true };
  },

  async queueUpdatePr(args) {
    const id = insertOutbox({
      kind: "update_pr",
      noteId: args.noteId ?? null,
      noteSlug: args.noteSlug,
      noteTitle: args.noteTitle,
      detail: {
        repoPath: args.notePath,
        update: {
          outcome: args.outcome,
          source: args.source ?? "review",
          editedBody: args.editedBody,
          baseBody: args.baseBody,
          baseRaw: args.baseRaw ?? null,
          ancestorRaw: args.ancestorRaw ?? null,
          frontmatterOverrides: args.frontmatterOverrides ?? null,
          combinedWithNewer: args.combinedWithNewer ?? false,
          exactNoteText: args.exactNoteText ?? null,
          snapshot: {
            baseCommitSha: args.baseCommitSha ?? null,
            blobSha: args.blobSha ?? null,
            mainBlobSha: args.mainBlobSha ?? null,
            branch: args.snapshotBranch ?? null,
          },
          references: args.references,
          evidenceSourceAdditions: args.evidenceSourceAdditions,
          practiceChange: args.practiceChange,
          reviewDue: args.reviewDue,
          reviewDueEdited: args.reviewDueEdited,
          bumpReviewDates: args.bumpReviewDates ?? true,
          volatility: args.volatility,
          depth: args.depth,
          specialty: args.specialty,
          setActive: args.setActive,
          pendingImages: args.pendingImages ?? [],
        },
      },
      createdAt: Date.now(),
    });
    return { ok: true, id };
  },

  async queueFilesPr(args) {
    const id = insertOutbox({
      kind: "files_pr",
      noteId: null,
      noteSlug: "files",
      noteTitle: args.summary,
      detail: {
        filesPr: {
          summary: args.summary,
          summaryLines: args.summaryLines,
          entries: args.entries,
          ops: args.ops,
        },
      },
      createdAt: Date.now(),
    });
    return { ok: true, id };
  },

  async remapPendingPath(args) {
    const map = (p: string): string =>
      args.folder
        ? p === args.from || p.startsWith(`${args.from}/`)
          ? args.to + p.slice(args.from.length)
          : p
        : p === args.from
          ? args.to
          : p;
    let changed = 0;
    for (const row of outbox) {
      if (row.synced_at != null || row.kind === "files_pr") continue;
      let touched = false;
      if (typeof row.detail.repoPath === "string") {
        const next = map(row.detail.repoPath);
        if (next !== row.detail.repoPath) {
          row.detail.repoPath = next;
          touched = true;
        }
      }
      const capture = row.detail.capture;
      if (capture && typeof capture === "object") {
        const c = capture as Record<string, unknown>;
        if (typeof c.notePath === "string") {
          const next = map(c.notePath);
          if (next !== c.notePath) {
            c.notePath = next;
            touched = true;
          }
        }
      }
      if (touched) changed++;
    }
    return { ok: true, changed };
  },

  async decideFlag(args) {
    const flag = flags.find((f) => f.id === args.flagId);
    if (!flag) throw new Error("Flag not found. Reload and try again.");
    const note = getNote(flag.note_id);
    const now = Date.now();
    flag.status = args.decision;
    flag.decided_at = now;
    if (args.queueOutbox !== false) {
      insertOutbox({
        kind: args.decision === "accepted" ? "flag_accepted" : "flag_dismissed",
        noteId: note.id,
        noteSlug: note.slug,
        noteTitle: note.title,
        detail: {
          repoPath: note.repo_path,
          flagReason: flag.reason,
          flagSource: flag.source,
          flaggedOn: flag.flagged_on,
        },
        createdAt: now,
      });
    }
    return { ok: true };
  },

  async logSearchMiss(args) {
    const already = outbox.some(
      (o) =>
        o.synced_at == null &&
        o.kind === "search_miss" &&
        typeof o.detail.query === "string" &&
        o.detail.query.toLowerCase() === args.query.toLowerCase(),
    );
    if (already) return { ok: true, alreadyLogged: true };
    const now = Date.now();
    uncertainties.push({
      id: nextUncertaintyId++,
      note_id: null,
      kind: "search_miss",
      text: args.query,
      created_at: now,
    });
    insertOutbox({
      kind: "search_miss",
      noteId: null,
      noteSlug: "",
      noteTitle: args.query,
      detail: {
        query: args.query,
        capture: {
          kind: "search-miss",
          question: args.query,
          context: "",
          priorityHigh: false,
          noteTitle: null,
          notePath: null,
          specialty: null,
        },
      },
      createdAt: now,
    });
    return { ok: true, alreadyLogged: false };
  },

  async clearBatchOutcomes(args) {
    const now = Date.now();
    for (const note of notes) {
      if (note.batch_due === args.batchDue) {
        note.outcome = null;
        note.outcome_at = null;
        note.updated_at = now;
      }
    }
    return { ok: true };
  },

  async markSynced(args) {
    const now = Date.now();
    let marked = 0;
    const idSet = new Set(args.ids);
    for (const row of outbox) {
      if (idSet.has(row.id)) {
        row.synced_at = now;
        marked++;
      }
    }
    syncState.last_synced_at = now;
    return { marked, lastSyncedAt: new Date(now).toISOString() };
  },

  async discardPending(args) {
    const idSet = new Set(args.ids);
    let discarded = 0;
    for (let i = outbox.length - 1; i >= 0; i--) {
      const row = outbox[i];
      if (row && idSet.has(row.id) && row.synced_at == null) {
        outbox.splice(i, 1);
        discarded++;
      }
    }
    return { discarded };
  },

  async listEvidenceInbox() {
    const items = evidenceInbox
      .filter((e) => e.status === "new" || e.status === "accepted")
      .sort((a, b) => b.detected_at - a.detected_at)
      .slice(0, 100)
      .map((e) => {
        const src = watchSources.find((w) => w.id === e.source_id);
        return {
          id: e.id,
          title: e.title,
          url: e.url,
          doi: e.doi,
          publishedAt: e.published_at,
          detectedAt: e.detected_at,
          status: e.status,
          sourceLabel: src?.label ?? null,
          tier: src?.hierarchy_tier ?? null,
        };
      });
    return { items, newCount: items.filter((i) => i.status === "new").length };
  },

  async decideEvidenceInbox(args) {
    const item = evidenceInbox.find((e) => e.id === args.id);
    if (item) item.status = args.decision;
    return { ok: true };
  },

  async runSurveillanceNow() {
    return runSurveillance();
  },

  /* Evidence corpus lives in D1 (seeded); the ephemeral store has
   * none, so Topics shows its not-seeded state here. */
  async corpusIndex() {
    return {
      version: null, seededAt: null, recordCount: 0,
      sourceCount: 0, scoreCount: 0, topics: [],
    };
  },
  async corpusTopic(args) {
    return { topic: args.topic, records: [], sources: [], conflicts: [] };
  },
  async corpusSource() {
    return { source: null, records: [] };
  },
  async corpusSources() {
    return { sources: [] };
  },
  async corpusSearch() {
    return { records: [], sources: [] };
  },
  async corpusScores() {
    return { scores: [] };
  },

  async listDocuments() {
    const sorted = [...documents]
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 100);
    return {
      documents: sorted.map((d) => ({
        id: d.id,
        title: d.title,
        issuer: d.issuer,
        year: d.year,
        doi: d.doi,
        pageCount: d.page_count,
        status: d.status,
        failure: d.failure,
        sections: d.sections.length,
        createdAt: d.created_at,
      })),
    };
  },

  async getDocument(args) {
    const doc = documents.find((d) => d.id === args.id);
    if (!doc) throw new Error("Document not found.");
    return {
      id: doc.id,
      title: doc.title,
      issuer: doc.issuer,
      pageCount: doc.page_count,
      status: doc.status,
      sections: doc.sections.map((s, ord) => ({
        ord,
        heading: s.heading,
        pageStart: s.pageStart,
        pageEnd: s.pageEnd,
        charCount: s.text.length,
      })),
    };
  },

  async listRecommendations(args) {
    const recs = recommendations
      .filter((r) => r.document_id === args.documentId)
      .sort(
        (a, b) =>
          (a.chapter ?? "").localeCompare(b.chapter ?? "") ||
          a.label.localeCompare(b.label),
      );
    return {
      recommendations: recs.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: r.label,
        chapter: r.chapter,
        statement: r.statement,
        grade: r.grade,
        population: r.population,
        thresholds: r.thresholds,
        quote: r.quote,
        page: r.page,
        sectionHeading: r.section_heading,
        method: r.extraction_method,
        confidence: r.confidence,
      })),
    };
  },

  async saveRecommendations(args) {
    const doc = documents.find((d) => d.id === args.documentId);
    if (!doc) throw new Error("Document not found.");
    for (let i = recommendations.length - 1; i >= 0; i--) {
      if (recommendations[i]?.document_id === args.documentId) {
        recommendations.splice(i, 1);
      }
    }
    for (const r of args.rows) {
      recommendations.push({
        id: nextRecId++,
        document_id: args.documentId,
        kind: r.kind,
        label: r.label,
        chapter: r.chapter,
        statement: r.statement,
        grade: r.grade,
        population: r.population,
        thresholds: r.thresholds,
        quote: r.quote,
        page: r.page,
        section_heading: r.sectionHeading,
        extraction_method: r.method,
        confidence: r.confidence,
      });
    }
    const status = args.rows.length ? "extracted" : "extracted-empty";
    doc.status = status;
    return {
      saved: args.rows.length,
      graded: args.rows.filter((r) => r.kind === "graded").length,
      practicePoints: args.rows.filter((r) => r.kind === "practice-point").length,
      status,
    };
  },
};

export function isActionName(name: string): name is ActionName {
  return name in actionSchemas;
}

export async function runLocalAction(
  name: ActionName,
  rawArgs: unknown,
): Promise<unknown> {
  const schema = actionSchemas[name];
  const parsed = schema.request.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".");
    throw new Error(
      `Invalid request${path ? ` (${path})` : ""}: ${first?.message ?? "check the fields and try again."}`,
    );
  }
  const result = await handlers[name](parsed.data as never);
  return schema.response.parse(result);
}

export function ingestLocalDocument(input: {
  pdfBytes: Buffer;
  title: string;
  issuer?: string;
  year?: number;
  doi?: string;
  sourceUrl?: string;
  inboxId?: number;
  pageCount?: number;
  sections: ParsedSection[];
}): { id: number; duplicate: boolean; sections: number } {
  const sha256 = sha256Hex(input.pdfBytes);
  const existing = documents.find((d) => d.sha256 === sha256);
  if (existing) {
    existing.sections = input.sections;
    if (input.inboxId) {
      const inboxItem = evidenceInbox.find((e) => e.id === input.inboxId);
      if (inboxItem) inboxItem.status = "ingested";
    }
    return { id: existing.id, duplicate: true, sections: input.sections.length };
  }
  const id = nextDocId++;
  documents.push({
    id,
    inbox_id: input.inboxId ?? null,
    title: input.title.slice(0, 500),
    issuer: input.issuer ?? null,
    year: input.year ?? null,
    doi: input.doi ?? null,
    source_url: input.sourceUrl ?? null,
    sha256,
    page_count: input.pageCount ?? 0,
    status: "parsed",
    failure: null,
    created_at: Date.now(),
    sections: input.sections,
  });
  if (input.inboxId) {
    const inboxItem = evidenceInbox.find((e) => e.id === input.inboxId);
    if (inboxItem) inboxItem.status = "ingested";
  }
  return { id, duplicate: false, sections: input.sections.length };
}

export function getLocalDocumentSections(docId: number): {
  ord: number;
  heading: string;
  pageStart: number;
  pageEnd: number;
  text: string;
}[] {
  const doc = documents.find((d) => d.id === docId);
  if (!doc) return [];
  return doc.sections.map((s, ord) => ({
    ord,
    heading: s.heading,
    pageStart: s.pageStart,
    pageEnd: s.pageEnd,
    text: s.text,
  }));
}
