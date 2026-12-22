// Synonym/MeSH proposals: NLM MeSH lookup + PubMed ATM (split from evidence.ts; curated map stays in concepts.ts).

import { canonicalKey, normKey, significantWords, termKey, usSpelling } from "./concepts";
import { EUTILS, eutilsIdParams } from "./pubmed";
import { asArray, asRecord, asString, fetchJson, throttled } from "./transport";
import { STORAGE_KEYS, storageGet, storageSet } from "../storage";
import { type EvidenceProposal } from "./types";

/* ---------- MeSH / entry-term proposals (NLM lookup + ATM) ---------- */

export interface MeshLookupHit {
  label: string;
  via: "exact" | "contains" | "head";
}

const GENERIC_HEAD_WORDS = new Set([
  "disease", "diseases", "syndrome", "failure", "pain", "infection",
  "infections", "cancer", "disorder", "disorders", "fever", "deficiency",
  "insufficiency", "dysfunction", "abnormalities", "symptoms", "injury",
  "injuries", "inflammation", "management", "treatment", "therapy",
]);

function wordMatch(a: string, b: string): boolean {
  return (
    a === b ||
    a === `${b}s` ||
    b === `${a}s` ||
    (a.length >= 8 && b.length >= 8 && a.startsWith(b.slice(0, 6)))
  );
}

function sharedWordCount(label: string, termWords: string[]): number {
  const labelWords = significantWords(label);
  return termWords.filter((w) => labelWords.some((l) => wordMatch(w, l))).length;
}

/**
 * Turn raw NLM lookup hits into proposals. Specific descriptors/entry
 * terms (sharing ≥2 significant words with the term, or exact) may
 * auto-widen; a broad head-word descriptor ("Hyperlipidemias" for
 * familial hyperlipidemia) and narrower subtypes are chips only, so
 * widening never silently becomes a general-topic search.
 */
export function meshProposalsFromLookup(
  term: string,
  descriptorHits: MeshLookupHit[],
  entryHits: MeshLookupHit[],
): EvidenceProposal[] {
  const termWords = significantWords(term);
  const termNorm = normKey(usSpelling(term));
  const head = termWords[termWords.length - 1] ?? "";
  const hasExactDescriptor = descriptorHits.some(
    (h) => normKey(h.label) === termNorm,
  );
  interface Ranked {
    proposal: EvidenceProposal;
    rank: number;
    extra: number;
  }
  const descriptors: Ranked[] = [];
  const entries: Ranked[] = [];
  const seen = new Set<string>();
  const consider = (list: Ranked[], proposal: EvidenceProposal, rank: number) => {
    const key = termKey(proposal.label, proposal.field);
    if (seen.has(key)) return;
    seen.add(key);
    list.push({
      proposal,
      rank,
      extra: significantWords(proposal.label).length,
    });
  };
  for (const hit of descriptorHits) {
    const labelNorm = normKey(hit.label);
    const shared = sharedWordCount(hit.label, termWords);
    if (labelNorm === termNorm) {
      consider(descriptors, {
        label: hit.label, kind: "mesh", field: "mesh",
        source: "mesh-lookup", autoWiden: true,
      }, 0);
    } else if (shared >= 2) {
      consider(descriptors, {
        label: hit.label, kind: "mesh", field: "mesh",
        source: "mesh-lookup", autoWiden: true,
      }, 1);
    } else if (
      hit.via === "head" &&
      !hasExactDescriptor &&
      significantWords(hit.label).length === 1 &&
      head.length >= 7 &&
      !GENERIC_HEAD_WORDS.has(head) &&
      wordMatch(significantWords(hit.label)[0] ?? "", head)
    ) {
      consider(descriptors, {
        label: hit.label, kind: "mesh", field: "mesh",
        source: "mesh-lookup", autoWiden: false, broad: true,
      }, 3);
    } else if (shared >= 1 && shared === termWords.length) {
      // Narrower subtype of a one-word term (Osteoporosis, Postmenopausal).
      consider(descriptors, {
        label: hit.label, kind: "mesh", field: "mesh",
        source: "mesh-lookup", autoWiden: false,
      }, 2);
    }
  }
  for (const hit of entryHits) {
    const labelNorm = normKey(hit.label);
    if (labelNorm === termNorm) continue; // already the tiab phrase
    // Inverted entry terms ("Hyperlipidemia, Familial Combined, 1")
    // never appear in title/abstract in that form.
    if (hit.label.includes(",")) continue;
    const shared = sharedWordCount(hit.label, termWords);
    if (shared >= 2) {
      // Long entry terms ("Atrial Fibrillation, Familial, 1") are
      // narrow subtypes: chip only, not auto-added.
      const narrow = significantWords(hit.label).length > termWords.length + 1;
      consider(entries, {
        label: hit.label, kind: "entry", field: "tiab",
        source: "mesh-lookup", autoWiden: !narrow,
      }, narrow ? 2 : 1);
    } else if (
      termWords.length === 1 &&
      shared === 1 &&
      significantWords(hit.label).length === 2
    ) {
      consider(entries, {
        label: hit.label, kind: "entry", field: "tiab",
        source: "mesh-lookup", autoWiden: false,
      }, 2);
    }
  }
  const finish = (list: Ranked[], cap: number) =>
    list
      .sort((a, b) => a.rank - b.rank || a.extra - b.extra)
      .slice(0, cap)
      .map((r) => r.proposal);
  return [...finish(descriptors, 4), ...finish(entries, 4)];
}

