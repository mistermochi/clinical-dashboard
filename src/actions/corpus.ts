/* Evidence corpus read API (evidence API v1). Records are seeded
 * from evidence-corpus/topics/*.jsonl (JSONL corpus); these handlers only read.
 * Hierarchy order HK > Global > UK/US > AUS > EU is the stored
 * `hierarchy` rank; conflicts are same-key records from different
 * sources whose structured thresholds disagree (summary-tier
 * provenance excluded, per design: summaries strip grades/detail). */
import type { Handler } from "./shared";

type Row = Record<string, unknown>;

function recordOut(r: Row) {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(String(r.payload ?? "{}")) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    id: String(r.id),
    topic: String(r.topic),
    type: String(r.record_type),
    action: (r.action as string) ?? null,
    scenario: String(r.scenario),
    metric: (r.metric as string) ?? null,
    key: String(r.rec_key),
    claim: String(r.claim),
    sourceId: String(r.source_id),
    jurisdiction: (r.jurisdiction as string) ?? null,
    year: r.source_year == null ? null : Number(r.source_year),
    hierarchy: Number(r.hierarchy),
    rank: Number(r.rank_score),
    keyPoint: Number(r.key_point) === 1,
    payload,
  };
}

function sourceOut(r: Row) {
  return {
    id: String(r.id),
    title: String(r.title),
    year: r.year == null ? null : Number(r.year),
    jurisdiction: (r.jurisdiction as string) ?? null,
    url: (r.url as string) ?? null,
    access: (r.access as string) ?? null,
    note: (r.note as string) ?? null,
    hierarchy: Number(r.hierarchy),
  };
}

const RECORD_COLS =
  "id,topic,record_type,action,scenario,metric,rec_key,claim,source_id,jurisdiction,source_year,hierarchy,rank_score,key_point,payload";
const ORDER = "hierarchy ASC, rank_score DESC, source_year DESC";

function thresholdSig(payload: Record<string, unknown>): string | null {
  const th = payload.thresholds;
  if (!Array.isArray(th) || th.length === 0) return null;
  return th
    .map((t) => {
      const o = t as Record<string, unknown>;
      return `${o.metric ?? ""}${o.comparator ?? o.op ?? ""}${o.value ?? ""}${o.unit ?? ""}`;
    })
    .sort()
    .join("|");
}

export function findConflicts(
  records: ReturnType<typeof recordOut>[],
): { key: string; recordIds: string[] }[] {
  const byKey = new Map<string, typeof records>();
  for (const r of records) {
    if (r.type !== "recommendation") continue;
    const tier = String(r.payload.provenance_tier ?? r.payload.access_level ?? "");
    if (tier === "summary" || tier === "abstract") continue;
    const list = byKey.get(r.key) ?? [];
    list.push(r);
    byKey.set(r.key, list);
  }
  const conflicts: { key: string; recordIds: string[] }[] = [];
  for (const [key, list] of byKey) {
    if (new Set(list.map((r) => r.sourceId)).size < 2) continue;
    const sigs = new Set(
      list.map((r) => thresholdSig(r.payload)).filter((s) => s !== null),
    );
    if (sigs.size > 1) {
      conflicts.push({ key, recordIds: list.map((r) => r.id) });
    }
  }
  return conflicts;
}

