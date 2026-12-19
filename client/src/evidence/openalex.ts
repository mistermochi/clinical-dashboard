// OpenAlex enrichment (split from evidence.ts).

import { idb } from "./cache";
import { asArray, asRecord, asString, fetchJson, throttled, withDeadline } from "./transport";
import { type EvidenceItem } from "./types";

/* ---------- OpenAlex enrichment ---------- */

export { OPENALEX_KEY_STORAGE } from "../storage";

/**
 * One bulk OpenAlex call per 50 DOIs. include_pulled=true is critical:
 * without it retracted works silently vanish from the response.
 * No key = shared daily budget; on 429/budget error the caller shows
 * unenriched results with this named message. A bring-your-own key
 * (localStorage only) is sent as ?api_key=.
 */
interface OpenAlexFields {
  citedBy: number | null;
  fwci: number | null;
  citationPercentile: number | null;
  retracted: boolean;
  openAccess: boolean;
  oaUrl: string | null;
  oaVersion: string | null;
  studyDesigns: string[];
  venueCore: boolean | null;
  venueDoaj: boolean | null;
  publisher: string | null;
}
interface CachedEnrichment {
  doi: string;
  at: number;
  fields: OpenAlexFields | null;
}

function openAlexFields(rec: Record<string, unknown>): OpenAlexFields {
  const percentile = asRecord(rec["citation_normalized_percentile"])["value"];
  const bestOa = asRecord(rec["best_oa_location"]);
  const oa = asRecord(rec["open_access"]);
  const source = asRecord(asRecord(rec["primary_location"])["source"]);
  return {
    citedBy: typeof rec["cited_by_count"] === "number" ? rec["cited_by_count"] : null,
    fwci: typeof rec["fwci"] === "number" ? rec["fwci"] : null,
    citationPercentile: typeof percentile === "number" ? percentile * 100 : null,
    retracted: rec["is_retracted"] === true,
    openAccess: oa["is_oa"] === true,
    oaUrl: asString(bestOa["pdf_url"]) || asString(bestOa["landing_page_url"]) || null,
    oaVersion: asString(bestOa["version"])
      ? asString(bestOa["version"]).replace(/Version$/i, " version")
      : null,
    studyDesigns: asArray(rec["study_designs"]).map(asString).filter(Boolean),
    venueCore: typeof source["is_core"] === "boolean" ? source["is_core"] : null,
    venueDoaj: typeof source["is_in_doaj"] === "boolean" ? source["is_in_doaj"] : null,
    publisher: asString(source["host_organization_name"]) || null,
  };
}

export async function enrichOpenAlex(
  items: EvidenceItem[],
  apiKey: string,
): Promise<{ items: EvidenceItem[]; error: string | null; query: string | null }> {
  const dois = [...new Set(items.map((i) => i.doi?.toLowerCase()).filter((d): d is string => Boolean(d)))];
  if (!dois.length) return { items, error: null, query: null };
  // On-device DOI cache (30d): repeat searches never re-spend the
  // shared no-key OpenAlex budget on DOIs already enriched.
  const byDoi = new Map<string, OpenAlexFields | null>();
  try {
    const cached = await idb<CachedEnrichment[]>("enrichment", "readonly", (store) =>
      store.getAll() as IDBRequest<CachedEnrichment[]>,
    );
    for (const entry of cached ?? []) {
      if (Date.now() - entry.at < 30 * 24 * 60 * 60 * 1000)
        byDoi.set(entry.doi, entry.fields);
    }
  } catch { /* cache best-effort */ }
  const missing = dois.filter((d) => !byDoi.has(d));
  const select =
    "id,doi,cited_by_count,fwci,citation_normalized_percentile,counts_by_year,is_retracted,open_access,best_oa_location,primary_location,topics,study_designs,type,ids";
  let lastQuery: string | null = null;
  let fetchError: string | null = null;
  try {
    for (let at = 0; at < missing.length; at += 50) {
      const chunk = missing.slice(at, at + 50);
      const url =
        `https://api.openalex.org/works?filter=doi:${chunk.map(encodeURIComponent).join("|")}` +
        `&include_pulled=true&per-page=50&select=${select}` +
        (apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : "");
      lastQuery = url.replace(/api_key=[^&]+/, "api_key=<redacted>");
      const data = asRecord(
        await throttled("openalex", 350, () =>
          withDeadline((signal) => fetchJson(url, "OpenAlex", signal), 12_000, "OpenAlex slow — showing unenriched results."),
        ),
      );
      const found = new Set<string>();
      for (const raw of asArray(data["results"])) {
        const rec = asRecord(raw);
        const doi = asString(rec["doi"]).replace(/^https?:\/\/doi\.org\//i, "").toLowerCase();
        if (doi) { byDoi.set(doi, openAlexFields(rec)); found.add(doi); }
      }
      for (const doi of chunk) if (!found.has(doi)) byDoi.set(doi, null);
      // Persist this chunk (including not-found) for repeat searches.
      const now = Date.now();
      await idb("enrichment", "readwrite", (store) => {
        for (const doi of chunk) {
          const record: CachedEnrichment = { doi, at: now, fields: byDoi.get(doi) ?? null };
          store.put(record);
        }
      });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "OpenAlex failed.";
    fetchError = /rate limit|429/.test(msg)
      ? "OpenAlex citation enrichment unavailable (daily budget/rate limit) — results unenriched. Add your own free OpenAlex key in Queries/settings to lift this."
      : `OpenAlex enrichment unavailable (${msg}) — results unenriched.`;
  }
  const enriched = items.map((item) => {
    const fields = item.doi ? byDoi.get(item.doi.toLowerCase()) : undefined;
    if (!fields) return item;
    return {
      ...item,
      citedBy: fields.citedBy ?? item.citedBy,
      citedBySource: fields.citedBy !== null ? "OpenAlex" : item.citedBySource,
      fwci: fields.fwci,
      citationPercentile: fields.citationPercentile,
      retracted: Boolean(item.retracted || fields.retracted),
      openAccess: item.openAccess || fields.openAccess,
      oaUrl: item.oaUrl ?? fields.oaUrl,
      oaVersion: item.oaVersion ?? fields.oaVersion,
      studyDesigns: fields.studyDesigns,
      venueCore: fields.venueCore,
      venueDoaj: fields.venueDoaj,
      publisher: fields.publisher,
      venueChecked: true,
    };
  });
  // Cached enrichment still applies when the live call fails.
  const anyEnriched = enriched.some((i) => i.venueChecked);
  return {
    items: enriched,
    error: fetchError && !anyEnriched ? fetchError : fetchError,
    query: lastQuery,
  };
}
