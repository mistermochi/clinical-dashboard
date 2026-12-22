// MAGICapp public guidelines lane (split from evidence.ts).

import { STORAGE_KEYS, storageGet, storageSet } from "../storage";
import { significantWords } from "./concepts";
import { primaryTerm } from "./query";
import { isAuRelevant } from "./region";
import { allWordsIn, normText, termOccurrences } from "./text";
import { asArray, asRecord, asString, fetchJson, throttled, withDeadline } from "./transport";
import { type EvidenceGroups, type EvidenceItem } from "./types";

/* ---------- MAGICapp public guidelines ---------- */

const MAGIC_CACHE_KEY = STORAGE_KEYS.magicGuidelinesCache;

interface MagicGuideline {
  name: string;
  owner: string;
  shortCode: string;
  publishDate: string;
  pdf: string | null;
  language: string | null;
}

function parseMagicList(data: unknown): MagicGuideline[] {
  return asArray(data).map((raw) => {
    const rec = asRecord(raw);
    return {
      name: asString(rec["name"]),
      owner: asString(rec["owner"]) || asString(rec["institutionName"]),
      shortCode: asString(rec["shortCode"]),
      publishDate: (asString(rec["publishDate"]) || asString(rec["lastEdit"])).slice(0, 10),
      pdf: asString(rec["pdfPublishedPath"]) || null,
      language: asString(rec["language"]) || null,
    };
  }).filter((g) => g.name && g.shortCode);
}

/**
 * Public MAGICapp guidelines: paginated full list (limit/offset,
 * verified live 2026-12-16 — the unpaginated call returned only the
 * first 15) cached on-device 7 days with its refresh date, plus a
 * server-side name filter for the topic so Australian living
 * guidelines (diabetes, CARI kidney, stroke, pregnancy care) are
 * findable even beyond the cached pages. Filtered locally; failure
 * is named and stale cache is used when available.
 */
export async function fetchMagicMatches(
  groups: EvidenceGroups,
): Promise<{ items: EvidenceItem[]; error: string | null; count: number | null; cachedAt: number | null }> {
  let list: MagicGuideline[] | null = null;
  let cachedAt: number | null = null;
  let stale: MagicGuideline[] | null = null;
  try {
    const raw = storageGet(MAGIC_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { at: number; list: MagicGuideline[] };
      stale = parsed.list;
      cachedAt = parsed.at;
      if (Date.now() - parsed.at < 7 * 24 * 60 * 60 * 1000) list = parsed.list;
    }
  } catch { /* refetch */ }
  const term = primaryTerm(groups);
  const nameQuery = term ? significantWords(term)[0] ?? term : "";
  try {
    const jobs: Promise<MagicGuideline[]>[] = [];
    if (!list) {
      jobs.push((async () => {
        const all: MagicGuideline[] = [];
        for (let offset = 0; offset < 500; offset += 100) {
          const data = await throttled("magicapp", 350, () =>
            withDeadline(
              (signal) => fetchJson(
                `https://api.magicapp.org/api/v2/guidelines?limit=100&offset=${offset}`,
                "MAGICapp", signal,
              ),
              12_000,
              "MAGICapp slow.",
            ),
          );
          const page = parseMagicList(data);
          all.push(...page);
          if (page.length < 100) break;
        }
        return all;
      })());
    }
    if (nameQuery) {
      jobs.push((async () => {
        const data = await throttled("magicapp", 350, () =>
          withDeadline(
            (signal) => fetchJson(
              `https://api.magicapp.org/api/v2/guidelines?name=${encodeURIComponent(nameQuery)}`,
              "MAGICapp", signal,
            ),
            12_000,
            "MAGICapp slow.",
          ),
        );
        return parseMagicList(data);
      })());
    }
    const settled = await Promise.allSettled(jobs);
    const fetched = settled
      .filter((j): j is PromiseFulfilledResult<MagicGuideline[]> => j.status === "fulfilled")
      .flatMap((j) => j.value);
    if (!fetched.length && !list && !stale) {
      const first = settled[0];
      throw first && first.status === "rejected" && first.reason instanceof Error
        ? first.reason
        : new Error("MAGICapp failed.");
    }
    const byCode = new Map<string, MagicGuideline>();
    for (const g of [...(list ?? stale ?? []), ...fetched]) byCode.set(g.shortCode, g);
    list = [...byCode.values()];
    if (fetched.length && jobs.length > (nameQuery ? 1 : 0)) {
      cachedAt = Date.now();
      try {
        storageSet(MAGIC_CACHE_KEY, JSON.stringify({ at: cachedAt, list }));
      } catch { /* cache best-effort */ }
    }
  } catch (e) {
    if (!stale) {
      return {
        items: [],
        error: `MAGICapp public guidelines unavailable (${e instanceof Error ? e.message : "failed"}) — use the MAGICapp link below.`,
        count: null,
        cachedAt: null,
      };
    }
    list = stale;
  }
  const terms = (groups[0] ?? []).filter((t) => t.field !== "mesh").map((t) => t.text);
  const items: EvidenceItem[] = [];
  for (const g of list ?? []) {
    if (/^tutorial/i.test(g.name)) continue;
    const hay = normText(`${g.name} ${g.owner}`);
    const headWord = significantWords(term).slice(-1)[0] ?? "";
    const hit =
      terms.some((t) => termOccurrences(t, g.name, normText(g.name)) > 0 || allWordsIn(t, hay)) ||
      // "Australian Evidence-Based Clinical Guidelines for Diabetes"
      // for a type 2 diabetes search: head noun in an AU/English
      // living-guideline title is a real topic match.
      (headWord.length >= 5 &&
        normText(g.name).includes(` ${headWord} `) &&
        ((g.language ?? "").toLowerCase().startsWith("en") || isAuRelevant(g.owner, "")));
    if (!hit) continue;
    items.push({
      key: `magic:${g.shortCode}`,
      pmid: null, doi: null,
      title: g.name,
      journal: g.owner || "MAGICapp",
      date: g.publishDate, year: g.publishDate.slice(0, 4),
      authors: g.owner, authorList: g.owner ? [g.owner] : [],
      types: ["Practice Guideline"], tier: 1,
      abstract: "",
      url: "https://app.magicapp.org/",
      sources: ["MAGICapp"],
      citedBy: null, citedBySource: null,
      openAccess: true, oaUrl: g.pdf, oaVersion: g.pdf ? "Published guideline PDF" : null,
      au: isAuRelevant(`${g.name} ${g.owner}`, "") || (g.language ?? "").toLowerCase() === "en-au",
      language: g.language,
      affiliation: g.owner,
      meshMajor: [], meshMinor: [], keywords: [],
      relevance: 0, match: "none",
    });
  }
  return { items, error: null, count: (list ?? []).length, cachedAt };
}