export const corpusHandlers: {
  corpusIndex: Handler<"corpusIndex">;
  corpusTopic: Handler<"corpusTopic">;
  corpusSource: Handler<"corpusSource">;
  corpusSources: Handler<"corpusSources">;
  corpusSearch: Handler<"corpusSearch">;
  corpusScores: Handler<"corpusScores">;
} = {
  async corpusIndex(db) {
    const meta = await db
      .prepare("SELECT key,value FROM ev_corpus_meta")
      .all<Row>()
      .catch(() => ({ results: [] as Row[] }));
    const metaMap = new Map(meta.results.map((r) => [String(r.key), String(r.value)]));
    const { results: topics } = await db
      .prepare(
        `SELECT topic, COUNT(*) AS records, COUNT(DISTINCT source_id) AS sources,
                COUNT(DISTINCT scenario) AS scenarios,
                SUM(CASE WHEN hierarchy=0 THEN 1 ELSE 0 END) AS hk
         FROM ev_records GROUP BY topic ORDER BY topic`,
      )
      .all<Row>();
    const counts = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM ev_records) AS records,
                (SELECT COUNT(*) FROM ev_sources) AS sources,
                (SELECT COUNT(*) FROM ev_scores) AS scores`,
      )
      .first<Row>();
    return {
      version: metaMap.get("version") ?? null,
      seededAt: metaMap.get("seeded_at") ?? null,
      recordCount: Number(counts?.records ?? 0),
      sourceCount: Number(counts?.sources ?? 0),
      scoreCount: Number(counts?.scores ?? 0),
      topics: topics.map((t) => ({
        topic: String(t.topic),
        records: Number(t.records),
        sources: Number(t.sources),
        scenarios: Number(t.scenarios),
        hkRecords: Number(t.hk ?? 0),
      })),
    };
  },

  async corpusTopic(db, args) {
    const { results } = await db
      .prepare(
        `SELECT ${RECORD_COLS} FROM ev_records WHERE topic=? ORDER BY ${ORDER} LIMIT 600`,
      )
      .bind(args.topic)
      .all<Row>();
    const records = results.map(recordOut);
    const sourceIds = [...new Set(records.map((r) => r.sourceId))];
    let sources: ReturnType<typeof sourceOut>[] = [];
    if (sourceIds.length) {
      const marks = sourceIds.map(() => "?").join(",");
      const { results: srows } = await db
        .prepare(`SELECT * FROM ev_sources WHERE id IN (${marks}) ORDER BY hierarchy, year DESC`)
        .bind(...sourceIds)
        .all<Row>();
      sources = srows.map(sourceOut);
    }
    return { topic: args.topic, records, sources, conflicts: findConflicts(records) };
  },

  async corpusSource(db, args) {
    const source = await db
      .prepare("SELECT * FROM ev_sources WHERE id=?")
      .bind(args.sourceId)
      .first<Row>();
    const { results } = await db
      .prepare(
        `SELECT ${RECORD_COLS} FROM ev_records WHERE source_id=? ORDER BY topic, ${ORDER} LIMIT 600`,
      )
      .bind(args.sourceId)
      .all<Row>();
    return {
      source: source ? sourceOut(source) : null,
      records: results.map(recordOut),
    };
  },

  async corpusSources(db) {
    const { results } = await db
      .prepare(
        `SELECT s.*, COUNT(r.id) AS records FROM ev_sources s
         LEFT JOIN ev_records r ON r.source_id=s.id
         GROUP BY s.id ORDER BY s.hierarchy, s.year DESC, s.title`,
      )
      .all<Row>();
    return {
      sources: results.map((r) => ({ ...sourceOut(r), records: Number(r.records) })),
    };
  },

  async corpusSearch(db, args) {
    const terms = args.query.replace(/[%_]/g, "").split(/\s+/).filter(Boolean);
    const clause = terms
      .map(() => "(claim LIKE ? OR topic LIKE ? OR scenario LIKE ? OR metric LIKE ?)")
      .join(" AND ");
    const binds = terms.flatMap((t) => {
      const like = `%${t}%`;
      return [like, like, like, like];
    });
    const { results } = await db
      .prepare(
        `SELECT ${RECORD_COLS} FROM ev_records WHERE ${clause}
         ORDER BY ${ORDER} LIMIT 60`,
      )
      .bind(...binds)
      .all<Row>();
    const records = results.map(recordOut);
    const sourceIds = [...new Set(records.map((r) => r.sourceId))];
    let sources: ReturnType<typeof sourceOut>[] = [];
    if (sourceIds.length) {
      const marks = sourceIds.map(() => "?").join(",");
      const { results: srows } = await db
        .prepare(`SELECT * FROM ev_sources WHERE id IN (${marks})`)
        .bind(...sourceIds)
        .all<Row>();
      sources = srows.map(sourceOut);
    }
    return { records, sources };
  },

  async corpusScores(db) {
    const { results } = await db
      .prepare("SELECT id,name,topic,payload FROM ev_scores ORDER BY name")
      .all<Row>();
    return {
      scores: results.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        topic: (r.topic as string) ?? null,
        payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
      })),
    };
  },
};
