/* Capture-to-note (2026-12-16): a source captured from anywhere —
 * paste, Android share target, iOS Shortcut URL — lands inside an
 * existing note's References/Evidence section through the same
 * update-PR machinery as the basket cite. There are deliberately no
 * source documents: "which notes cite this" is a derived scan of the
 * notes themselves (scanCitedSources), computed on device, never
 * stored. Everything here is pure except fetchCaptureMetadata, whose
 * fetcher is injectable for tests. */
import type { EvidenceItem } from "../../evidence/types";
import { crossrefCheck, obsidianReference } from "../../evidence/citations";
import { domainInfoFor } from "../../evidence/region";
import { parsePubmedRecords } from "../../evidence/pubmed";

import { LANDMARKS, type LandmarkEntry } from "../../evidence/data/landmarks";

/* ---------- parsing what was pasted / shared ---------- */

export type CaptureKind = "doi" | "pmid" | "url" | "quote";

export interface ParsedCapture {
  kind: CaptureKind;
  doi: string | null;
  pmid: string | null;
  url: string | null;
  /** Selected text travelling with the capture, when any. */
  quote: string;
  /** Shared page title (share sheet / Shortcut), when provided. */
  titleHint: string;
}

const DOI_RE = /10\.\d{4,9}\/[^\s)\]}>"']+/;

export function normalizeDoi(raw: string): string {
  return raw
    .trim()
    .replace(/^doi:\s*/i, "")
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/[.,;]+$/, "")
    .toLowerCase();
}

/** Canonical form for duplicate checks: lowercase host, no trailing
 *  slash, no tracking params, no fragment. */
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|ref$)/i.test(key))
        u.searchParams.delete(key);
    }
    const path = u.pathname.replace(/\/+$/, "");
    const query = u.searchParams.toString();
    return `${u.protocol}//${u.host.toLowerCase()}${path}${query ? `?${query}` : ""}`;
  } catch {
    return raw.trim().replace(/\/+$/, "").toLowerCase();
  }
}

function firstUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s)\]}>"']+/i);
  if (!match) return null;
  return match[0].replace(/[.,;]+$/, "");
}

/**
 * Classify pasted/shared text. A DOI or PMID anywhere in the text
 * wins (share sheets often wrap them in prose); a bare URL next;
 * anything else is a quote looking for its source title. Leftover
 * prose around a URL/DOI becomes the quote.
 */
export function parseCaptureInput(
  text: string,
  titleHint = "",
): ParsedCapture {
  const raw = text.trim();
  const hint = titleHint.trim();
  const base: ParsedCapture = {
    kind: "quote",
    doi: null,
    pmid: null,
    url: null,
    quote: "",
    titleHint: hint,
  };
  if (!raw) return base;

  const doiMatch = raw.match(DOI_RE);
  const url = firstUrl(raw);
  const pmidMatch =
    raw.match(/(?:PMID[:\s]*|pubmed\.ncbi\.nlm\.nih\.gov\/)(\d{6,9})/i) ??
    (/^\d{6,9}$/.test(raw) ? [raw, raw] : null);

  const leftover = (token: string) =>
    raw
      .replace(token, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[-–—:]+|[-–—:]+$/g, "")
      .trim();

  if (doiMatch && (!url || /doi\.org/i.test(url))) {
    const doi = normalizeDoi(doiMatch[0]);
    const rest = leftover(url ?? doiMatch[0]);
    return {
      ...base,
      kind: "doi",
      doi,
      url: `https://doi.org/${doi}`,
      quote: rest.length >= 20 ? rest : "",
    };
  }
  if (pmidMatch?.[1]) {
    const pmid = pmidMatch[1];
    const rest = url ? leftover(url) : "";
    return {
      ...base,
      kind: "pmid",
      pmid,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      quote: rest.length >= 20 ? rest : "",
    };
  }
  if (url) {
    const rest = leftover(url);
    return {
      ...base,
      kind: "url",
      url,
      quote: rest.length >= 20 ? rest : "",
    };
  }
  if (doiMatch) {
    const doi = normalizeDoi(doiMatch[0]);
    return { ...base, kind: "doi", doi, url: `https://doi.org/${doi}` };
  }
  return { ...base, kind: "quote", quote: raw };
}

