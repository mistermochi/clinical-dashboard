/**
 * Shared action contract between the browser client and the Worker.
 *
 * This replaces the Muse space SDK's `defineAction` schemas: the same
 * request/response shapes the panel already used, validated with zod in
 * the Worker (`src/actions.ts`) and used type-only by the client
 * (`client/src/api.ts`), so zod never ships in the browser bundle.
 *
 * Wire format: POST /api/actions/<name> with JSON body `{ "args": {…} }`,
 * response `{ "result": {…} }` or `{ "error": "message" }`.
 */
import { z } from "zod";

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const noteOut = z.object({
  id: z.number(),
  slug: z.string(),
  title: z.string(),
  specialty: z.string(),
  volatility: z.string(),
  depth: z.string(),
  status: z.string(),
  reviewDue: z.string(),
  batchDue: z.string(),
  evidenceLastChecked: z.string().nullable(),
  evidenceSources: z.array(z.string()),
  keywords: z.string(),
  aliases: z.array(z.string()),
  excerpt: z.array(z.string()),
  summary: z.array(z.tuple([z.string(), z.array(z.string())])),
  repoPath: z.string(),
  outcome: z.string().nullable(),
  outcomeAt: z.string().nullable(),
  flag: z
    .object({
      id: z.number(),
      reason: z.string(),
      source: z.string(),
      flaggedOn: z.string(),
      status: z.string(),
    })
    .nullable(),
  uncertainties: z.array(
    z.object({ id: z.number(), text: z.string(), createdAt: z.string() }),
  ),
});

export const outboxOut = z.object({
  id: z.number(),
  kind: z.string(),
  noteSlug: z.string(),
  noteTitle: z.string(),
  detail: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  syncedAt: z.string().nullable(),
});

export const stateResponse = z.object({
  notes: z.array(noteOut),
  pending: z.array(outboxOut),
  pendingCount: z.number(),
  lastSyncedAt: z.string().nullable(),
  lastRefreshAt: z.string().nullable(),
});

