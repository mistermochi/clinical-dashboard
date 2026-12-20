/** Weekly guideline surveillance (Phase 1). No PAT, no patient data:
 * public PubMed E-utilities + issuer page hash checks only. */
import type { DbLike } from "./db-shim";

export interface WatchSource { id:number; kind:string; label:string; url_or_query:string; hierarchy_tier:string; last_seen_hash:string|null }
export interface InboxHit { title:string; url:string; doi:string|null; publishedAt:string|null }
type FetchFn = typeof fetch;

export function normaliseTitle(t:string):string{return t.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();}
export async function dedupeKey(hit:InboxHit, issuer=""):Promise<string>{
  const base = hit.doi ? `doi:${hit.doi.toLowerCase().trim()}` : `title:${normaliseTitle(hit.title)}|${issuer.toLowerCase()}|${(hit.publishedAt??"").slice(0,4)}`;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(base));
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
export function parseEsummary(json:unknown):InboxHit[]{
  const result=(json as {result?:Record<string,unknown>})?.result; if(!result) return [];
  const uids=(result.uids as string[]|undefined)??[];
  return uids.flatMap(uid=>{
    const r=result[uid] as {title?:string;fulljournalname?:string;pubdate?:string;articleids?:{idtype:string;value:string}[]}|undefined;
    if(!r?.title) return [];
    const doi=r.articleids?.find(a=>a.idtype==="doi")?.value??null;
    return [{title:r.title.replace(/\.$/,""),url:`https://pubmed.ncbi.nlm.nih.gov/${uid}/`,doi,publishedAt:r.pubdate??null}];
  });
}
async function sha(text:string):Promise<string>{const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");}

export async function runSurveillance(db:DbLike, fetchFn:FetchFn=fetch, now=Date.now()):Promise<{checked:number;added:number;errors:string[]}>{
  const job=await db.prepare("INSERT INTO jobs(kind,state,attempts,created_at,updated_at) VALUES('surveillance','running',1,?,?)").bind(now,now).run();
  const jobId=Number(job.meta.last_row_id); let added=0; const errors:string[]=[];
  const {results:sources}=await db.prepare("SELECT * FROM watch_sources").all<WatchSource>();
  for(const s of sources){
    try{
      let hits:InboxHit[]=[];
      if(s.kind==="pubmed-query"){
        const since=new Date(now-8*864e5).toISOString().slice(0,10).replaceAll("-","/");
        const term=`${s.url_or_query} AND ${since}[dp]`;
        const search=await (await fetchFn(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=20&term=${encodeURIComponent(term)}`)).json() as {esearchresult?:{idlist?:string[]}};
        const ids=search.esearchresult?.idlist??[];
        if(ids.length){const sum=await (await fetchFn(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}`)).json();hits=parseEsummary(sum);}
      } else {
        const text=await (await fetchFn(s.url_or_query)).text(); const hash=await sha(text);
        if(s.last_seen_hash && s.last_seen_hash!==hash) hits=[{title:`${s.label} guidelines page changed`,url:s.url_or_query,doi:null,publishedAt:new Date(now).toISOString().slice(0,10)}];
        await db.prepare("UPDATE watch_sources SET last_seen_hash=? WHERE id=?").bind(hash,s.id).run();
      }
      for(const hit of hits){
        const key=await dedupeKey(hit,s.label);
        const res=await db.prepare("INSERT OR IGNORE INTO evidence_inbox(source_id,title,url,doi,published_at,detected_at,dedupe_key) VALUES(?,?,?,?,?,?,?)").bind(s.id,hit.title,hit.url,hit.doi,hit.publishedAt,now,key).run();
        added+=Number(res.meta.changes??0);
      }
      await db.prepare("UPDATE watch_sources SET last_checked_at=? WHERE id=?").bind(now,s.id).run();
    }catch(e){errors.push(`${s.label}: ${e instanceof Error?e.message:String(e)}`);}
  }
  await db.prepare("UPDATE jobs SET state=?,last_error=?,updated_at=? WHERE id=?").bind(errors.length?"failed":"done",errors.join("; ")||null,Date.now(),jobId).run();
  await db.prepare("INSERT INTO audit_log(at,actor,action,entity,detail) VALUES(?,?,?,?,?)").bind(now,"cron","surveillance.run","evidence_inbox",JSON.stringify({checked:sources.length,added,errors})).run();
  return {checked:sources.length,added,errors};
}