export { shareParamsFromSearch, sharePrefill, shortcutUrlTemplate } from "./share-params";

/* ---------- metadata ---------- */

function baseItem(partial: Partial<EvidenceItem>): EvidenceItem {
  return {
    key: "capture",
    pmid: null,
    doi: null,
    title: "",
    journal: "",
    date: "",
    year: "",
    authors: "",
    types: [],
    tier: 4,
    abstract: "",
    url: "",
    sources: ["Capture"],
    citedBy: null,
    openAccess: false,
    au: false,
    meshMajor: [],
    meshMinor: [],
    relevance: 0,
    match: "none",
    ...partial,
  };
}

type Json = Record<string, unknown>;
const asRecord = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asString = (v: unknown): string => (typeof v === "string" ? v : "");

/** Crossref work message -> EvidenceItem (pure; mock-tested). */
export function crossrefWorkToItem(message: unknown, doi: string): EvidenceItem {
  const m = asRecord(message);
  const title = asString(asArray(m["title"])[0]).replace(/\s+/g, " ").trim();
  const container = asString(asArray(m["container-title"])[0]).trim();
  const authorList = asArray(m["author"])
    .map(asRecord)
    .map((a) => {
      const family = asString(a["family"]).trim();
      const given = asString(a["given"]).trim();
      const initials = given
        .split(/[\s-]+/)
        .map((part) => part.charAt(0).toUpperCase())
        .join("");
      if (family) return initials ? `${family} ${initials}` : family;
      return asString(a["name"]).trim();
    })
    .filter(Boolean);
  const dateParts = asArray(
    asRecord(m["published"] ?? m["issued"])["date-parts"],
  )[0];
  const [year, month, day] = asArray(dateParts).map((n) =>
    typeof n === "number" ? n : Number(n),
  );
  const abstract = asString(m["abstract"])
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const type = asString(m["type"]).replace(/-/g, " ");
  return baseItem({
    key: `doi:${doi}`,
    doi,
    title: title || doi,
    journal: container,
    date:
      year && month
        ? `${year}-${String(month).padStart(2, "0")}-${String(day || 1).padStart(2, "0")}`
        : "",
    year: year ? String(year) : "",
    authors:
      authorList.length > 3
        ? `${authorList.slice(0, 3).join(", ")} et al.`
        : authorList.join(", "),
    authorList,
    types: type ? [type] : [],
    abstract,
    url: `https://doi.org/${doi}`,
    volume: asString(m["volume"]),
    issue: asString(m["issue"]),
    pages: asString(m["page"]),
    publisher: asString(m["publisher"]) || null,
    keywords: asArray(m["subject"]).map(asString).filter(Boolean),
  });
}

