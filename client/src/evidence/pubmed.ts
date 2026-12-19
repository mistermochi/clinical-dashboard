// PubMed lane: esearch/efetch, record parsing, abstract+MeSH enrichment (split from evidence.ts).

import { buildPubmedQuery } from "./query";
import { itemKey } from "./ranking";
import { isAuRelevant, tierFor } from "./region";
import { asArray, asRecord, asString, fetchJson, MONTH_NUM, throttled, TOOL } from "./transport";
import { type EvidenceGroups, type EvidenceItem, type EvidenceTypeFilter, type ScholarFilter } from "./types";

export const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

export function eutilsIdParams(email: string): string {
  return `tool=${TOOL}${email ? `&email=${encodeURIComponent(email)}` : ""}`;
}

async function pubmedSearchIds(
  query: string,
  email: string,
  sort: "relevance" | "pub_date",
  retmax: number,
): Promise<{ ids: string[]; count: number; translation: string | null }> {
  const search = asRecord(
    await throttled("eutils", 350, () =>
      fetchJson(
        `${EUTILS}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmode=json&retmax=${retmax}&sort=${sort}&${eutilsIdParams(email)}`,
        "PubMed",
      ),
    ),
  );
  const result = asRecord(search["esearchresult"]);
  const ids = asArray(result["idlist"]).map(asString).filter(Boolean);
  return {
    ids,
    count: Number(asString(result["count"])) || ids.length,
    translation: asString(result["querytranslation"]) || null,
  };
}

/**
 * PubMed, fetched per evidence-type lane with sort=relevance
 * EXPLICITLY (never pub_date in the main ranking — newest is a
 * separate client sort), retmax 60 per lane, then one batched efetch
 * for full records (abstract, MeSH major/minor, publication types,
 * DOI/PMC, keywords). Calls serialised >=350ms apart (3 req/s no-key).
 */
export async function fetchPubmed(
  groups: EvidenceGroups,
  types: EvidenceTypeFilter[],
  fromDate: string,
  email: string,
  guidelineFromDate?: string,
  scholarFilters: ScholarFilter[] = [],
): Promise<{
  items: EvidenceItem[];
  typeCounts: (number | null)[];
  translations: (string | null)[];
  errors: string[];
}> {
  const typeQueries: EvidenceTypeFilter[][] = types.length
    ? types.map((t) => [t])
    : [[]];
  const jobs = typeQueries.map((typeQuery, index) => ({
    index,
    run: () =>
      pubmedSearchIds(
        buildPubmedQuery(
          groups,
          typeQuery,
          typeQuery[0] === "guideline" && guidelineFromDate
            ? guidelineFromDate
            : fromDate,
          scholarFilters,
        ),
        email,
        "relevance",
        // Landmark lane fetches deeper: older comprehensive guidelines
        // must not be crowded out by recent narrow ones.
        typeQuery[0] === "guideline" ? 80 : 60,
      ),
  }));
  const settled = await Promise.allSettled(jobs.map((job) => job.run()));
  const ids = new Set<string>();
  const typeCounts: (number | null)[] = typeQueries.map(() => null);
  const translations: (string | null)[] = typeQueries.map(() => null);
  const errors: string[] = [];
  let anySuccess = false;
  settled.forEach((outcome, jobIndex) => {
    const job = jobs[jobIndex];
    if (!job) return;
    if (outcome.status === "fulfilled") {
      anySuccess = true;
      for (const id of outcome.value.ids) ids.add(id);
      typeCounts[job.index] = outcome.value.count;
      translations[job.index] ??= outcome.value.translation;
    } else {
      errors.push(
        outcome.reason instanceof Error ? outcome.reason.message : "PubMed failed.",
      );
    }
  });
  if (!anySuccess) throw new Error(errors[0] ?? "PubMed failed.");
  const items = ids.size ? await pubmedRecords([...ids], email) : [];
  return { items, typeCounts, translations, errors: [...new Set(errors)] };
}

function xmlTag(fragment: string, tag: string): string {
  const m = fragment.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? xmlText(m[1] ?? "") : "";
}

