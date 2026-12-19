// Crossref check, citations, cited-by/similar/seeds (split from evidence.ts).

import { normKey } from "./concepts";
import { EUTILS, eutilsIdParams, pubmedRecords } from "./pubmed";
import { dedupeEvidence, itemKey, rankEvidence } from "./ranking";
import { asArray, asRecord, asString, fetchJson, throttled, withDeadline } from "./transport";
import { type EvidenceGroups, type EvidenceItem } from "./types";

/* ---------- Crossref retraction/correction check ---------- */

export interface CrossrefCheck {
  flagged: boolean;
  label: string | null;
  detail: string | null;
}

/** Single-DOI Crossref check for updated-by notices (retraction,
 *  correction, expression of concern) before citing/saving. */
export async function crossrefCheck(doi: string): Promise<CrossrefCheck> {
  const data = asRecord(
    await throttled("crossref", 350, () =>
      withDeadline(
        (signal) => fetchJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, "Crossref", signal),
        10_000,
        "Crossref slow.",
      ),
    ),
  );
  const message = asRecord(data["message"]);
  const updates = [...asArray(message["updated-by"]), ...asArray(message["update-to"])].map(asRecord);
  const serious = updates.filter((u) =>
    /retraction|expression_of_concern|correction|erratum/i.test(asString(u["type"])),
  );
  if (!serious.length) return { flagged: false, label: null, detail: null };
  const labels = [...new Set(serious.map((u) => asString(u["label"]) || asString(u["type"])))];
  return {
    flagged: true,
    label: labels.join(", "),
    detail: serious
      .map((u) => `${asString(u["label"]) || asString(u["type"])} (${asString(u["source"]) || "Crossref"})`)
      .join("; "),
  };
}

/* ---------- citations ---------- */

function citationAuthors(item: EvidenceItem): string {
  const list = item.authorList?.length ? item.authorList : item.authors ? [item.authors.replace(/ et al\.$/, "")] : [];
  if (!list.length) return "";
  if (list.length > 6) return `${list.slice(0, 6).join(", ")}, et al.`;
  return list.join(", ");
}

function accessedLabel(): string {
  return new Date().toLocaleDateString("en-AU", {
    day: "numeric", month: "short", year: "numeric",
  });
}

/** Vancouver-style reference, generated locally from metadata.
 *  Registry web guidelines cite as issuer + title + year + URL +
 *  accessed date (plus DOI when the guideline has one). */
export function vancouverCitation(item: EvidenceItem): string {
  if (item.registry || item.web) {
    const issuer = item.issuer ?? citationAuthors(item);
    return [
      issuer ? `${issuer}.` : "",
      item.title.endsWith(".") ? item.title : `${item.title}.`,
      item.year ? `${item.year}.` : "",
      item.doi ? `doi:${item.doi}.` : "",
      `Available from: ${item.url} [accessed ${accessedLabel()}].`,
    ].filter(Boolean).join(" ");
  }
  const authors = citationAuthors(item);
  const parts = [
    authors ? (authors.endsWith(".") ? authors : `${authors}.`) : "",
    item.title.endsWith(".") ? item.title : `${item.title}.`,
    item.journal ? `${item.journal}.` : "",
    item.year ? `${item.year}${item.volume ? `;${item.volume}` : ""}${item.issue ? `(${item.issue})` : ""}${item.pages ? `:${item.pages}` : ""}.` : "",
    item.doi ? `doi:${item.doi}` : item.pmid ? `PMID: ${item.pmid}` : "",
  ].filter(Boolean);
  return parts.join(" ");
}

/** Obsidian-ready markdown reference. */
export function obsidianReference(item: EvidenceItem): string {
  if (item.registry || item.web) {
    const issuer = item.issuer ?? citationAuthors(item);
    const lines = [
      `- ${issuer ? `${issuer}. ` : ""}[${item.title}](${item.url}).${item.year ? ` ${item.year}.` : ""} Accessed ${accessedLabel()}.`,
    ];
    if (item.doi) lines.push(`  - DOI: [${item.doi}](https://doi.org/${item.doi})`);
    return lines.join("\n");
  }
  const link = item.doi ? `https://doi.org/${item.doi}` : item.url;
  const lines = [
    `- ${citationAuthors(item)}${citationAuthors(item) ? ". " : ""}[${item.title}](${link}). *${item.journal}* ${item.year}.`,
  ];
  if (item.doi) lines.push(`  - DOI: [${item.doi}](https://doi.org/${item.doi})`);
  if (item.pmid) lines.push(`  - PMID: [${item.pmid}](https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/)`);
  return lines.join("\n");
}

/** Basket bulk copy: numbered Vancouver reference list. */
export function numberedVancouverList(items: EvidenceItem[]): string {
  return items.map((item, i) => `${i + 1}. ${vancouverCitation(item)}`).join("\n");
}

/** Basket bulk copy / cite-all payload: Obsidian markdown references. */
export function obsidianReferenceList(items: EvidenceItem[]): string {
  return items.map((item) => obsidianReference(item)).join("\n");
}

function bibtexKey(item: EvidenceItem): string {
  const first = (item.authorList?.[0] ?? item.authors ?? "ref").split(/[\s,]+/)[0]?.toLowerCase().replace(/[^a-z]/g, "") || "ref";
  const word = normKey(item.title).split(" ").find((w) => w.length > 3) ?? "study";
  return `${first}${item.year || ""}${word}`;
}