/** Registry entry whose URL this is (exact, modulo trailing slash). */
export function landmarkForUrl(url: string): LandmarkEntry | null {
  const wanted = normalizeUrl(url);
  return (
    LANDMARKS.find((entry) => normalizeUrl(entry.url) === wanted) ??
    LANDMARKS.find(
      (entry) => entry.doi && normalizeUrl(url) === `https://doi.org/${entry.doi.toLowerCase()}`,
    ) ??
    null
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Webpage capture: registry match wins, else guideline-domain issuer,
 *  else the domain itself; title stays editable in the sheet. */
export function webCaptureItem(url: string, titleHint: string): EvidenceItem {
  const landmark = landmarkForUrl(url);
  if (landmark) {
    return baseItem({
      key: landmark.doi ? `doi:${landmark.doi}` : `url:${normalizeUrl(url)}`,
      doi: landmark.doi ?? null,
      title: landmark.title,
      year: landmark.year,
      authors: landmark.issuer,
      issuer: landmark.issuer,
      types: ["Guideline"],
      tier: 1,
      url: landmark.url,
      registry: true,
      region: landmark.region,
      verifiedOn: landmark.verifiedOn,
      keywords: landmark.match,
    });
  }
  const domain = domainInfoFor(url);
  const issuer = domain?.issuer ?? hostOf(url);
  return baseItem({
    key: `url:${normalizeUrl(url)}`,
    title: titleHint.trim() || hostOf(url) || url,
    authors: issuer,
    issuer,
    types: domain ? ["Guideline"] : [],
    tier: domain ? 1 : 4,
    url,
    web: true,
    region: domain?.region,
  });
}

/** Quote with no source link yet: title is the user's to name. */
export function quoteCaptureItem(quote: string, titleHint: string): EvidenceItem {
  const firstWords = quote.replace(/\s+/g, " ").trim().split(" ").slice(0, 8).join(" ");
  return baseItem({
    key: `quote:${firstWords.toLowerCase()}`,
    title: titleHint.trim() || firstWords,
    types: ["Captured quote"],
  });
}

export interface CaptureMetadata {
  item: EvidenceItem;
  /** Crossref retraction/correction gate result, when a DOI exists. */
  gate: { flagged: boolean; label: string | null } | null;
  /** Named lookup failure; the capture still proceeds manually. */
  warning: string | null;
}

export type CaptureFetcher = (
  url: string,
  accept?: string,
) => Promise<unknown>;

const defaultFetcher: CaptureFetcher = async (url, accept) => {
  const res = await fetch(url, {
    headers: accept ? { Accept: accept } : undefined,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  return type.includes("json") ? res.json() : res.text();
};

/**
 * Resolve a parsed capture to citation metadata, client-side:
 * DOI -> Crossref, PMID -> PubMed efetch, URL -> registry/domain,
 * quote -> manual title. Then the Crossref retraction gate for any
 * DOI. Lookup failures degrade to an editable manual item with a
 * named warning, never a dead end.
 */
export async function fetchCaptureMetadata(
  parsed: ParsedCapture,
  opts: { email?: string; fetcher?: CaptureFetcher } = {},
): Promise<CaptureMetadata> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  let item: EvidenceItem;
  let warning: string | null = null;

  if (parsed.kind === "doi" && parsed.doi) {
    try {
      const data = asRecord(
        await fetcher(
          `https://api.crossref.org/works/${encodeURIComponent(parsed.doi)}`,
        ),
      );
      item = crossrefWorkToItem(data["message"], parsed.doi);
      if (parsed.titleHint && item.title === parsed.doi)
        item = { ...item, title: parsed.titleHint };
    } catch {
      warning = "Crossref lookup failed — check the title before citing.";
      item = baseItem({
        key: `doi:${parsed.doi}`,
        doi: parsed.doi,
        title: parsed.titleHint || parsed.doi,
        url: `https://doi.org/${parsed.doi}`,
      });
    }
  } else if (parsed.kind === "pmid" && parsed.pmid) {
    try {
      const email = opts.email?.trim();
      const xml = (await fetcher(
        `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${parsed.pmid}&retmode=xml&tool=clinical-notes${email ? `&email=${encodeURIComponent(email)}` : ""}`,
      )) as string;
      const found = parsePubmedRecords(xml)[0];
      if (!found) throw new Error("not found");
      item = { ...found, sources: ["PubMed", "Capture"] };
    } catch {
      warning = "PubMed lookup failed — check the title before citing.";
      item = baseItem({
        key: `pmid:${parsed.pmid}`,
        pmid: parsed.pmid,
        title: parsed.titleHint || `PMID ${parsed.pmid}`,
        url: `https://pubmed.ncbi.nlm.nih.gov/${parsed.pmid}/`,
      });
    }
  } else if (parsed.kind === "url" && parsed.url) {
    item = webCaptureItem(parsed.url, parsed.titleHint);
    if (!parsed.titleHint && !landmarkForUrl(parsed.url))
      warning = "Webpage titles can't be read from the browser — name it below.";
  } else {
    item = quoteCaptureItem(parsed.quote, parsed.titleHint);
  }

  let gate: CaptureMetadata["gate"] = null;
  if (item.doi) {
    if (item.retracted || item.correctionFlag) {
      gate = {
        flagged: true,
        label: item.retracted ? "Retracted" : (item.correctionFlag ?? null),
      };
    } else if (opts.fetcher) {
      // Injected fetcher (tests): the gate reads the same Crossref
      // payload shape crossrefCheck uses, via the fetcher.
      try {
        const data = asRecord(
          await fetcher(
            `https://api.crossref.org/works/${encodeURIComponent(item.doi)}`,
          ),
        );
        const message = asRecord(data["message"]);
        const updates = [
          ...asArray(message["updated-by"]),
          ...asArray(message["update-to"]),
        ].map(asRecord);
        const serious = updates.filter((u) =>
          /retraction|expression_of_concern|correction|erratum/i.test(
            asString(u["type"]),
          ),
        );
        gate = serious.length
          ? {
              flagged: true,
              label: serious
                .map((u) => asString(u["label"]) || asString(u["type"]))
                .join(", "),
            }
          : { flagged: false, label: null };
      } catch {
        gate = {
          flagged: true,
          label: "Crossref retraction check could not be completed",
        };
      }
    } else {
      try {
        const check = await crossrefCheck(item.doi);
        gate = {
          flagged: check.flagged,
          label: check.flagged ? (check.detail ?? check.label) : null,
        };
      } catch {
        gate = {
          flagged: true,
          label: "Crossref retraction check could not be completed",
        };
      }
    }
  }
  return { item, gate, warning };
}

/* ---------- the block that lands in the note ---------- */

/**
 * Markdown inserted into References/Evidence: the existing Obsidian
 * reference format, the captured quote as an indented blockquote
 * under it, and the why-saved line. Quote-only captures (no link)
 * cite as a dated bold title so the quote still has a home.
 */
export function captureBlock(
  item: EvidenceItem,
  opts: { quote?: string; why?: string; today?: string } = {},
): string {
  const quote = (opts.quote ?? "").trim();
  const why = (opts.why ?? "").trim();
  const lines: string[] = [];
  if (item.url || item.doi || item.pmid) {
    lines.push(obsidianReference(item));
  } else {
    const today = opts.today ?? new Date().toISOString().slice(0, 10);
    lines.push(`- **${item.title}** (captured ${today})`);
  }
  if (quote) {
    for (const line of quote.split(/\r?\n/))
      lines.push(`  > ${line.trim()}`);
  }
  if (why) lines.push(`  - Why saved: ${why}`);
  return lines.join("\n");
}

/** evidence_sources label for the frontmatter merge. */
export function evidenceSourceLabel(item: EvidenceItem): string {
  const who = item.issuer ?? item.journal ?? item.authors;
  const parts = [who, item.title, item.year].filter(Boolean);
  const label = parts.join(" — ");
  if (item.doi) return `${label} (doi:${item.doi})`;
  if (item.url) return `${label} (${item.url})`;
  return label;
}

/** Named duplicate warning when the target already cites this. */
export function duplicateInNote(
  noteText: string,
  item: EvidenceItem,
): string | null {
  const haystack = noteText.toLowerCase();
  if (item.doi && haystack.includes(item.doi.toLowerCase()))
    return `Already cited in this note (doi:${item.doi}).`;
  if (
    item.pmid &&
    (haystack.includes(`pubmed.ncbi.nlm.nih.gov/${item.pmid}`) ||
      new RegExp(`pmid[:\\s]*${item.pmid}\\b`, "i").test(noteText))
  )
    return `Already cited in this note (PMID ${item.pmid}).`;
  if (item.url && !item.doi) {
    const wanted = normalizeUrl(item.url);
    const urls = noteText.match(/https?:\/\/[^\s)\]}>"']+/gi) ?? [];
    if (urls.some((u) => normalizeUrl(u.replace(/[.,;]+$/, "")) === wanted))
      return "Already cited in this note (same URL).";
  }
  return null;
}

/* ---------- which note does it belong to ---------- */

export interface SuggestableNote {
  slug: string;
  title: string;
  repoPath: string;
  aliases: string[];
  keywords: string;
}

export interface NoteSuggestion {
  note: SuggestableNote;
  score: number;
  reasons: string[];
}

const STOP = new Set([
  "the", "and", "for", "with", "from", "that", "this", "are", "was",
  "were", "has", "have", "not", "but", "can", "all", "any", "per",
  "via", "use", "using", "used", "study", "trial", "patients",
  "patient", "adults", "adult", "management", "treatment", "care",
  "guideline", "guidelines", "review", "systematic", "meta",
  "analysis", "randomized", "randomised", "clinical", "practice",
]);

function words(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOP.has(w)),
    ),
  ];
}