const MESH_CACHE_KEY = STORAGE_KEYS.meshProposalsCache;
const MESH_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function loadMeshCache(term: string): EvidenceProposal[] | null {
  try {
    const raw = storageGet(MESH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<
      string,
      { at: number; proposals: EvidenceProposal[] }
    >;
    const hit = parsed[canonicalKey(term)];
    if (!hit || Date.now() - hit.at > MESH_CACHE_TTL_MS) return null;
    return hit.proposals;
  } catch {
    return null;
  }
}

function saveMeshCache(term: string, proposals: EvidenceProposal[]): void {
  try {
    const raw = storageGet(MESH_CACHE_KEY);
    const parsed = raw
      ? (JSON.parse(raw) as Record<string, unknown>)
      : {};
    parsed[canonicalKey(term)] = { at: Date.now(), proposals };
    storageSet(MESH_CACHE_KEY, JSON.stringify(parsed));
  } catch {
    // Device storage unavailable; proposals simply re-fetch next time.
  }
}

async function meshLookup(
  kind: "descriptor" | "term",
  label: string,
  match: "exact" | "contains",
): Promise<string[]> {
  const data = await throttled("mesh", 350, () =>
    fetchJson(
      `https://id.nlm.nih.gov/mesh/lookup/${kind}?label=${encodeURIComponent(label)}&match=${match}&limit=10`,
      "MeSH lookup",
    ),
  );
  return asArray(data)
    .map((hit) => asString(asRecord(hit)["label"]))
    .filter(Boolean);
}

/**
 * MeSH descriptor + entry-term proposals for a term from the NLM
 * lookup (CORS-open, verified 2026-12-16). Queries the full term and,
 * for multiword terms, the head word — "familial hyperlipidemia"
 * itself matches nothing, but its head word surfaces
 * "Hyperlipidemia, Familial Combined" and "Hyperlipidemias".
 */
export async function fetchMeshProposals(
  term: string,
): Promise<EvidenceProposal[]> {
  const cached = loadMeshCache(term);
  if (cached) return cached;
  const us = usSpelling(term);
  const words = significantWords(term);
  const head = words[words.length - 1] ?? "";
  const jobs: Promise<{ kind: "descriptor" | "term"; via: MeshLookupHit["via"]; labels: string[] }>[] = [
    meshLookup("descriptor", us, "exact").then((labels) => ({
      kind: "descriptor" as const, via: "exact" as const, labels,
    })),
    meshLookup("descriptor", us, "contains").then((labels) => ({
      kind: "descriptor" as const, via: "contains" as const, labels,
    })),
    meshLookup("term", us, "contains").then((labels) => ({
      kind: "term" as const, via: "contains" as const, labels,
    })),
  ];
  if (words.length > 1 && head && normKey(head) !== normKey(us)) {
    jobs.push(
      meshLookup("descriptor", head, "contains").then((labels) => ({
        kind: "descriptor" as const, via: "head" as const, labels,
      })),
      meshLookup("term", head, "contains").then((labels) => ({
        kind: "term" as const, via: "head" as const, labels,
      })),
    );
  }
  const settled = await Promise.allSettled(jobs);
  const descriptorHits: MeshLookupHit[] = [];
  const entryHits: MeshLookupHit[] = [];
  let anySuccess = false;
  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    anySuccess = true;
    const target = outcome.value.kind === "descriptor" ? descriptorHits : entryHits;
    for (const label of outcome.value.labels)
      target.push({ label, via: outcome.value.via });
  }
  if (!anySuccess) throw new Error("MeSH lookup unreachable.");
  const proposals = meshProposalsFromLookup(term, descriptorHits, entryHits);
  saveMeshCache(term, proposals);
  return proposals;
}

/** MeSH labels PubMed's Automatic Term Mapping proposes for a term. */
export function atmMeshLabels(translationset: unknown): string[] {
  const labels: string[] = [];
  for (const entry of asArray(translationset)) {
    const to = asString(asRecord(entry)["to"]);
    for (const match of to.matchAll(/"([^"]+)"\[MeSH Terms\]/g)) {
      if (match[1]) labels.push(match[1]);
    }
  }
  return [...new Set(labels)];
}

/**
 * ATM fallback proposals: an unquoted PubMed probe (retmax 0) whose
 * translationset names the MeSH descriptors PubMed maps the term to.
 * Only labels sharing a real word with the term survive ("family"
 * for "familial" does not).
 */
export async function fetchAtmProposals(
  term: string,
  email: string,
): Promise<EvidenceProposal[]> {
  const search = asRecord(
    await throttled("eutils", 350, () =>
      fetchJson(
        `${EUTILS}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(usSpelling(term))}&retmode=json&retmax=0&${eutilsIdParams(email)}`,
        "PubMed",
      ),
    ),
  );
  const result = asRecord(search["esearchresult"]);
  const termWords = significantWords(term);
  const proposals: EvidenceProposal[] = [];
  for (const label of atmMeshLabels(result["translationset"])) {
    const shared = sharedWordCount(label, termWords);
    const exact = normKey(label) === normKey(usSpelling(term));
    if (!exact && shared === 0) continue;
    // Generic descriptors ("syndrome") propose nothing useful.
    if (
      significantWords(label).every((w) => GENERIC_HEAD_WORDS.has(w))
    )
      continue;
    const broad = !exact && shared < 2;
    proposals.push({
      label, kind: "mesh", field: "mesh", source: "atm",
      autoWiden: !broad, broad: broad || undefined,
    });
  }
  return proposals;
}