/** Full PubMed records from efetch XML. */
export function parsePubmedRecords(xml: string): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  for (const article of xml.split(/<PubmedArticle>/).slice(1)) {
    const pmid = article.match(/<PMID[^>]*>(\d+)<\/PMID>/)?.[1];
    if (!pmid) continue;
    const title = xmlTag(article, "ArticleTitle").replace(/\.$/, "");
    if (!title) continue;
    const journal = xmlTag(article, "Title") || xmlTag(article, "ISOAbbreviation");
    const types = [...article.matchAll(/<PublicationType[^>]*>([\s\S]*?)<\/PublicationType>/g)]
      .map((m) => xmlText(m[1] ?? "")).filter(Boolean);
    const authorList: string[] = [];
    for (const m of article.matchAll(/<Author[\s>]([\s\S]*?)<\/Author>/g)) {
      const frag = m[1] ?? "";
      const collective = xmlTag(frag, "CollectiveName");
      if (collective) { authorList.push(collective); continue; }
      const last = xmlTag(frag, "LastName");
      const initials = xmlTag(frag, "Initials");
      if (last) authorList.push(initials ? `${last} ${initials}` : last);
    }
    const detail = parsePubmedXml(`<PubmedArticle>${article}`).get(pmid);
    const doiMatch = article.match(/<ELocationID EIdType="doi"[^>]*>([^<]+)<\/ELocationID>/)
      ?? article.match(/<ArticleId IdType="doi">([^<]+)<\/ArticleId>/);
    const doi = doiMatch ? decodeXmlEntities(doiMatch[1] ?? "").trim() : null;
    const pmc = article.match(/<ArticleId IdType="pmc">([^<]+)<\/ArticleId>/)?.[1];
    const year = xmlTag(article, "Year") || (article.match(/<MedlineDate>(\d{4})/)?.[1] ?? "");
    const monthRaw = xmlTag(article, "Month");
    const month = MONTH_NUM[monthRaw.slice(0, 3).toLowerCase()] ?? ( /^\d{1,2}$/.test(monthRaw) ? monthRaw.padStart(2, "0") : "");
    const day = xmlTag(article, "Day");
    const date = year && month ? `${year}-${month}-${day ? day.padStart(2, "0") : "01"}` : "";
    const keywords = [...article.matchAll(/<Keyword[^>]*>([\s\S]*?)<\/Keyword>/g)]
      .map((m) => xmlText(m[1] ?? "")).filter(Boolean);
    const retracted = types.some((t) => /retracted publication/i.test(t))
      || /RefType="RetractionIn"/.test(article);
    const correction = /RefType="(CorrectionIn|ErratumIn|ExpressionOfConcernIn)"/.test(article)
      ? "Correction / concern notice" : null;
    const language = xmlTag(article, "Language") || null;
    const affiliation = [...article.matchAll(/<Affiliation>([\s\S]*?)<\/Affiliation>/g)]
      .map((m) => xmlText(m[1] ?? "")).filter(Boolean).slice(0, 8).join(" ");
    items.push({
      key: itemKey(pmid, doi, title),
      pmid, doi, title, journal, date, year,
      authors: authorList.length > 3 ? `${authorList.slice(0, 3).join(", ")} et al.` : authorList.join(", "),
      authorList,
      types,
      tier: tierFor(types, journal),
      abstract: detail?.abstract ?? "",
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      sources: ["PubMed"],
      citedBy: null,
      citedBySource: null,
      openAccess: Boolean(pmc),
      oaUrl: pmc ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmc}/` : null,
      oaVersion: pmc ? "Open access copy" : null,
      au: isAuRelevant(`${title} ${detail?.abstract ?? ""} ${affiliation}`, journal),
      language,
      affiliation,
      meshQualifiers: detail?.meshQualifiers ?? [],
      meshMajor: detail?.meshMajor ?? [],
      meshMinor: detail?.meshMinor ?? [],
      volume: xmlTag(article, "Volume"),
      issue: xmlTag(article, "Issue"),
      pages: xmlTag(article, "MedlinePgn"),
      keywords,
      retracted,
      correctionFlag: correction,
      relevance: 0,
      match: "none",
    });
  }
  return items;
}

export async function pubmedRecords(ids: string[], email: string): Promise<EvidenceItem[]> {
  const items: EvidenceItem[] = [];
  for (let at = 0; at < ids.length; at += 100) {
    const chunk = ids.slice(at, at + 100);
    const xml = (await throttled("eutils", 350, () =>
      fetchJson(
        `${EUTILS}/efetch.fcgi?db=pubmed&id=${chunk.join(",")}&retmode=xml&${eutilsIdParams(email)}`,
        "PubMed",
        undefined,
        true,
      ),
    )) as string;
    items.push(...parsePubmedRecords(xml));
  }
  return items;
}

/* ---------- PubMed efetch: abstracts + MeSH for verification ---------- */

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlText(fragment: string): string {
  return decodeXmlEntities(fragment.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export interface PubmedRecordDetail {
  abstract: string;
  meshMajor: string[];
  meshMinor: string[];
  meshQualifiers: string[];
}

/** Parse efetch XML (abstracts + MeSH headings) by PMID. Regex-based
 *  so it runs identically in the browser and in tests. */
export function parsePubmedXml(xml: string): Map<string, PubmedRecordDetail> {
  const out = new Map<string, PubmedRecordDetail>();
  for (const article of xml.split(/<PubmedArticle>/).slice(1)) {
    const pmid = article.match(/<PMID[^>]*>(\d+)<\/PMID>/)?.[1];
    if (!pmid) continue;
    const abstractParts: string[] = [];
    for (const match of article.matchAll(
      /<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g,
    )) {
      const label = match[1]?.match(/Label="([^"]+)"/)?.[1];
      const text = xmlText(match[2] ?? "");
      if (text) abstractParts.push(label ? `${label}: ${text}` : text);
    }
    const meshMajor: string[] = [];
    const meshMinor: string[] = [];
    const meshQualifiers: string[] = [];
    for (const match of article.matchAll(
      /<MeshHeading>([\s\S]*?)<\/MeshHeading>/g,
    )) {
      const heading = match[1] ?? "";
      const descriptor = heading.match(
        /<DescriptorName([^>]*)>([\s\S]*?)<\/DescriptorName>/,
      );
      if (!descriptor) continue;
      const name = xmlText(descriptor[2] ?? "");
      if (!name) continue;
      if (/MajorTopicYN="Y"/.test(descriptor[1] ?? "")) meshMajor.push(name);
      else meshMinor.push(name);
      for (const q of heading.matchAll(/<QualifierName[^>]*>([\s\S]*?)<\/QualifierName>/g)) {
        const qname = xmlText(q[1] ?? "");
        if (qname) meshQualifiers.push(qname);
      }
    }
    out.set(pmid, {
      abstract: abstractParts.join("\n"),
      meshMajor,
      meshMinor,
      meshQualifiers: [...new Set(meshQualifiers)],
    });
  }
  return out;
}

/**
 * Fill in abstracts/MeSH for PubMed items that have none (esummary
 * carries neither). Used on widened steps, where a match may be
 * MeSH-indexing only and must be verified rather than assumed.
 * Failure is non-fatal: items keep the unverified MeSH-band score.
 */
export async function enrichPubmedDetails(
  items: EvidenceItem[],
  email: string,
): Promise<EvidenceItem[]> {
  const needIds = [
    ...new Set(
      items.filter((i) => i.pmid && !i.abstract).map((i) => i.pmid as string),
    ),
  ].slice(0, 100);
  if (!needIds.length) return items;
  const details = new Map<string, PubmedRecordDetail>();
  try {
    for (let at = 0; at < needIds.length; at += 50) {
      const chunk = needIds.slice(at, at + 50);
      const xml = (await throttled("eutils", 350, () =>
        fetchJson(
          `${EUTILS}/efetch.fcgi?db=pubmed&id=${chunk.join(",")}&rettype=abstract&retmode=xml&${eutilsIdParams(email)}`,
          "PubMed",
          undefined,
          true,
        ),
      )) as string;
      for (const [pmid, detail] of parsePubmedXml(xml)) details.set(pmid, detail);
    }
  } catch {
    return items;
  }
  if (!details.size) return items;
  return items.map((item) => {
    const detail = item.pmid ? details.get(item.pmid) : undefined;
    if (!detail) return item;
    return {
      ...item,
      abstract: item.abstract || detail.abstract,
      meshMajor: [...new Set([...item.meshMajor, ...detail.meshMajor])],
      meshMinor: [...new Set([...item.meshMinor, ...detail.meshMinor])],
      meshQualifiers: [...new Set([...(item.meshQualifiers ?? []), ...detail.meshQualifiers])],
      au: item.au || isAuRelevant(detail.abstract, item.journal),
    };
  });
}