function phraseIn(phrase: string, haystack: string): boolean {
  const p = phrase.toLowerCase().trim();
  if (p.length < 3) return false;
  return new RegExp(
    `(^|[^a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`,
    "i",
  ).test(haystack);
}

/**
 * Deterministic target suggestions: exact title/alias phrase in the
 * source title/abstract/MeSH scores highest, MeSH descriptor equal
 * to a note title/alias next, then shared concept words. Top 3 with
 * the reasons shown — the user always confirms.
 */
export function suggestNotes(
  item: EvidenceItem,
  quote: string,
  notes: SuggestableNote[],
): NoteSuggestion[] {
  const titleText = item.title.toLowerCase();
  const bodyText =
    `${item.title} ${item.abstract} ${item.meshMajor.join(" ")} ${item.meshMinor.join(" ")} ${(item.keywords ?? []).join(" ")} ${quote}`.toLowerCase();
  const mesh = [...item.meshMajor, ...item.meshMinor].map((m) =>
    m.toLowerCase(),
  );
  const conceptWords = new Set(words(`${item.title} ${quote}`));

  const scored: NoteSuggestion[] = [];
  for (const note of notes) {
    let score = 0;
    const reasons: string[] = [];
    const names = [note.title, ...note.aliases].filter(Boolean);
    for (const name of names) {
      const isTitle = name === note.title;
      if (mesh.includes(name.toLowerCase())) {
        score += 40;
        reasons.push(`MeSH: ${name}`);
      } else if (phraseIn(name, titleText)) {
        score += isTitle ? 50 : 35;
        reasons.push(isTitle ? "Title match" : `Alias “${name}”`);
      } else if (phraseIn(name, bodyText)) {
        score += isTitle ? 20 : 12;
        reasons.push(isTitle ? "Named in source" : `Alias “${name}”`);
      }
    }
    const shared = words(`${note.title} ${note.aliases.join(" ")} ${note.keywords}`)
      .filter((w) => conceptWords.has(w));
    if (shared.length) {
      score += Math.min(shared.length, 4) * 4;
      if (!reasons.length)
        reasons.push(`Shares: ${shared.slice(0, 3).join(", ")}`);
    }
    if (score > 0)
      scored.push({ note, score, reasons: [...new Set(reasons)].slice(0, 2) });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title))
    .slice(0, 3);
}

