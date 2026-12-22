// Guideline sites: Tavily domain-restricted web discovery (split from evidence.ts).

import { CACHE_TTL_MS } from "./cache";
import { normKey } from "./concepts";
import { quoteTerm } from "./query";
import { domainInfoFor, GUIDELINE_DOMAINS } from "./region";
import { asArray, asRecord, asString } from "./transport";
import { type EvidenceGroups, type EvidenceItem, REGION_RANK } from "./types";

/* ---------- guideline sites: domain-restricted web discovery ----------
 *
 * Web-only guidelines (NICE, RACGP, HK reference frameworks…) are
 * invisible to PubMed. Domain-limited search makes them findable:
 * Tavily (CORS-open, documented keyless mode) restricted to the
 * GUIDELINE_DOMAINS allowlist, ordered by the region hierarchy.
 * Google CSE is closed to new customers, Bing API retired, Brave/Exa
 * have no CORS, DuckDuckGo HTML is fragile — Tavily is the lane that
 * works browser-direct with no embedded key. include_answer stays
 * OFF: no AI answers, only links + snippets. Search terms go to
 * Tavily; results cache on-device 24h to conserve the keyless cap.
 */

import { STORAGE_KEYS, storageGet, storageSet } from "../storage";
export { TAVILY_KEY_STORAGE } from "../storage";
const TAVILY_CACHE_KEY = STORAGE_KEYS.guidelineSitesCache;

export interface GuidelineSitesResult {
  items: EvidenceItem[];
  error: string | null;
  query: string;
  domains: string[];
  fromCache: boolean;
}

