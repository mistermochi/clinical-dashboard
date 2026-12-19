// Query assembly + Scholar operators + per-source query builders (split from evidence.ts).

import { normKey, significantWords } from "./concepts";
import { isAbbreviation, normText } from "./text";
import { type EvidenceConcept, type EvidenceGroups, type EvidenceItem, type EvidenceTerm, type EvidenceTermField, type EvidenceTypeFilter, type ScholarFilter, type ScholarFilterKind, type ScholarParse } from "./types";

/* ---------- query assembly ---------- */

/**
 * The editable query box holds plain Boolean groups:
 *   ("Gestational diabetes" OR "GDM" OR "Diabetes, Gestational"[MeSH])
 *   AND ("Metformin")
 * `[MeSH]` searches the descriptor, `[all words]` ANDs the term's
 * significant words in title/abstract (widen step 3). Chips rewrite
 * the box; hand edits are parsed back into groups, so both source
 * syntaxes always come from exactly what the clinician sees.
 */
export function formatTermText(term: EvidenceTerm): string {
  if (term.field === "mesh") return `"${term.text}"[MeSH]`;
  if (term.field === "words") return `"${term.text}"[all words]`;
  return `"${term.text}"`;
}

export function queryTextFromGroups(groups: EvidenceGroups): string {
  return groups
    .filter((g) => g.length)
    .map((g) => `(${g.map(formatTermText).join(" OR ")})`)
    .join(" AND ");
}

export function queryTextFromConcepts(
  concepts: EvidenceConcept[],
  on: ReadonlySet<string>,
): string {
  const condition = concepts
    .filter((c) => c.kind !== "link" && on.has(c.id))
    .map((c) => ({ text: c.label, field: c.field }));
  const links = concepts
    .filter((c) => c.kind === "link" && on.has(c.id))
    .map((c) => ({ text: c.label, field: c.field }));
  return queryTextFromGroups([condition, links]);
}

