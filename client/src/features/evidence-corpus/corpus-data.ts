/* Client query layer over the build-time evidence pages.
 *
 * The JSONL corpus is compiled to static JSON during `npm run
 * build` (scripts/build-evidence-pages.mjs) and served from
 * /corpus/*.json — no D1, no seed step. Each page fetches only
 * its own file: index, one topic, one source, scores, or the
 * full search set (lazy, first search only). Responses are
 * cached per session; the service worker is network-first for
 * /corpus/ so a corpus update lands on next visit. */

export interface CorpusRecord {
  id: string;
  topic: string;
  type: string;
  action: string | null;
  scenario: string;
  metric: string | null;
  key: string;
  claim: string;
  sourceId: string;
  jurisdiction: string | null;
  year: number | null;
  hierarchy: number;
  rank: number;
  keyPoint: boolean;
  payload: Record<string, unknown>;
}

export interface CorpusSource {
  id: string;
  title: string;
  year: number | null;
  jurisdiction: string | null;
  url: string | null;
  access: string | null;
  note: string | null;
  hierarchy: number;
}

export interface CorpusIndex {
  version: string;
  recordCount: number;
  sourceCount: number;
  scoreCount: number;
  topics: {
    topic: string;
    records: number;
    sources: number;
    scenarios: number;
    hkRecords: number;
  }[];
}

export interface TopicData {
  topic: string;
  records: CorpusRecord[];
  sources: CorpusSource[];
  conflicts: { key: string; recordIds: string[] }[];
}

export interface Score {
  id: string;
  name: string;
  topic: string | null;
  payload: Record<string, unknown>;
}

const cache = new Map<string, Promise<unknown>>();

function load<T>(path: string): Promise<T> {
  let hit = cache.get(path) as Promise<T> | undefined;
  if (!hit) {
    hit = fetch(path).then((res) => {
      if (!res.ok) throw new Error(`Evidence data failed to load (${res.status}).`);
      return res.json() as Promise<T>;
    });
    // A failed load must not poison the session cache.
    hit.catch(() => cache.delete(path));
    cache.set(path, hit);
  }
  return hit;
}

export const corpusIndex = () => load<CorpusIndex>("/corpus/index.json");
export const corpusTopic = (topic: string) =>
  load<TopicData>(`/corpus/topics/${encodeURIComponent(topic)}.json`);
export const corpusSources = () =>
  load<{ sources: (CorpusSource & { records: number })[] }>(
    "/corpus/sources.json",
  );
export const corpusSource = (sourceId: string) =>
  load<{ source: CorpusSource | null; records: CorpusRecord[] }>(
    `/corpus/sources/${encodeURIComponent(sourceId)}.json`,
  );
export const corpusScores = () =>
  load<{ scores: Score[] }>("/corpus/scores.json");

/** Multi-term AND search over claim/topic/scenario/metric, same
 * semantics as the old D1 LIKE query. Records arrive pre-sorted
 * hierarchy/rank/year, so filtering preserves ranking. */
export function searchRecords(
  records: CorpusRecord[],
  query: string,
  limit = 60,
): CorpusRecord[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const out: CorpusRecord[] = [];
  for (const r of records) {
    const hay =
      `${r.claim} ${r.topic} ${r.scenario} ${r.metric ?? ""}`.toLowerCase();
    if (terms.every((t) => hay.includes(t))) {
      out.push(r);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export async function corpusSearch(query: string): Promise<{
  records: CorpusRecord[];
  sources: CorpusSource[];
}> {
  const data = await load<{ records: CorpusRecord[]; sources: CorpusSource[] }>(
    "/corpus/search.json",
  );
  const records = searchRecords(data.records, query);
  const ids = new Set(records.map((r) => r.sourceId));
  return { records, sources: data.sources.filter((s) => ids.has(s.id)) };
}
