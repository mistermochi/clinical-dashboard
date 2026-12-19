// Europe PMC lane (split from evidence.ts).

import { itemKey } from "./ranking";
import { isAuRelevant, tierFor } from "./region";
import { asArray, asRecord, asString, fetchJson, throttled } from "./transport";
import { type EvidenceItem } from "./types";

export async function fetchEuropePmc(
  query: string,
  signal?: AbortSignal,
): Promise<{ items: EvidenceItem[]; count: number }> {
  const url =
    "https://www.ebi.ac.uk/europepmc/webservices/rest/search" +
    `?query=${encodeURIComponent(query)}&format=json&pageSize=50&resultType=core`;
  const data = asRecord(
    await throttled("europepmc", 500, () => fetchJson(url, "Europe PMC", signal)),
  );
  const count = Number(data["hitCount"]) || 0;
  const results = asArray(asRecord(data["resultList"])["result"]);
  const items: EvidenceItem[] = [];
  for (const raw of results) {
    const rec = asRecord(raw);
    const title = asString(rec["title"]).replace(/\.$/, "");
    if (!title) continue;
    const pmid = asString(rec["pmid"]) || null;
    const doi = asString(rec["doi"]) || null;
    const journalInfo = asRecord(rec["journalInfo"]);
    const journal = asString(asRecord(journalInfo["journal"])["title"]) ||
      asString(asRecord(journalInfo["journal"])["medlineAbbreviation"]);
    const types = asArray(asRecord(rec["pubTypeList"])["pubType"]).map(asString).filter(Boolean);
    const abstract = asString(rec["abstractText"]).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const affiliation = asString(rec["affiliation"]);
    const authors = asString(rec["authorString"]).replace(/\.$/, "");
    const citedBy = typeof rec["citedByCount"] === "number" ? rec["citedByCount"] : null;
    const authorList = asArray(asRecord(rec["authorList"])["author"])
      .map((a) => asString(asRecord(a)["fullName"]))
      .filter(Boolean);
    const fullTexts = asArray(asRecord(rec["fullTextUrlList"])["fullTextUrl"]).map(asRecord);
    const oaPdf = fullTexts.find(
      (f) => asString(f["availabilityCode"]) === "OA" && /pdf/i.test(asString(f["documentStyle"])),
    ) ?? fullTexts.find((f) => asString(f["availabilityCode"]) === "OA");
    const keywords = asArray(asRecord(rec["keywordList"])["keyword"]).map(asString).filter(Boolean);
    const mesh = asArray(asRecord(rec["meshHeadingList"])["meshHeading"]).map(asRecord);
    const meshMajor = mesh
      .filter((m) => asString(m["majorTopic_YN"]) === "Y")
      .map((m) => asString(m["descriptorName"]))
      .filter(Boolean);
    const meshMinor = mesh
      .filter((m) => asString(m["majorTopic_YN"]) !== "Y")
      .map((m) => asString(m["descriptorName"]))
      .filter(Boolean);
    const meshQualifiers = mesh.flatMap((m) =>
      asArray(asRecord(m["meshQualifierList"])["meshQualifier"])
        .map((q) => asString(asRecord(q)["qualifierName"]))
        .filter(Boolean),
    );
    items.push({
      key: itemKey(pmid, doi, title),
      pmid,
      doi,
      title,
      journal,
      date: asString(rec["firstPublicationDate"]),
      year: asString(rec["pubYear"]) || asString(rec["firstPublicationDate"]).slice(0, 4),
      authors: authors.length > 90 ? `${authors.slice(0, 90).trimEnd()}…` : authors,
      types,
      tier: tierFor(types, journal),
      abstract,
      url: pmid
        ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
        : doi
          ? `https://doi.org/${doi}`
          : `https://europepmc.org/article/${asString(rec["source"]) || "MED"}/${asString(rec["id"])}`,
      sources: ["Europe PMC"],
      citedBy,
      citedBySource: citedBy !== null ? "Europe PMC" : null,
      authorList,
      volume: asString(journalInfo["volume"]),
      issue: asString(journalInfo["issue"]),
      pages: asString(rec["pageInfo"]),
      keywords,
      oaUrl: oaPdf ? asString(oaPdf["url"]) || null : null,
      oaVersion: oaPdf ? "Open access PDF" : null,
      retracted: types.some((t) => /retracted/i.test(t)),
      openAccess: asString(rec["isOpenAccess"]) === "Y",
      au: isAuRelevant(`${title} ${abstract} ${affiliation}`, journal),
      language: asString(rec["language"]) || null,
      affiliation,
      meshQualifiers: [...new Set(meshQualifiers)],
      meshMajor,
      meshMinor,
      relevance: 0,
      match: "none",
    });
  }
  return { items, count };
}