export const actionSchemas = {
  getState: {
    request: z.object({}),
    response: stateResponse,
  },
  seedNotes: {
    request: z.object({}),
    response: z.object({ seeded: z.number(), alreadyPresent: z.boolean() }),
  },
  recordOutcome: {
    request: z.object({
      noteId: z.number().int().positive(),
      outcome: z.enum(["done", "uncertain", "needs_update", "skipped"]),
      uncertaintyText: z.string().trim().max(2000).optional(),
      uncertaintyContext: z.string().trim().max(2000).optional(),
      priorityHigh: z.boolean().optional(),
      queueOutbox: z.boolean().optional(),
      reviewDueOverride: dateStr.optional(),
      evidenceLastCheckedOverride: dateStr.optional(),
    }),
    response: z.object({ ok: z.boolean(), reviewDue: z.string() }),
  },
  logUncertainty: {
    request: z.object({
      noteId: z.number().int().positive(),
      text: z.string().trim().min(1).max(2000),
      context: z.string().trim().max(2000).optional(),
      priorityHigh: z.boolean().optional(),
      kind: z.enum(["uncertainty", "lookup-later"]).optional(),
      queueOutbox: z.boolean().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
  },
  queueInboxCapture: {
    request: z.object({
      kind: z.enum(["uncertainty", "lookup-later", "search-miss"]),
      question: z.string().trim().min(1).max(500),
      context: z.string().trim().max(2000).optional(),
      priorityHigh: z.boolean().optional(),
      noteTitle: z.string().trim().max(300).optional(),
      notePath: z.string().trim().max(500).optional(),
      specialty: z.string().trim().max(100).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
  },
  queueUpdatePr: {
    request: z.object({
      noteId: z.number().int().positive().nullable().optional(),
      noteSlug: z.string().trim().min(1).max(200),
      noteTitle: z.string().trim().min(1).max(300),
      notePath: z.string().trim().min(1).max(500),
      outcome: z.enum(["updated", "no-change"]),
      source: z.enum(["review", "capture"]).optional(),
      editedBody: z.string().max(200_000).nullable(),
      baseBody: z.string().max(200_000).nullable(),
      baseRaw: z.string().max(200_000).nullable().optional(),
      ancestorRaw: z.string().max(200_000).nullable().optional(),
      frontmatterOverrides: z
        .record(
          z.string().max(100),
          z.array(z.string().max(2000)).max(50).nullable(),
        )
        .optional(),
      combinedWithNewer: z.boolean().optional(),
      exactNoteText: z.string().max(200_000).nullable().optional(),
      baseCommitSha: z.string().max(100).nullable().optional(),
      blobSha: z.string().max(100).nullable().optional(),
      mainBlobSha: z.string().max(100).nullable().optional(),
      snapshotBranch: z.string().max(300).nullable().optional(),
      references: z.array(z.string().max(2000)).max(50),
      evidenceSourceAdditions: z.array(z.string().max(1000)).max(50),
      practiceChange: z.string().trim().max(300),
      reviewDue: dateStr,
      reviewDueEdited: z.boolean(),
      volatility: z.enum(["high", "medium", "low"]),
      depth: z.enum(["stub", "core"]),
      specialty: z.string().trim().max(100),
      setActive: z.boolean(),
      pendingImages: z
        .array(
          z.object({
            path: z
              .string()
              .trim()
              .max(500)
              .regex(/^assets\/[A-Za-z0-9._-]+$/),
            contentBase64: z.string().max(14_000_000),
          }),
        )
        .max(5)
        .optional(),
    }),
    response: z.object({ ok: z.boolean(), id: z.number() }),
  },
  queueFilesPr: {
    request: z.object({
      summary: z.string().trim().min(1).max(300),
      summaryLines: z.array(z.string().max(600)).min(1).max(200),
      entries: z
        .array(
          z.object({
            path: z.string().trim().min(1).max(600),
            sha: z.string().max(100).nullable(),
            content: z.string().max(200_000).optional(),
            fromPath: z.string().max(600).optional(),
            baseSha: z.string().max(100).optional(),
            overwrite: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(1000),
      ops: z.array(z.record(z.string(), z.unknown())).max(200),
    }),
    response: z.object({ ok: z.boolean(), id: z.number() }),
  },
  remapPendingPath: {
    request: z.object({
      from: z.string().trim().min(1).max(600),
      to: z.string().trim().min(1).max(600),
      folder: z.boolean(),
    }),
    response: z.object({ ok: z.boolean(), changed: z.number() }),
  },
  decideFlag: {
    request: z.object({
      flagId: z.number().int().positive(),
      decision: z.enum(["accepted", "dismissed"]),
      queueOutbox: z.boolean().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
  },
  logSearchMiss: {
    request: z.object({ query: z.string().trim().min(1).max(200) }),
    response: z.object({ ok: z.boolean(), alreadyLogged: z.boolean() }),
  },
  clearBatchOutcomes: {
    request: z.object({ batchDue: dateStr }),
    response: z.object({ ok: z.boolean() }),
  },
  getSyncQueue: {
    request: z.object({}),
    response: z.object({
      pending: z.array(outboxOut),
      pendingCount: z.number(),
      lastSyncedAt: z.string().nullable(),
    }),
  },
  markSynced: {
    request: z.object({ ids: z.array(z.number().int().positive()).max(500) }),
    response: z.object({ marked: z.number(), lastSyncedAt: z.string() }),
  },
  upsertNotes: {
    request: z.object({
      notes: z
        .array(
          z.object({
            slug: z.string().min(1).max(200),
            title: z.string().min(1).max(300),
            specialty: z.string().min(1).max(100),
            volatility: z.enum(["high", "medium", "low"]),
            depth: z.enum(["stub", "core"]),
            status: z.string().min(1).max(100),
            reviewDue: dateStr,
            evidenceLastChecked: dateStr.nullable().optional(),
            evidenceSources: z.array(z.string().max(300)).max(50).optional(),
            keywords: z.string().max(2000).optional(),
            aliases: z.array(z.string().max(200)).max(30).optional(),
            excerpt: z.array(z.string().max(4000)).max(100).optional(),
            summary: z
              .array(
                z.tuple([z.string().max(300), z.array(z.string().max(8000)).max(50)]),
              )
              .max(30)
              .optional(),
            repoPath: z.string().min(1).max(500),
          }),
        )
        .min(1)
        .max(200),
    }),
    response: z.object({ inserted: z.number(), updated: z.number() }),
  },
  refreshDaily: {
    request: z.object({}),
    response: z.object({
      pendingCount: z.number(),
      pendingKinds: z.record(z.string(), z.number()),
      notesTotal: z.number(),
      flagsPending: z.number(),
      lastSyncedAt: z.string().nullable(),
      refreshedAt: z.string(),
    }),
  },
  listEvidenceInbox: {
    request: z.object({}),
    response: z.object({ items: z.array(z.object({
      id: z.number(), title: z.string(), url: z.string(),
      doi: z.string().nullable(), publishedAt: z.string().nullable(),
      detectedAt: z.number(), status: z.string(),
      sourceLabel: z.string().nullable(), tier: z.string().nullable(),
    })), newCount: z.number() }),
  },
  decideEvidenceInbox: {
    request: z.object({ id: z.number().int().positive(), decision: z.enum(["accepted","dismissed"]) }),
    response: z.object({ ok: z.boolean() }),
  },
  listDocuments: {
    request: z.object({}),
    response: z.object({ documents: z.array(z.object({
      id: z.number(), title: z.string(), issuer: z.string().nullable(),
      year: z.number().nullable(), doi: z.string().nullable(),
      pageCount: z.number(), status: z.string(), failure: z.string().nullable(),
      sections: z.number(), createdAt: z.number(),
    })) }),
  },
  getDocument: {
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      id: z.number(), title: z.string(), issuer: z.string().nullable(),
      pageCount: z.number(), status: z.string(),
      sections: z.array(z.object({ ord: z.number(), heading: z.string(),
        pageStart: z.number(), pageEnd: z.number(), charCount: z.number() })),
    }),
  },
  listRecommendations: {
    request: z.object({ documentId: z.number().int().positive() }),
    response: z.object({ recommendations: z.array(z.object({
      id: z.number(), kind: z.string(), label: z.string(), chapter: z.string().nullable(),
      statement: z.string(), grade: z.string().nullable(), population: z.string().nullable(),
      thresholds: z.array(z.object({ marker: z.string(), op: z.string(), value: z.number(),
        unit: z.string(), context: z.string().optional() })),
      quote: z.string(), page: z.number(), sectionHeading: z.string().nullable(),
      method: z.string(), confidence: z.string(),
    })) }),
  },
  saveRecommendations: {
    request: z.object({
      documentId: z.number().int().positive(),
      rows: z.array(z.object({
        kind: z.enum(["graded","practice-point"]), label: z.string().max(30),
        chapter: z.string().max(30), statement: z.string().min(10).max(8000),
        grade: z.string().max(80).nullable(), population: z.string().max(500).nullable(),
        thresholds: z.array(z.object({ marker: z.string().max(60), op: z.string().max(10),
          value: z.number(), unit: z.string().max(30), context: z.string().max(120).optional() })).max(30),
        quote: z.string().min(10).max(2000), page: z.number().int().min(0).max(10000),
        sectionOrd: z.number().int().min(0), sectionHeading: z.string().max(300),
        method: z.enum(["deterministic","llm"]), confidence: z.enum(["high","medium","verify"]),
      })).max(500),
    }),
    response: z.object({ saved: z.number(), graded: z.number(), practicePoints: z.number(), status: z.string() }),
  },
  runSurveillanceNow: {
    request: z.object({}),
    response: z.object({ checked: z.number(), added: z.number(), errors: z.array(z.string()) }),
  },
} as const;

export type ActionName = keyof typeof actionSchemas;

export type ActionRequest<N extends ActionName> = z.infer<
  (typeof actionSchemas)[N]["request"]
>;
export type ActionResponse<N extends ActionName> = z.infer<
  (typeof actionSchemas)[N]["response"]
>;

/** Typed client surface: `api.getState({})`, `api.recordOutcome({…})`, … */
export type Actions = {
  [N in ActionName]: (args: ActionRequest<N>) => Promise<ActionResponse<N>>;
};