/** BibTeX: Crossref transform when a DOI exists, else generated locally. */
export async function bibtexCitation(item: EvidenceItem): Promise<string> {
  if (item.doi) {
    try {
      const text = (await throttled("crossref", 350, () =>
        withDeadline(
          (signal) => fetchJson(
            `https://api.crossref.org/works/${encodeURIComponent(item.doi ?? "")}/transform/application/x-bibtex`,
            "Crossref", signal, true, { Accept: "application/x-bibtex" },
          ),
          10_000, "Crossref slow.",
        ),
      )) as string;
      if (text.trim().startsWith("@")) return text.trim();
    } catch { /* fall through to local */ }
  }
  if ((item.registry || item.web) && !item.doi) {
    const fields: [string, string][] = [
      ["author", item.issuer ?? item.authors],
      ["title", item.title],
      ["year", item.year],
      ["howpublished", `\\url{${item.url}}`],
      ["note", `Accessed ${accessedLabel()}`],
    ];
    const body = fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n");
    return `@misc{${bibtexKey(item)},\n${body}\n}`;
  }
  const fields: [string, string][] = [
    ["author", (item.authorList?.length ? item.authorList : [item.authors]).join(" and ")],
    ["title", item.title],
    ["journal", item.journal],
    ["year", item.year],
    ["volume", item.volume ?? ""],
    ["number", item.issue ?? ""],
    ["pages", (item.pages ?? "").replace(/-/g, "--")],
    ["doi", item.doi ?? ""],
    ["pmid", item.pmid ?? ""],
    ["url", item.doi ? `https://doi.org/${item.doi}` : item.url],
  ];
  const body = fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n");
  return `@article{${bibtexKey(item)},\n${body}\n}`;
}

/* ---------- cited-by / similar / seeds ---------- */

/** PMIDs and DOIs already cited in a note body (seed citations). */
export function extractSeedCitations(body: string): { pmids: string[]; dois: string[] } {
  const pmids = [...new Set([...body.matchAll(/(?:PMID[:\s]*|pubmed\.ncbi\.nlm\.nih\.gov\/)(\d{6,9})/gi)].map((m) => m[1] ?? ""))].filter(Boolean);
  const dois = [...new Set([...body.matchAll(/10\.\d{4,9}\/[^\s)\]}>"']+/g)].map((m) => (m[0] ?? "").replace(/[.,;]+$/, "")))].filter(Boolean);
  return { pmids: pmids.slice(0, 10), dois: dois.slice(0, 10) };
}

/**
 * Cited-by / Similar expansion through the same ranking: PubMed elink
 * (citedin / neighbor_score) + Europe PMC citations, deduped and
 * centrality-ranked against the current query groups.
 */
export async function fetchRelated(
  item: EvidenceItem,
  kind: "cited-by" | "similar",
  groups: EvidenceGroups,
  email: string,
): Promise<EvidenceItem[]> {
  const items: EvidenceItem[] = [];
  const jobs: Promise<void>[] = [];
  if (item.pmid) {
    jobs.push((async () => {
      const linkname = kind === "cited-by" ? "pubmed_pubmed_citedin" : "pubmed_pubmed";
      const data = asRecord(await throttled("eutils", 350, () =>
        withDeadline((signal) => fetchJson(
          `${EUTILS}/elink.fcgi?dbfrom=pubmed&db=pubmed&id=${item.pmid}&linkname=${linkname}&retmode=json&${eutilsIdParams(email)}`,
          "PubMed", signal,
        ), 12_000, "PubMed slow."),
      ));
      const linksets = asArray(data["linksets"]).map(asRecord);
      const ids: string[] = [];
      for (const set of linksets) {
        for (const db of asArray(set["linksetdbs"]).map(asRecord)) {
          for (const link of asArray(db["links"])) {
            const id = typeof link === "string" ? link : asString(asRecord(link)["id"]);
            if (id && id !== item.pmid) ids.push(id);
          }
        }
      }
      if (ids.length) items.push(...await pubmedRecords(ids.slice(0, 30), email));
    })());
  }
  if (kind === "cited-by" && item.pmid) {
    jobs.push((async () => {
      const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/MED/${item.pmid}/citations?format=json&pageSize=25`;
      const data = asRecord(await throttled("europepmc", 500, () =>
        withDeadline((signal) => fetchJson(url, "Europe PMC", signal), 10_000, "Europe PMC slow."),
      ));
      for (const raw of asArray(asRecord(data["citationList"])["citation"])) {
        const rec = asRecord(raw);
        const title = asString(rec["title"]).replace(/\.$/, "");
        const pmid = asString(rec["id"]) || null;
        if (!title) continue;
        items.push({
          key: itemKey(pmid, null, title), pmid, doi: null, title,
          journal: asString(rec["journalAbbreviation"]),
          date: "", year: String(rec["pubYear"] ?? ""),
          authors: asString(rec["authorString"]), authorList: [],
          types: [], tier: 4, abstract: "",
          url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : item.url,
          sources: ["Europe PMC"], citedBy: typeof rec["citedByCount"] === "number" ? rec["citedByCount"] : null,
          citedBySource: "Europe PMC", openAccess: false,
          au: false, meshMajor: [], meshMinor: [], keywords: [],
          relevance: 0, match: "none",
        });
      }
    })());
  }
  const settled = await Promise.allSettled(jobs);
  if (!items.length && settled.every((j) => j.status === "rejected")) {
    const first = settled[0];
    throw first && first.status === "rejected" && first.reason instanceof Error
      ? first.reason : new Error("Related lookup failed.");
  }
  return rankEvidence(dedupeEvidence(items), groups).items.slice(0, 15);
}