/** Split on AND outside quotes. */
function splitAndGroups(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (ch === '"') inQuotes = !inQuotes;
    if (
      !inQuotes &&
      /^AND\b/i.test(text.slice(i)) &&
      (i === 0 || /\s|\)/.test(text[i - 1] ?? ""))
    ) {
      parts.push(current);
      current = "";
      i += 2; // skip "ND"; loop adds the third char position
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function fieldFromSuffix(suffix: string | undefined): EvidenceTermField {
  const s = (suffix ?? "").toLowerCase();
  if (s === "mesh" || s === "mh") return "mesh";
  if (s === "all words" || s === "words") return "words";
  return "tiab";
}

/** Parse the editable box into AND-groups of OR-terms. */
export function parseQueryText(text: string): EvidenceGroups {
  const groups: EvidenceGroups = [];
  for (const part of splitAndGroups(text)) {
    const terms: EvidenceTerm[] = [];
    const quoted = [...part.matchAll(/"([^"]+)"\s*(?:\[(mesh|mh|all words|words|tiab)\])?/gi)];
    if (quoted.length) {
      for (const match of quoted) {
        const term = (match[1] ?? "").trim();
        if (term) terms.push({ text: term, field: fieldFromSuffix(match[2]) });
      }
    } else {
      for (const piece of part.split(/\bOR\b/i)) {
        const suffix = piece.match(/\[(mesh|mh|all words|words|tiab)\]\s*$/i);
        const term = piece
          .replace(/\[(mesh|mh|all words|words|tiab)\]\s*$/i, "")
          .replace(/[()]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (term) terms.push({ text: term, field: fieldFromSuffix(suffix?.[1]) });
      }
    }
    if (terms.length) groups.push(terms);
  }
  return groups;
}

/* ---------- Scholar operators (free-text query box) ---------- */

interface ScholarSpan extends ScholarFilter { start: number; end: number }

const OPERATOR_HEAD = /^(title|author|journal|year):/i;
const NEXT_OPERATOR = /\s+(?=(?:title|author|journal|year):|"|-[A-Za-z"])/i;

function scholarLabel(kind: ScholarFilterKind, value: string): string {
  if (kind === "exclude") return `−${value}`;
  if (kind === "phrase") return `"${value}"`;
  if (kind === "year") return `year: ${value.replace("-", "–")}`;
  return `${kind}: ${value}`;
}

/**
 * Deterministic Scholar-operator parse. Rules, by design:
 * - title:/journal: consume following words until the next operator
 *   (title:atrial fibrillation year:2023-2026), or take a quoted value.
 * - author: takes one token (author:January) or a quoted name.
 * - year: takes YYYY or YYYY-YYYY. -term / -"phrase" excludes.
 * - A standalone "quoted phrase" is an exact-phrase filter.
 * - Anything else, including unknown foo:bar operators, stays plain
 *   topic text and is named in warnings — never silently dropped.
 * Plain queries (no operators) parse to themselves unchanged.
 */
function parseScholarSpans(text: string): {
  plain: string; spans: ScholarSpan[]; warnings: string[];
} {
  const spans: ScholarSpan[] = [];
  const warnings: string[] = [];
  const plainWords: string[] = [];
  let i = 0;
  const push = (kind: ScholarFilterKind, value: string, start: number, end: number) => {
    const clean = value.replace(/\s+/g, " ").trim();
    if (clean) spans.push({ kind, value: clean, label: scholarLabel(kind, clean), start, end });
  };
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i] ?? "")) i++;
    if (i >= text.length) break;
    const start = i;
    const rest = text.slice(i);
    // "exact phrase"
    if (rest.startsWith('"')) {
      const close = rest.indexOf('"', 1);
      if (close > 1) {
        push("phrase", rest.slice(1, close), start, start + close + 1);
        i = start + close + 1;
        continue;
      }
    }
    // -exclude / -"exact phrase"
    if (/^-[A-Za-z"]/.test(rest)) {
      if (rest[1] === '"') {
        const close = rest.indexOf('"', 2);
        if (close > 2) {
          push("exclude", rest.slice(2, close), start, start + close + 1);
          i = start + close + 1;
          continue;
        }
      } else {
        const token = rest.match(/^-[^\s]+/)?.[0] ?? "";
        push("exclude", token.slice(1).replace(/[,;]+$/, ""), start, start + token.length);
        i = start + token.length;
        continue;
      }
    }
    const head = rest.match(OPERATOR_HEAD);
    if (head) {
      const kind = (head[1] ?? "").toLowerCase() as ScholarFilterKind;
      const after = rest.slice(head[0].length);
      const valueStart = start + head[0].length;
      if (after.startsWith('"')) {
        const close = after.indexOf('"', 1);
        if (close > 1) {
          push(kind, after.slice(1, close), start, valueStart + close + 1);
          i = valueStart + close + 1;
          continue;
        }
      }
      if (kind === "year") {
        const m = after.match(/^\d{4}(?:\s*[-–—]\s*\d{4})?/);
        if (m) {
          const years = m[0].match(/\d{4}/g) ?? [];
          let value = years.join("-");
          if (years.length === 2 && (years[0] ?? "") > (years[1] ?? "")) {
            value = [...years].reverse().join("-");
            warnings.push(`year:${m[0]} read as year:${value} (range reversed).`);
          }
          push("year", value, start, valueStart + m[0].length);
          i = valueStart + m[0].length;
          continue;
        }
        const token = after.match(/^[^\s]+/)?.[0] ?? "";
        warnings.push(
          `year:${token} is not a year or year range — searched as plain text. Use year:2024 or year:2020-2026.`,
        );
        plainWords.push(`year:${token}`);
        i = valueStart + token.length;
        continue;
      }
      if (kind === "author") {
        const token = after.match(/^[^\s]+/)?.[0] ?? "";
        if (token) {
          push("author", token.replace(/[,;]+$/, ""), start, valueStart + token.length);
          i = valueStart + token.length;
          continue;
        }
      }
      // title: / journal: consume until the next operator.
      const nextAt = after.search(NEXT_OPERATOR);
      const value = (nextAt === -1 ? after : after.slice(0, nextAt)).trim();
      if (value) {
        push(kind, value, start, valueStart + (nextAt === -1 ? after.length : nextAt));
        i = valueStart + (nextAt === -1 ? after.length : nextAt);
        continue;
      }
      warnings.push(`${kind}: with no value was ignored.`);
      i = valueStart;
      continue;
    }
    const unknown = rest.match(/^([A-Za-z][A-Za-z-]*):[^\s]*/);
    const token = rest.match(/^[^\s]+/)?.[0] ?? "";
    if (unknown && !/^https?$/i.test(unknown[1] ?? "")) {
      warnings.push(
        `${unknown[1]}: is not a recognised operator — searched as plain text. Recognised: title:, author:, journal:, year:, "exact phrase", -exclude.`,
      );
    }
    if (token) plainWords.push(token);
    i = start + Math.max(token.length, 1);
  }
  return { plain: plainWords.join(" "), spans, warnings: [...new Set(warnings)] };
}