/* ---------- derived cited-sources view ---------- */

export interface CitedSource {
  /** doi:… / pmid:… / url:… identity. */
  key: string;
  doi: string | null;
  pmid: string | null;
  url: string;
  /** Reference line text as written in the first citing note. */
  label: string;
  citing: { slug: string; title: string; repoPath: string }[];
}

export interface CitableNote {
  slug: string;
  title: string;
  repoPath: string;
  /** Loaded body/raw; notes without one are skipped, never guessed. */
  text: string | null;
}

const URL_RE = /https?:\/\/[^\s)\]}>"']+/gi;

function referenceLabel(line: string): string {
  return line
    .replace(/^\s*[-*]\s+/, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/**
 * Scan loaded note bodies for DOIs / PMIDs / URLs and group by
 * source with citing-note backlinks. The notes are the only record,
 * so this can never go stale: per-note extraction is cached against
 * the exact body text and recomputed the moment that text changes,
 * which keeps re-scans (every indexing batch, every render of the
 * always-mounted Evidence tab) proportional to what changed.
 */
interface CitedEntry {
  key: string;
  doi: string | null;
  pmid: string | null;
  url: string;
  label: string;
}
const citedScanCache = new Map<string, { text: string; entries: CitedEntry[] }>();

function citedEntriesFor(note: CitableNote): CitedEntry[] {
  if (!note.text) return [];
  const cached = citedScanCache.get(note.repoPath);
  if (cached && cached.text === note.text) return cached.entries;
  const entries: CitedEntry[] = [];
  const seenInNote = new Set<string>();
  const add = (entry: CitedEntry) => {
    if (seenInNote.has(entry.key)) return;
    seenInNote.add(entry.key);
    entries.push(entry);
  };
  for (const line of note.text.split(/\r?\n/)) {
    // Most lines cite nothing; skip the three regex scans for them.
    if (!/10\.|pmid|pubmed|https?:/i.test(line)) continue;
    const dois = [...line.matchAll(/10\.\d{4,9}\/[^\s)\]}>"']+/g)].map(
      (m) => normalizeDoi(m[0]),
    );
    const pmids = [
      ...line.matchAll(
        /(?:PMID[:\s]*|pubmed\.ncbi\.nlm\.nih\.gov\/)(\d{6,9})/gi,
      ),
    ].map((m) => m[1] ?? "");
    const urls = [...line.matchAll(URL_RE)].map((m) =>
      m[0].replace(/[.,;]+$/, ""),
    );
    const seenOnLine = new Set<string>();
    for (const doi of dois) {
      if (seenOnLine.has(`doi:${doi}`)) continue;
      seenOnLine.add(`doi:${doi}`);
      add({
        key: `doi:${doi}`,
        doi,
        pmid: null,
        url: `https://doi.org/${doi}`,
        label: referenceLabel(line) || `doi:${doi}`,
      });
    }
    for (const pmid of pmids) {
      if (!pmid || seenOnLine.has(`pmid:${pmid}`)) continue;
      // A PubMed URL on a DOI line is the same source, not two.
      if (dois.length) continue;
      seenOnLine.add(`pmid:${pmid}`);
      add({
        key: `pmid:${pmid}`,
        doi: null,
        pmid,
        url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        label: referenceLabel(line) || `pmid:${pmid}`,
      });
    }
    for (const url of urls) {
      if (/doi\.org\/10\./i.test(url)) continue;
      if (/pubmed\.ncbi\.nlm\.nih\.gov\/\d+/i.test(url)) continue;
      const key = `url:${normalizeUrl(url)}`;
      if (seenOnLine.has(key)) continue;
      seenOnLine.add(key);
      add({
        key,
        doi: null,
        pmid: null,
        url,
        label: referenceLabel(line) || key,
      });
    }
  }
  citedScanCache.set(note.repoPath, { text: note.text, entries });
  return entries;
}

export function scanCitedSources(notes: CitableNote[]): CitedSource[] {
  const byKey = new Map<string, CitedSource>();
  for (const note of notes) {
    for (const entry of citedEntriesFor(note)) {
      const existing = byKey.get(entry.key);
      if (existing) {
        if (!existing.citing.some((c) => c.repoPath === note.repoPath))
          existing.citing.push({
            slug: note.slug,
            title: note.title,
            repoPath: note.repoPath,
          });
        continue;
      }
      byKey.set(entry.key, {
        ...entry,
        citing: [{ slug: note.slug, title: note.title, repoPath: note.repoPath }],
      });
    }
  }
  // Bound the cache to the current vault so removed notes' bodies
  // are not retained.
  if (citedScanCache.size > notes.length) {
    const present = new Set(notes.map((n) => n.repoPath));
    for (const path of citedScanCache.keys())
      if (!present.has(path)) citedScanCache.delete(path);
  }
  return [...byKey.values()].sort(
    (a, b) =>
      b.citing.length - a.citing.length || a.label.localeCompare(b.label),
  );
}