/** Tavily query from the concept cluster: phrases OR-joined + guideline. */
export function guidelineSitesQuery(groups: EvidenceGroups): string {
  const terms = (groups[0] ?? [])
    .filter((t) => t.field !== "mesh")
    .map((t) => t.text.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (!terms.length) return "";
  const phrases = terms.map((t) => (t.includes(" ") ? `"${quoteTerm(t)}"` : t));
  return `${phrases.join(" OR ")} guideline`;
}

function cleanWebTitle(raw: string, url: string): string {
  let title = raw.replace(/\s+/g, " ").trim();
  title = title.replace(/^overview\s*\|\s*/i, "");
  title = title.replace(/\s*\|\s*(guidance|nice|sign|rcgp|cdc).*$/i, "");
  if (!title || title === url || /^https?:\/\//i.test(title) || /^\d+$/.test(title))
    return "";
  return title;
}

function isJunkWebResult(title: string, url: string): boolean {
  const hay = `${title} ${url}`.toLowerCase();
  if (/search results/.test(hay)) return true;
  if (/\/(search|search-results)(\?|$|\/)/.test(url.toLowerCase())) return true;
  // Scopes, drafts, appendices, templates and consultation
  // documents are not the guideline itself.
  if (/\b(scope|draft|appendix|appendices|consultation|evidence review|guideline template)\b/.test(hay))
    return true;
  return false;
}

export async function fetchGuidelineSites(
  groups: EvidenceGroups,
  tavilyKey?: string,
  force = false,
): Promise<GuidelineSitesResult> {
  const query = guidelineSitesQuery(groups);
  const domains = GUIDELINE_DOMAINS.map((d) => d.domain);
  if (!query) return { items: [], error: null, query, domains, fromCache: false };
  const cacheKey = `${query}||${domains.join(",")}`;
  if (!force) {
    try {
      const raw = storageGet(TAVILY_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, { at: number; items: EvidenceItem[] }>;
        const hit = parsed[cacheKey];
        if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
          // Re-sort under the current region hierarchy: a cache entry
          // written before Global moved above UK/US keeps its items
          // but not its old order.
          const items = hit.items.slice().sort((a, b) => {
            const byRegion =
              REGION_RANK[a.region ?? "OTHER"] - REGION_RANK[b.region ?? "OTHER"];
            return byRegion || b.relevance - a.relevance;
          });
          return { items, error: null, query, domains, fromCache: true };
        }
      }
    } catch { /* cache best-effort */ }
  }
  const key = (tavilyKey ?? "").trim();
  let response: Response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(key
            ? { Authorization: `Bearer ${key}` }
            : { "X-Tavily-Access-Mode": "keyless" }),
        },
        body: JSON.stringify({
          query,
          search_depth: "basic",
          max_results: 20,
          include_answer: false,
          include_domains_mode: "restrict",
          include_domains: domains,
        }),
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "AbortError";
    return {
      items: [], query, domains, fromCache: false,
      error: timedOut
        ? "Guideline sites timed out (Tavily slow) — PubMed, landmark and link results below are unaffected."
        : "Guideline sites unreachable (Tavily) — check connection, or use the links below.",
    };
  }
  if (!response.ok) {
    const error =
      response.status === 429
        ? key
          ? "Guideline sites paused — Tavily quota reached for your key. Results below are unaffected."
          : "Guideline sites paused — Tavily keyless limit reached for this network. A free Tavily key (Queries, below) lifts it; links below still work."
        : response.status === 401 || response.status === 403
          ? key
            ? "Guideline sites rejected the Tavily key — check it in Queries below."
            : "Guideline sites unavailable keyless right now — a free Tavily key (Queries, below) enables them; links below still work."
          : `Guideline sites failed (Tavily ${response.status}) — links below still work.`;
    return { items: [], error, query, domains, fromCache: false };
  }
  let data: Record<string, unknown>;
  try {
    data = asRecord(await response.json());
  } catch {
    return {
      items: [], query, domains, fromCache: false,
      error: "Guideline sites returned an unreadable response (Tavily) — links below still work.",
    };
  }
  const seenTitles = new Set<string>();
  const seenUrls = new Set<string>();
  const items: EvidenceItem[] = [];
  for (const raw of asArray(data["results"]).map(asRecord)) {
    const url = asString(raw["url"]);
    const title = cleanWebTitle(asString(raw["title"]), url);
    if (!url || !title || isJunkWebResult(title, url)) continue;
    const domain = domainInfoFor(url);
    if (!domain) continue; // restrict mode should guarantee this
    const normUrl = url.replace(/\/$/, "").replace(/\.pdf$/i, "").toLowerCase();
    const normTitle = `${domain.domain}:${normKey(title)}`;
    if (seenUrls.has(normUrl) || seenTitles.has(normTitle)) continue;
    seenUrls.add(normUrl);
    seenTitles.add(normTitle);
    const published = asString(raw["published_date"]).slice(0, 10);
    const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(published);
    const snippet = asString(raw["content"])
      .replace(/[#>*`]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 320);
    const score = typeof raw["score"] === "number" ? raw["score"] : 0;
    items.push({
      key: `web:${normUrl}`,
      pmid: null, doi: null,
      title,
      journal: domain.issuer,
      date: hasDate ? published : "",
      year: hasDate ? published.slice(0, 4) : "",
      authors: "", authorList: [domain.issuer],
      types: ["Practice Guideline"], tier: 1,
      abstract: "", snippet,
      url,
      sources: ["Guideline sites"],
      citedBy: null, citedBySource: null,
      openAccess: true,
      au: domain.region === "AUS",
      meshMajor: [], meshMinor: [], keywords: [],
      relevance: score * 100, match: "title",
      centralityBand: "on-topic",
      why: [],
      issuer: domain.issuer,
      region: domain.region,
      web: true,
      language: "eng",
    });
  }
  items.sort((a, b) => {
    const byRegion = REGION_RANK[a.region ?? "OTHER"] - REGION_RANK[b.region ?? "OTHER"];
    if (byRegion) return byRegion;
    return b.relevance - a.relevance;
  });
  try {
    const rawCache = storageGet(TAVILY_CACHE_KEY);
    const parsed = rawCache ? (JSON.parse(rawCache) as Record<string, unknown>) : {};
    parsed[cacheKey] = { at: Date.now(), items };
    storageSet(TAVILY_CACHE_KEY, JSON.stringify(parsed));
  } catch { /* cache best-effort */ }
  return { items, error: null, query, domains, fromCache: false };
}