export function parseScholarQuery(text: string): ScholarParse {
  const { plain, spans, warnings } = parseScholarSpans(text);
  const filters = spans.map(({ kind, value, label }) => ({ kind, value, label }));
  const effectiveTopic =
    plain ||
    filters.find((f) => f.kind === "title")?.value ||
    filters.find((f) => f.kind === "phrase")?.value ||
    "";
  return { plain, filters, warnings, effectiveTopic };
}

/** Remove one parsed operator (by index) from the raw query text. */
export function removeScholarFilter(text: string, index: number): string {
  const { spans } = parseScholarSpans(text);
  const span = spans[index];
  if (!span) return text;
  return `${text.slice(0, span.start)} ${text.slice(span.end)}`
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Map operators to source syntax. Every operator maps to both
 * sources; the notes name the approximations (year intersects the
 * window chips; local lanes are filtered on-device instead).
 */
export function scholarClauses(filters: ScholarFilter[]): {
  pubmed: string[]; europePmc: string[]; notes: string[];
} {
  const pubmed: string[] = [];
  const europePmc: string[] = [];
  const notes: string[] = [];
  for (const filter of filters) {
    const v = quoteTerm(filter.value);
    switch (filter.kind) {
      case "title":
        pubmed.push(`("${v}"[ti])`);
        europePmc.push(`(TITLE:"${v}")`);
        break;
      case "author":
        pubmed.push(`("${v}"[au])`);
        europePmc.push(`(AUTH:"${v}")`);
        if (v.includes(" "))
          notes.push(
            `author:"${filter.value}" sent as a name phrase to both sources — surname plus initials (author:Smith J) matches more reliably.`,
          );
        break;
      case "journal":
        pubmed.push(`("${v}"[ta])`);
        europePmc.push(`(JOURNAL:"${v}")`);
        break;
      case "year": {
        const [from = "", to = from] = filter.value.split("-");
        pubmed.push(`(${from}:${to}[dp])`);
        europePmc.push(`(FIRST_PDATE:[${from}-01-01 TO ${to}-12-31])`);
        notes.push(
          "year: is ANDed with the date-window chips above — the narrower of the two wins.",
        );
        break;
      }
      case "phrase":
        pubmed.push(`("${v}"[tiab])`);
        europePmc.push(`(TITLE_ABS:"${v}")`);
        break;
      case "exclude":
        pubmed.push(`(NOT "${v}"[tiab])`);
        europePmc.push(`(NOT TITLE_ABS:"${v}")`);
        break;
    }
  }
  if (filters.length)
    notes.push(
      "Landmark registry and MAGICapp items are filtered against these operators on-device (title/author/journal/year/exclude checked against the item itself).",
    );
  return { pubmed, europePmc, notes: [...new Set(notes)] };
}

/** On-device operator check for local lanes (registry / MAGICapp). */
export function itemMatchesScholarFilters(
  item: EvidenceItem,
  filters: ScholarFilter[],
): boolean {
  const title = normText(item.title);
  const titleAbs = normText(`${item.title} ${item.abstract}`);
  const has = (hay: string, value: string) =>
    hay.includes(` ${normText(value).trim()} `) ||
    normText(value).trim().split(" ").every((w) => hay.includes(` ${w} `));
  for (const filter of filters) {
    switch (filter.kind) {
      case "title":
        if (!has(title, filter.value)) return false;
        break;
      case "phrase":
        if (!has(titleAbs, filter.value)) return false;
        break;
      case "exclude":
        if (has(titleAbs, filter.value)) return false;
        break;
      case "author":
        if (!has(normText(`${item.authors} ${item.issuer ?? ""}`), filter.value))
          return false;
        break;
      case "journal":
        if (!has(normText(`${item.journal} ${item.issuer ?? ""}`), filter.value))
          return false;
        break;
      case "year": {
        const [from = "", to = from] = filter.value.split("-");
        if (!item.year || item.year < from || item.year > to) return false;
        break;
      }
    }
  }
  return true;
}

/** Plain terms for human-lane links: first group phrases, OR-joined. */
export function plainTerms(groups: EvidenceGroups): string {
  const first = groups[0] ?? [];
  const phrases = first.filter((t) => t.field !== "mesh").map((t) => t.text);
  return (phrases.length ? phrases : first.map((t) => t.text)).join(" OR ");
}

export function windowMonthsFor(volatility: string): number {
  if (volatility === "high") return 12;
  if (volatility === "low") return 60;
  return 36; // medium and unknown
}

export function windowFromDate(months: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

const PUBMED_TYPE: Record<EvidenceTypeFilter, string> = {
  guideline: "practice guideline[pt]",
  review: "(systematic review[pt] OR meta-analysis[pt])",
  trial: "randomized controlled trial[pt]",
};
const EPMC_TYPE: Record<EvidenceTypeFilter, string> = {
  guideline: 'PUB_TYPE:"practice guideline"',
  review: '(PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis")',
  trial: 'PUB_TYPE:"randomized controlled trial"',
};

/** A term safe to embed in a quoted phrase in either source syntax. */
export function quoteTerm(term: string): string {
  return term.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();
}

function pubmedTerm(term: EvidenceTerm): string {
  if (term.field === "mesh") return `"${quoteTerm(term.text)}"[mh]`;
  if (term.field === "words") {
    const words = significantWords(term.text);
    if (words.length > 1) return `(${words.map((w) => `${w}[tiab]`).join(" AND ")})`;
  }
  return `"${quoteTerm(term.text)}"[tiab]`;
}

function europePmcTerm(term: EvidenceTerm): string {
  if (term.field === "mesh") {
    // Inverted descriptors ("Hyperlipidemia, Familial Combined",
    // "Diabetes, Gestational") break Europe PMC's parser — a comma
    // inside a quoted field term exploded one live query to 19k hits.
    // Send the natural-order phrase instead; PubMed keeps [mh].
    if (term.text.includes(",")) {
      const natural = term.text
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .reverse()
        .join(" ");
      return `TITLE_ABS:"${quoteTerm(natural)}"`;
    }
    return `MESH:"${quoteTerm(term.text)}"`;
  }
  if (term.field === "words") {
    const words = significantWords(term.text);
    if (words.length > 1)
      return `(${words.map((w) => `TITLE_ABS:${w}`).join(" AND ")})`;
  }
  return `TITLE_ABS:"${quoteTerm(term.text.replace(/,/g, " "))}"`;
}

/**
 * (concept block) AND (type block) AND date — every block parenthesised
 * and every phrase quoted and field-restricted ([tiab] / [mh]), so no
 * OR can leak across blocks and no multiword term can split. The one
 * deliberate split is a `words` term (widen step 3): significant words
 * ANDed in title/abstract, parenthesised as its own alternative.
 */
export function buildPubmedQuery(
  groups: EvidenceGroups,
  types: EvidenceTypeFilter[],
  fromDate: string,
  scholarFilters: ScholarFilter[] = [],
): string {
  const parts = groups
    .filter((g) => g.length)
    .map((g) => `(${g.map(pubmedTerm).join(" OR ")})`);
  parts.push(...scholarClauses(scholarFilters).pubmed);
  if (types.length) parts.push(`(${types.map((t) => PUBMED_TYPE[t]).join(" OR ")})`);
  parts.push(`${fromDate.replace(/-/g, "/")}:3000[dp]`);
  return parts.join(" AND ");
}

export function buildEuropePmcQuery(
  groups: EvidenceGroups,
  types: EvidenceTypeFilter[],
  fromDate: string,
  scholarFilters: ScholarFilter[] = [],
): string {
  // Europe PMC explodes on some ae/oe-spelled phrases it does not
  // index as phrases (live 2026-12-16: TITLE_ABS:"familial combined
  // hyperlipidaemia" = 18,959 hits vs 29 for the US spelling — it
  // falls back to OR-ing the words). When both spellings are in the
  // cluster, Europe PMC gets the US form only; PubMed keeps both.
  const epmcGroups = groups.map((group) => {
    const texts = new Set(group.map((t) => normKey(t.text)));
    return group.filter((t) => {
      if (t.field !== "tiab" || !/ae|oe/i.test(t.text)) return true;
      const us = normKey(t.text.replace(/ae/gi, "e").replace(/oe/gi, "e"));
      return !texts.has(us);
    });
  });
  const parts = epmcGroups
    .filter((g) => g.length)
    .map((g) => `(${g.map(europePmcTerm).join(" OR ")})`);
  parts.push(...scholarClauses(scholarFilters).europePmc);
  if (types.length) parts.push(`(${types.map((t) => EPMC_TYPE[t]).join(" OR ")})`);
  parts.push(`FIRST_PDATE:[${fromDate} TO 3000-01-01]`);
  // Guideline lane is MEDLINE-only (no preprints/grey); other lanes
  // exclude preprints explicitly.
  if (types.length === 1 && types[0] === "guideline") parts.push("SRC:MED");
  else parts.push("NOT SRC:PPR");
  return parts.join(" AND ");
}

/** Human-lane deep links, pre-filled. No API exists for these sources. */
export function humanLaneLinks(
  groups: EvidenceGroups,
): { label: string; url: string }[] {
  const terms = plainTerms(groups);
  const q = encodeURIComponent(terms);
  const first = encodeURIComponent(groups[0]?.[0]?.text ?? terms);
  const topicLinks = /asthma/i.test(terms)
    ? [{
        label: "Australian Asthma Handbook",
        url: "https://www.asthmahandbook.org.au/about-the-handbook",
      }]
    : [];
  return [
    ...topicLinks,
    { label: "TRIP", url: `https://www.tripdatabase.com/search?criteria=${q}` },
    { label: "NICE", url: `https://www.nice.org.uk/search?ndt=Guidance&gst=Published&q=${q}` },
    {
      label: "RACGP AJGP",
      url: `https://www1.racgp.org.au/ajgp/search?searchtext=${q}&searchmode=anyword`,
    },
    {
      label: "RACGP HANDI",
      url: `https://www.racgp.org.au/clinical-resources/clinical-guidelines/handi/search?searchtext=${q}&searchmode=anyword`,
    },
    { label: "ACSQHC", url: `https://www.safetyandquality.gov.au/search?keys=${q}` },
    { label: "Cochrane", url: `https://www.cochranelibrary.com/search?q=${q}` },
    { label: "NHMRC", url: `https://www.nhmrc.gov.au/search?search=${q}` },
    {
      label: "Heart Foundation guidelines",
      url: "https://www.heartfoundation.org.au/for-professionals/clinical-guidelines",
    },
    { label: "GIN library (no prefill)", url: "https://guidelines.ebmportal.com/" },
    { label: "MAGICapp", url: "https://app.magicapp.org/" },
    {
      label: "TGA ARTG",
      url: `https://www.tga.gov.au/resources/artg?search_api_fulltext=${first}`,
    },
  ];
}

/** The primary condition term proposals are derived from. */
export function primaryTerm(groups: EvidenceGroups): string {
  const first = groups[0] ?? [];
  const phrase = first.find(
    (t) => t.field === "tiab" && !isAbbreviation(t.text),
  );
  return phrase?.text ?? first[0]?.text ?? "";
}
