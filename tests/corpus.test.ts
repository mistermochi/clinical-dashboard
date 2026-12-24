/** Evidence corpus actions against D1Shim + real migrations. */
import { describe, expect, test } from "vitest";
import { applyMigrations, D1Shim } from "../src/db-shim";
import { runAction } from "../src/actions";
import { findConflicts } from "../src/actions/corpus";

async function seededDb(): Promise<D1Shim> {
  const db = new D1Shim();
  await applyMigrations(db);
  await db.exec(`
    INSERT INTO ev_sources (id,title,year,jurisdiction,url,access,note,hierarchy) VALUES
      ('hk-htn','HK HTN guideline',2021,'HK','https://example.org/hk','full',NULL,0),
      ('aha','AHA/ACC HTN guideline',2025,'USA','https://example.org/aha','full',NULL,2);
    INSERT INTO ev_records (id,topic,record_type,action,scenario,metric,rec_key,claim,source_id,jurisdiction,source_year,hierarchy,rank_score,key_point,payload) VALUES
      ('r1','hypertension','recommendation','target','general','blood_pressure',
       'hypertension.target.blood_pressure.general','Target BP <140/90','hk-htn','HK',2021,0,95,1,
       '{"thresholds":[{"metric":"blood_pressure","comparator":"<","value":140,"unit":"mmHg"}],"quote":"below 140/90","provenance_tier":"full"}'),
      ('r2','hypertension','recommendation','target','general','blood_pressure',
       'hypertension.target.blood_pressure.general','Target BP <130/80','aha','USA',2025,2,90,0,
       '{"thresholds":[{"metric":"blood_pressure","comparator":"<","value":130,"unit":"mmHg"}],"quote":"below 130/80","provenance_tier":"full"}'),
      ('r3','hypertension','recommendation','target','diabetes','blood_pressure',
       'hypertension.target.blood_pressure.diabetes','Target BP <130/80 in diabetes','hk-htn','HK',2021,0,93,0,'{}'),
      ('r4','immunisation','schedule',NULL,'general',NULL,
       'immunisation.schedule.r4','BCG at newborn','hk-htn','HK',2021,0,90,0,
       '{"typed":{"vaccine":"BCG","age_label":"Newborn"}}');
    INSERT INTO ev_scores (id,name,topic,payload) VALUES
      ('centor','Centor score','sore throat','{"score_id":"centor","items":[],"bands":[]}');
    INSERT INTO ev_corpus_meta (key,value) VALUES ('version','test.1'),('seeded_at','2026-12-24');
  `);
  return db;
}

describe("evidence corpus actions", () => {
  test("index counts topics and HK records", async () => {
    const db = await seededDb();
    const out = (await runAction(db, "corpusIndex", {})) as {
      version: string; recordCount: number; scoreCount: number;
      topics: { topic: string; records: number; hkRecords: number }[];
    };
    expect(out.version).toBe("test.1");
    expect(out.recordCount).toBe(4);
    expect(out.scoreCount).toBe(1);
    expect(out.topics.find((t) => t.topic === "hypertension")?.hkRecords).toBe(2);
  });

  test("topic page orders HK first and flags threshold conflict", async () => {
    const db = await seededDb();
    const out = (await runAction(db, "corpusTopic", { topic: "hypertension" })) as {
      records: { id: string }[];
      conflicts: { key: string; recordIds: string[] }[];
      sources: { id: string }[];
    };
    expect(out.records[0]?.id).toBe("r1");
    expect(out.sources.map((s) => s.id)).toEqual(["hk-htn", "aha"]);
    expect(out.conflicts).toHaveLength(1);
    expect(out.conflicts[0]?.recordIds.sort()).toEqual(["r1", "r2"]);
  });

  test("source page and search", async () => {
    const db = await seededDb();
    const src = (await runAction(db, "corpusSource", { sourceId: "hk-htn" })) as {
      source: { title: string } | null; records: unknown[];
    };
    expect(src.source?.title).toBe("HK HTN guideline");
    expect(src.records).toHaveLength(3);
    const search = (await runAction(db, "corpusSearch", { query: "diabetes" })) as {
      records: { id: string }[];
    };
    expect(search.records.map((r) => r.id)).toContain("r3");
  });

  test("scores list", async () => {
    const db = await seededDb();
    const out = (await runAction(db, "corpusScores", {})) as {
      scores: { id: string }[];
    };
    expect(out.scores[0]?.id).toBe("centor");
  });

  test("summary-tier records never create conflicts", () => {
    const base = {
      topic: "hypertension", type: "recommendation", action: "target",
      scenario: "general", metric: "blood_pressure",
      key: "hypertension.target.blood_pressure.general",
      jurisdiction: "USA", year: 2025, hierarchy: 2, rank: 1, keyPoint: false,
    };
    const conflicts = findConflicts([
      { ...base, id: "a", claim: "x", sourceId: "s1",
        payload: { provenance_tier: "summary",
          thresholds: [{ metric: "blood_pressure", comparator: "<", value: 130, unit: "mmHg" }] } },
      { ...base, id: "b", claim: "y", sourceId: "s2",
        payload: { provenance_tier: "full",
          thresholds: [{ metric: "blood_pressure", comparator: "<", value: 140, unit: "mmHg" }] } },
    ]);
    expect(conflicts).toEqual([]);
  });
});
