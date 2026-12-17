import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dedupeKey, parseEsummary, runSurveillance } from "../src/surveillance";
import { runAction } from "../src/actions";

function makeDb(): D1Database {
  const sqlite = new Database(":memory:");
  sqlite.exec(readFileSync("migrations/0001_init.sql","utf8"));
  sqlite.exec(readFileSync("migrations/0002_evidence.sql","utf8"));
  const prepare=(sql:string)=>{let params:unknown[]=[];const stmt={bind(...p:unknown[]){params=p;return stmt;},
    async first<T>(){return (sqlite.query(sql).get(...params as never[])??null) as T|null;},
    async all<T>(){return {results:sqlite.query(sql).all(...params as never[]) as T[]};},
    async run(){const r=sqlite.query(sql).run(...params as never[]);return {meta:{last_row_id:Number(r.lastInsertRowid),changes:r.changes}};}};return stmt;};
  return {prepare} as unknown as D1Database;
}
const esummary={result:{uids:["1"], "1":{title:"KDIGO guideline.",pubdate:"2026 Jan",articleids:[{idtype:"doi",value:"10.1/x"}]}}};
function mockFetch(): typeof fetch {
  return (async (url:string)=>{
    if(url.includes("esearch")) return Response.json({esearchresult:{idlist:["1"]}});
    if(url.includes("esummary")) return Response.json(esummary);
    return new Response("<html>guidelines</html>");
  }) as typeof fetch;
}
describe("surveillance",()=>{
  test("dedupe key stable by DOI",async()=>{
    const a=await dedupeKey({title:"A",url:"u",doi:"10.1/X",publishedAt:null});
    const b=await dedupeKey({title:"Different",url:"u2",doi:"10.1/x",publishedAt:null});
    expect(a).toBe(b);
  });
  test("parse esummary",()=>{expect(parseEsummary(esummary)[0]?.doi).toBe("10.1/x");});
  test("run adds once, second run zero duplicates, dismiss persists",async()=>{
    const db=makeDb();
    const first=await runSurveillance(db,mockFetch(),Date.UTC(2026,11,17));
    expect(first.added).toBeGreaterThan(0);
    const second=await runSurveillance(db,mockFetch(),Date.UTC(2026,11,24));
    expect(second.added).toBe(0);
    const list=await runAction(db,"listEvidenceInbox",{}) as {items:{id:number}[];newCount:number};
    expect(list.newCount).toBeGreaterThan(0);
    await runAction(db,"decideEvidenceInbox",{id:list.items[0]!.id,decision:"dismissed"});
    const after=await runAction(db,"listEvidenceInbox",{}) as {items:unknown[]};
    expect(after.items.length).toBe(list.items.length-1);
  });
});
