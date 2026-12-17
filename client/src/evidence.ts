// Client-side evidence finding: PubMed E-utilities + Europe PMC.
//
// Deterministic, no AI, no backend. The note itself supplies the search
// concepts (title, aliases, spelling variants, wikilinks); the clinician
// edits the query before anything is sent, and only those search terms
// leave the device, browser-direct to NCBI / EBI. Results are deduped,
// tier-ranked (guidelines > systematic reviews > trials > other), cached
// 24h in IndexedDB, and diffed against a per-note seen-set so re-checks
// surface only what is new.
//
// Relevance (2026-12-16 fix): one combined date-sorted query let
// high-volume reviews crowd landmark guidelines out of the newest 50
// entirely (atrial fibrillation: 1,284 hits, the 2024 ESC and 2023
// ACC/AHA guidelines never fetched), and date-only within-tier sorting
// put the newest tangential guidelines — topic mentioned in the
// abstract only — on top. So PubMed is fetched per evidence type
// (guidelines get their own slots), unioning best-match and newest
// results, and every item is scored by where the concept matches:
// title > abstract > MeSH only. Items with no concept match in
// title/abstract/MeSH are dropped and counted, not shown.
//
// Too-narrow (2026-12-16 fix): the opposite failure — a note title the
// literature does not use ("Familial hyperlipidemia" vs the published
// "familial hypercholesterolaemia") returned zero guidelines/reviews.
// Synonym/MeSH proposals come from a small curated GP map plus the NLM
// MeSH lookup (descriptor + entry terms; PubMed ATM as fallback) and
// are shown as chips. When fewer than 5 items show, search widens in
// transparent steps: (1) exact phrase, (2) + synonym phrases and
// specific MeSH[mh], (3) + title words ANDed in tiab, (4) drop the
// type filter and widen the date window to 10 years. Abbreviations
// (FH = family history as often as familial hypercholesterolaemia)
// and broad MeSH descriptors are proposed as chips but never
// auto-added. Widened steps fetch PubMed abstracts/MeSH via efetch so
// MeSH-only matches are verified and badged, not assumed.

export type EvidenceTier = 1 | 2 | 3 | 4;
export type EvidenceTypeFilter = "guideline" | "review" | "trial";
/**
 * Guideline region hierarchy (2026-12-16, clinician-set):
 * HK > Global standard > UK/US > AUS > EU > Other. Global standards
 * (GINA, GOLD, KDIGO, WHO) sit above UK/US and are badged
 * "Global standard" — never silently treated as EU.
 */
export type EvidenceRegion = "HK" | "UK" | "US" | "GLOBAL" | "AUS" | "EU" | "OTHER";
export const REGION_RANK: Record<EvidenceRegion, number> = {
  HK: 0, GLOBAL: 1, UK: 2, US: 2, AUS: 3, EU: 4, OTHER: 5,
};
export const REGION_BADGE: Record<EvidenceRegion, string | null> = {
  HK: "HK", UK: "UK", US: "US", GLOBAL: "Global standard",
  AUS: "AU", EU: "EU", OTHER: null,
};
/** Where the search concept matched: title, abstract, MeSH only, or nowhere. */
export type EvidenceMatch = "title" | "abstract" | "mesh" | "none";

export interface EvidenceItem {
  /** Stable identity for the seen-set: doi:… / pmid:… / title:… */
  key: string;
  pmid: string | null;
  doi: string | null;
  title: string;
  journal: string;
  /** ISO date when known (may be a future epub/print date), else "". */
  date: string;
  year: string;
  authors: string;
  types: string[];
  tier: EvidenceTier;
  abstract: string;
  url: string;
  sources: string[];
  citedBy: number | null;
  openAccess: boolean;
  au: boolean;
  /** MeSH descriptors (Europe PMC core records), split by major topic. */
  meshMajor: string[];
  meshMinor: string[];
  /** Concept-match score within tier; see scoreEvidenceItem. */
  relevance: number;
  match: EvidenceMatch;
  /** Concept centrality (v2 gate): >=4 on-topic, 2-3.5 related, <2 tangential. */
  centrality?: number;
  centralityBand?: "on-topic" | "related" | "tangential";
  /** Transparent "why this ranked" badges. */
  why?: string[];
  authorList?: string[];
  volume?: string;
  issue?: string;
  pages?: string;
  keywords?: string[];
  issuer?: string | null;
  oaUrl?: string | null;
  oaVersion?: string | null;
  retracted?: boolean;
  correctionFlag?: string | null;
  fwci?: number | null;
  citationPercentile?: number | null;
  citedBySource?: string | null;
  studyDesigns?: string[];
  /** Publication language code/name when the source gives it (eng, fre…). */
  language?: string | null;
  /** Author affiliations text (issuer/AU detection). */
  affiliation?: string;
  /** MeSH qualifiers, e.g. diagnosis, therapy (presentation handling). */
  meshQualifiers?: string[];
  /** OpenAlex venue signals. */
  venueCore?: boolean | null;
  venueDoaj?: boolean | null;
  publisher?: string | null;
  venueChecked?: boolean;
  /** Narrow sub-aspect of a broad topic, e.g. "Physical activity focus". */
  aspect?: string | null;
  /** Older editions of the same guideline, grouped under this item. */
  versions?: EvidenceItem[];
  /** Guideline older than the reviews/trials window (landmark lane). */
  landmark?: boolean;
  /** Curated landmark-registry entry (web guideline, verified link). */
  registry?: boolean;
  /** Paid source shown as link-out only (Therapeutic Guidelines). */
  paid?: boolean;
  /** Registry link last verified live (YYYY-MM-DD). */
  verifiedOn?: string;
  /** Region tier in the HK > Global > UK/US > AUS > EU hierarchy. */
  region?: EvidenceRegion;
  /** Guideline-site result from domain-restricted web discovery. */
  web?: boolean;
  /** Web-search snippet (guideline-site items only). */
  snippet?: string;
}

/** How a term is searched: title/abstract phrase, MeSH descriptor, or
 *  its significant words ANDed in title/abstract (widen step 3). */
export type EvidenceTermField = "tiab" | "mesh" | "words";
export interface EvidenceTerm {
  text: string;
  field: EvidenceTermField;
}
export type EvidenceGroups = EvidenceTerm[][];

/** Scholar-style operators parsed from the free-text query box:
 *  title:term, author:name, journal:name, year:2024, year:2020-2026,
 *  "exact phrase", -exclude. Mapped to PubMed field tags and Europe
 *  PMC fields; anything unmapped is named, never silently dropped. */
export type ScholarFilterKind =
  | "title" | "author" | "journal" | "year" | "phrase" | "exclude";
export interface ScholarFilter {
  kind: ScholarFilterKind;
  value: string;
  /** Chip label, e.g. "title: atrial fibrillation", "−ablation". */
  label: string;
}
export interface ScholarParse {
  /** Remaining plain topic text (operators removed). */
  plain: string;
  filters: ScholarFilter[];
  /** Unrecognised/invalid operators, named for the Queries disclosure. */
  warnings: string[];
  /** Topic used for concepts/landmarks: plain, else title:/phrase. */
  effectiveTopic: string;
}

/** A synonym / MeSH / entry-term / abbreviation proposal for the
 *  condition, shown as a chip. `autoWiden` proposals join the query at
 *  widen step 2; abbreviations and broad MeSH never do. */
export interface EvidenceProposal {
  label: string;
  kind: "synonym" | "mesh" | "entry" | "abbrev";
  field: EvidenceTermField;
  source: "curated" | "mesh-lookup" | "atm";
  autoWiden: boolean;
  broad?: boolean;
  ambiguous?: boolean;
  /** Present in the query that produced this result. */
  included?: boolean;
}

/** One rung of the widen ladder that was actually run. */
export interface EvidenceAttempt {
  step: 1 | 2 | 3 | 4;
  label: string;
  shown: number;
  pubmedQueries: string[];
  pubmedTranslations: (string | null)[];
  europePmcQuery: string;
  europePmcQueries?: string[];
}

export interface EvidenceSearchResult {
  items: EvidenceItem[];
  /**
   * PubMed hit counts per fetched type query, parallel to
   * searchedTypes (one entry when no type filter). Dual-typed items
   * count under each of their types, so these are labelled by type in
   * the UI rather than summed.
   */
  pubmedTypeCounts: (number | null)[];
  europePmcCount: number | null;
  /** PubMed's Automatic Term Mapping translations, parallel to pubmedTypeCounts. */
  pubmedTranslations: (string | null)[];
  /** Fetched items dropped for having no concept match anywhere. */
  droppedCount: number;
  errors: string[];
  fetchedAt: number;
  fromCache: boolean;
  /** Widen-ladder step that produced these results (1 = exact phrase). */
  step: 1 | 2 | 3 | 4;
  attempts: EvidenceAttempt[];
  proposals: EvidenceProposal[];
  /** Proposal labels auto-added beyond the clinician's query. */
  expansionLabels: string[];
  /** The exact groups/types/window of the final step run. */
  searchedGroups: EvidenceGroups;
  searchedTypes: EvidenceTypeFilter[];
  searchedFromDate: string;
  typesDropped: boolean;
  dateWidened: boolean;
  /** Non-core source failures (OpenAlex/MAGICapp), named, results still shown. */
  enrichmentErrors?: string[];
  openAlexQuery?: string | null;
  magicCount?: number | null;
  /** Guideline lane searched back to here (landmark window). */
  guidelineFromDate?: string;
  /** True while Europe PMC/OpenAlex/MAGICapp are still merging in. */
  updating?: boolean;
  magicCachedAt?: number | null;
  /** Scholar operators this search ran with. */
  scholarFilters?: ScholarFilter[];
  /** Operator mapping/degradation notes for the Queries disclosure. */
  operatorNotes?: string[];
}

export interface EvidenceConcept {
  id: string;
  label: string;
  kind: "condition" | "alias" | "variant" | "link" | "synonym" | "mesh" | "abbrev";
  field: EvidenceTermField;
  defaultOn: boolean;
  source?: EvidenceProposal["source"];
  autoWiden?: boolean;
  broad?: boolean;
  ambiguous?: boolean;
}

/* ---------- concepts from the note ---------- */

const SPELLING_PAIRS: [string, string][] = [
  ["oesophagus", "esophagus"],
  ["oesophageal", "esophageal"],
  ["oedema", "edema"],
  ["anaemia", "anemia"],
  ["leukaemia", "leukemia"],
  ["diarrhoea", "diarrhea"],
  ["dyspnoea", "dyspnea"],
  ["haemoglobin", "hemoglobin"],
  ["haemorrhage", "hemorrhage"],
  ["ischaemia", "ischemia"],
  ["ischaemic", "ischemic"],
  ["tumour", "tumor"],
  ["randomised", "randomized"],
  ["hospitalisation", "hospitalization"],
  ["immunisation", "immunization"],
  ["paediatric", "pediatric"],
  ["gynaecology", "gynecology"],
  ["oestrogen", "estrogen"],
  ["aetiology", "etiology"],
  ["foetal", "fetal"],
  ["manoeuvre", "maneuver"],
  ["behaviour", "behavior"],
  ["fibre", "fiber"],
  ["centre", "center"],
  ["programme", "program"],
  ["utilise", "utilize"],
  ["organise", "organize"],
  ["prioritise", "prioritize"],
  ["summarise", "summarize"],
  ["hyperglycaemia", "hyperglycemia"],
  ["hypoglycaemia", "hypoglycemia"],
  ["hypercholesterolaemia", "hypercholesterolemia"],
  ["cholesterolaemia", "cholesterolemia"],
  ["hyperlipidaemia", "hyperlipidemia"],
  ["dyslipidaemia", "dyslipidemia"],
  ["hypertriglyceridaemia", "hypertriglyceridemia"],
  ["hyperuricaemia", "hyperuricemia"],
  ["haemochromatosis", "hemochromatosis"],
  ["thalassaemia", "thalassemia"],
  ["polycythaemia", "polycythemia"],
  ["bacteraemia", "bacteremia"],
  ["septicaemia", "septicemia"],
  ["haematuria", "hematuria"],
  ["haemoptysis", "hemoptysis"],
  ["haematemesis", "hematemesis"],
  ["melaena", "melena"],
  ["haemorrhoids", "hemorrhoids"],
  ["haemophilia", "hemophilia"],
  ["haemodialysis", "hemodialysis"],
  ["apnoea", "apnea"],
  ["orthopnoea", "orthopnea"],
  ["tachypnoea", "tachypnea"],
  ["rhinorrhoea", "rhinorrhea"],
  ["gonorrhoea", "gonorrhea"],
  ["coeliac", "celiac"],
  ["goitre", "goiter"],
  ["pre-eclampsia", "preeclampsia"],
  ["caesarean", "cesarean"],
  ["labour", "labor"],
  ["oesophagitis", "esophagitis"],
  ["anaesthetic", "anesthetic"],
  ["ageing", "aging"],
  ["hyperkalaemia", "hyperkalemia"],
  ["hypokalaemia", "hypokalemia"],
  ["hyponatraemia", "hyponatremia"],
  ["hypercalcaemia", "hypercalcemia"],
  ["steatorrhoea", "steatorrhea"],
  ["amenorrhoea", "amenorrhea"],
  ["dysmenorrhoea", "dysmenorrhea"],
  ["galactorrhoea", "galactorrhea"],
  ["hyperprolactinaemia", "hyperprolactinemia"],
];

/** The other spelling (AU<->US) of a term, or null when none applies. */
export function spellingVariant(term: string): string | null {
  const lower = term.toLowerCase();
  const swap = (from: string, to: string) =>
    term.replace(new RegExp(from, "i"), (match) =>
      match[0] === match[0]?.toUpperCase()
        ? to.charAt(0).toUpperCase() + to.slice(1)
        : to,
    );
  for (const [au, us] of SPELLING_PAIRS) {
    if (lower.includes(au)) return swap(au, us);
    if (lower.includes(us)) return swap(us, au);
  }
  // -ise/-ize and -isation/-ization endings, conservatively.
  if (/isation\b/i.test(term)) return term.replace(/isation\b/gi, "ization");
  if (/ization\b/i.test(term)) return term.replace(/ization\b/gi, "isation");
  // Generic ae->e / oe->e (dyslipidaemia->dyslipidemia, apnoea->apnea,
  // oedema->edema): field-tagged queries disable PubMed ATM, so both
  // spellings must be explicit in the cluster.
  if (/ae/i.test(term)) return term.replace(/ae/gi, "e");
  if (/oe/i.test(term)) return term.replace(/oe/gi, "e");
  if (/ise\b/i.test(term)) return term.replace(/ise\b/gi, "ize");
  return null;
}

function cleanTerm(raw: string): string {
  return raw
    .replace(/\[\[|\]\]/g, "")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:]+$/, "");
}

function normKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** US-spelling form (MeSH labels and the curated map are US-keyed). */
export function usSpelling(term: string): string {
  let out = term;
  for (const [au, us] of SPELLING_PAIRS) {
    out = out.replace(new RegExp(au, "gi"), us);
  }
  return out.replace(/isation\b/gi, "ization");
}

/** Canonical lookup key: US spelling, punctuation/apostrophes removed. */
function canonicalKey(term: string): string {
  return normKey(usSpelling(term).replace(/['’]/g, ""));
}

export function termKey(text: string, field: EvidenceTermField): string {
  return `${field}:${normKey(text)}`;
}

const STOPWORDS = new Set([
  "and", "of", "the", "in", "with", "for", "to", "a", "an", "by", "on",
  "at", "from", "or", "not", "other", "specified", "unspecified",
]);

/** Significant words of a term (US spelling, stopwords removed). */
export function significantWords(term: string): string[] {
  return normKey(usSpelling(term))
    .split(" ")
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/* ---------- curated synonym map (GP title mismatches) ---------- */

interface CuratedExpansion {
  phrases?: string[];
  /** Verified MeSH descriptor labels, auto-added at widen step 2. */
  mesh?: string[];
  /** Broad descriptors: chip only, never auto-added. */
  broadMesh?: string[];
  /** Abbreviations: chip only — too ambiguous to auto-add. */
  abbrevs?: string[];
}

/**
 * Note titles a GP writes vs the terms the literature/MeSH uses.
 * Keys are canonical (US spelling). Phrases and specific MeSH join
 * widen step 2; abbreviations and broad MeSH are chips only. MeSH
 * labels verified against the NLM lookup 2026-12-16.
 */
const CURATED: Record<string, CuratedExpansion> = {
  "familial hyperlipidemia": {
    phrases: ["familial hypercholesterolemia", "familial combined hyperlipidemia"],
    mesh: ["Hyperlipoproteinemia Type II", "Hyperlipidemia, Familial Combined"],
    broadMesh: ["Hyperlipidemias"],
    abbrevs: ["FH"],
  },
  "familial hypercholesterolemia": {
    phrases: ["familial hyperlipidemia"],
    mesh: ["Hyperlipoproteinemia Type II"],
    abbrevs: ["FH"],
  },
  hyperlipidemia: {
    phrases: [
      "dyslipidaemia", "dyslipidemia", "hypercholesterolaemia",
      "hypercholesterolemia", "lipid management", "cholesterol management",
      "high cholesterol",
    ],
    mesh: ["Dyslipidemias", "Hyperlipidemias"],
  },
  dyslipidemia: {
    phrases: ["hyperlipidemia", "hypercholesterolemia", "lipid management", "cholesterol management"],
    mesh: ["Dyslipidemias", "Hyperlipidemias"],
  },
  hypercholesterolemia: {
    phrases: ["dyslipidemia", "hyperlipidemia", "cholesterol management"],
    mesh: ["Hypercholesterolemia", "Dyslipidemias"],
  },
  statin: {
    phrases: ["statins", "HMG-CoA reductase inhibitor", "cholesterol-lowering"],
    mesh: ["Hydroxymethylglutaryl-CoA Reductase Inhibitors"],
  },
  statins: {
    phrases: ["statin", "HMG-CoA reductase inhibitor", "cholesterol-lowering"],
    mesh: ["Hydroxymethylglutaryl-CoA Reductase Inhibitors"],
  },
  "chest pain": {
    phrases: ["acute chest pain", "chest discomfort"],
    mesh: ["Chest Pain"],
  },
  "back pain": {
    phrases: ["low back pain", "lower back pain", "lumbago"],
    mesh: ["Low Back Pain", "Back Pain"],
  },
  "low back pain": {
    phrases: ["back pain", "lower back pain", "lumbago"],
    mesh: ["Low Back Pain"],
  },
  nafld: {
    phrases: [
      "MASLD", "MASH", "metabolic dysfunction-associated steatotic liver disease",
      "nonalcoholic fatty liver disease", "non-alcoholic fatty liver disease",
      "steatotic liver disease",
    ],
    mesh: ["Non-alcoholic Fatty Liver Disease"],
  },
  masld: {
    phrases: [
      "NAFLD", "metabolic dysfunction-associated steatotic liver disease",
      "nonalcoholic fatty liver disease", "steatotic liver disease",
    ],
    mesh: ["Non-alcoholic Fatty Liver Disease"],
  },
  osa: {
    phrases: ["obstructive sleep apnoea", "obstructive sleep apnea", "sleep apnoea"],
    mesh: ["Sleep Apnea, Obstructive"],
  },
  copd: {
    phrases: ["chronic obstructive pulmonary disease"],
    mesh: ["Pulmonary Disease, Chronic Obstructive"],
  },
  ckd: {
    phrases: ["chronic kidney disease", "chronic renal failure"],
    mesh: ["Kidney Failure, Chronic", "Renal Insufficiency, Chronic"],
  },
  pcos: {
    phrases: ["polycystic ovary syndrome", "polycystic ovarian syndrome"],
    mesh: ["Polycystic Ovary Syndrome"],
  },
  gord: {
    phrases: ["GERD", "gastro-oesophageal reflux", "gastroesophageal reflux disease"],
    mesh: ["Gastroesophageal Reflux"],
  },
  gerd: {
    phrases: ["GORD", "gastroesophageal reflux disease", "gastro-oesophageal reflux"],
    mesh: ["Gastroesophageal Reflux"],
  },
  bph: {
    phrases: ["benign prostatic hyperplasia", "lower urinary tract symptoms", "LUTS"],
    mesh: ["Prostatic Hyperplasia", "Lower Urinary Tract Symptoms"],
  },
  gdm: {
    phrases: ["gestational diabetes", "diabetes in pregnancy"],
    mesh: ["Diabetes, Gestational"],
  },
  "b12 deficiency": {
    phrases: ["vitamin B12 deficiency", "cobalamin deficiency"],
    mesh: ["Vitamin B 12 Deficiency"],
  },
  "high cholesterol": {
    phrases: ["hypercholesterolemia", "hyperlipidemia"],
    mesh: ["Hypercholesterolemia"],
  },
  "gestational diabetes": {
    phrases: ["diabetes in pregnancy"],
    mesh: ["Diabetes, Gestational"],
    abbrevs: ["GDM"],
  },
  "diabetes in pregnancy": {
    phrases: ["gestational diabetes"],
    mesh: ["Diabetes, Gestational"],
    abbrevs: ["GDM"],
  },
  "type 2 diabetes": {
    phrases: ["type 2 diabetes mellitus", "non-insulin-dependent diabetes"],
    mesh: ["Diabetes Mellitus, Type 2"],
    abbrevs: ["T2DM"],
  },
  "type 1 diabetes": {
    phrases: ["type 1 diabetes mellitus", "insulin-dependent diabetes"],
    mesh: ["Diabetes Mellitus, Type 1"],
    abbrevs: ["T1DM"],
  },
  "chronic kidney disease": {
    phrases: ["chronic renal failure", "chronic kidney failure"],
    mesh: ["Kidney Failure, Chronic", "Renal Insufficiency, Chronic"],
    abbrevs: ["CKD"],
  },
  "kidney failure": { phrases: ["renal failure"], mesh: ["Kidney Failure, Chronic"] },
  "renal failure": { phrases: ["kidney failure"], mesh: ["Kidney Failure, Chronic"] },
  "acute kidney injury": {
    phrases: ["acute renal failure"],
    mesh: ["Acute Kidney Injury"],
    abbrevs: ["AKI"],
  },
  "heart failure": {
    phrases: [
      "congestive heart failure", "cardiac failure",
      "heart failure with reduced ejection fraction",
      "heart failure with preserved ejection fraction",
    ],
    mesh: ["Heart Failure"],
    abbrevs: ["HFrEF", "HFpEF"],
  },
  "high blood pressure": { phrases: ["hypertension"], mesh: ["Hypertension"] },
  hypertension: { phrases: ["high blood pressure"], mesh: ["Hypertension"] },
  "underactive thyroid": { phrases: ["hypothyroidism"], mesh: ["Hypothyroidism"] },
  "overactive thyroid": {
    phrases: ["hyperthyroidism", "thyrotoxicosis"],
    mesh: ["Hyperthyroidism"],
  },
  hypothyroidism: { phrases: ["underactive thyroid"], mesh: ["Hypothyroidism"] },
  hyperthyroidism: {
    phrases: ["overactive thyroid", "thyrotoxicosis"],
    mesh: ["Hyperthyroidism"],
  },
  "graves disease": { phrases: ["Graves' disease"], mesh: ["Graves Disease"] },
  "hashimotos thyroiditis": {
    phrases: ["autoimmune thyroiditis", "Hashimoto thyroiditis"],
    mesh: ["Thyroiditis, Autoimmune"],
  },
  "addisons disease": {
    phrases: ["adrenal insufficiency", "primary adrenal insufficiency"],
    mesh: ["Adrenal Insufficiency"],
  },
  "adrenal insufficiency": {
    phrases: ["Addison's disease"],
    mesh: ["Adrenal Insufficiency"],
  },
  "cushings syndrome": { phrases: ["hypercortisolism"], mesh: ["Cushing Syndrome"] },
  goiter: { phrases: ["goitre"], mesh: ["Goiter"] },
  "urinary tract infection": {
    phrases: ["urinary tract infections"],
    mesh: ["Urinary Tract Infections"],
    abbrevs: ["UTI"],
  },
  "gastroesophageal reflux disease": {
    phrases: ["gastro-oesophageal reflux", "acid reflux"],
    mesh: ["Gastroesophageal Reflux"],
    abbrevs: ["GERD", "GORD"],
  },
  "acid reflux": {
    phrases: ["gastroesophageal reflux disease"],
    mesh: ["Gastroesophageal Reflux"],
    abbrevs: ["GERD", "GORD"],
  },
  heartburn: {
    phrases: ["gastroesophageal reflux disease"],
    mesh: ["Gastroesophageal Reflux"],
  },
  indigestion: { phrases: ["dyspepsia"], mesh: ["Dyspepsia"] },
  dyspepsia: { phrases: ["indigestion"], mesh: ["Dyspepsia"] },
  "irritable bowel syndrome": {
    mesh: ["Irritable Bowel Syndrome"],
    abbrevs: ["IBS"],
  },
  "polycystic ovary syndrome": {
    phrases: ["polycystic ovarian syndrome"],
    mesh: ["Polycystic Ovary Syndrome"],
    abbrevs: ["PCOS"],
  },
  "benign prostatic hyperplasia": {
    phrases: ["benign prostatic hypertrophy", "enlarged prostate", "lower urinary tract symptoms"],
    mesh: ["Prostatic Hyperplasia", "Lower Urinary Tract Symptoms"],
    abbrevs: ["BPH", "LUTS"],
  },
  "enlarged prostate": {
    phrases: ["benign prostatic hyperplasia"],
    mesh: ["Prostatic Hyperplasia"],
    abbrevs: ["BPH"],
  },
  shingles: { phrases: ["herpes zoster"], mesh: ["Herpes Zoster"] },
  "herpes zoster": { phrases: ["shingles"], mesh: ["Herpes Zoster"] },
  chickenpox: { phrases: ["varicella"], mesh: ["Chickenpox"] },
  "whooping cough": { phrases: ["pertussis"] },
  "glandular fever": {
    phrases: ["infectious mononucleosis"],
    mesh: ["Infectious Mononucleosis"],
  },
  "hay fever": { phrases: ["allergic rhinitis"], mesh: ["Rhinitis, Allergic"] },
  "allergic rhinitis": { phrases: ["hay fever"], mesh: ["Rhinitis, Allergic"] },
  "glue ear": {
    phrases: ["otitis media with effusion"],
    mesh: ["Otitis Media with Effusion"],
  },
  "frozen shoulder": { phrases: ["adhesive capsulitis"] },
  "tennis elbow": { phrases: ["lateral epicondylitis"] },
  "golfers elbow": { phrases: ["medial epicondylitis"] },
  "chronic obstructive pulmonary disease": {
    mesh: ["Pulmonary Disease, Chronic Obstructive"],
    abbrevs: ["COPD"],
  },
  "fatty liver": {
    phrases: [
      "non-alcoholic fatty liver disease", "nonalcoholic fatty liver disease",
      "metabolic dysfunction-associated steatotic liver disease",
      "steatotic liver disease", "MASLD", "NAFLD",
    ],
    mesh: ["Non-alcoholic Fatty Liver Disease"],
  },
  "nonalcoholic fatty liver disease": {
    phrases: [
      "metabolic dysfunction-associated steatotic liver disease",
      "steatotic liver disease", "MASLD", "NAFLD", "MASH",
    ],
    mesh: ["Non-alcoholic Fatty Liver Disease"],
  },
  "metabolic dysfunction associated steatotic liver disease": {
    phrases: ["MASLD", "NAFLD", "nonalcoholic fatty liver disease", "steatotic liver disease"],
    mesh: ["Non-alcoholic Fatty Liver Disease"],
  },
  eczema: { phrases: ["atopic dermatitis"], mesh: ["Dermatitis, Atopic"] },
  "atopic dermatitis": { phrases: ["eczema"], mesh: ["Dermatitis, Atopic"] },
  piles: { phrases: ["hemorrhoids"], mesh: ["Hemorrhoids"] },
  hemorrhoids: { phrases: ["piles"], mesh: ["Hemorrhoids"] },
  thrush: { phrases: ["candidiasis"], mesh: ["Candidiasis"] },
  ringworm: { phrases: ["tinea"], mesh: ["Tinea"] },
  "athletes foot": { phrases: ["tinea pedis"], mesh: ["Tinea Pedis"] },
  "cold sore": { phrases: ["herpes labialis"], mesh: ["Herpes Labialis"] },
  "pink eye": { phrases: ["conjunctivitis"], mesh: ["Conjunctivitis"] },
  conjunctivitis: { phrases: ["pink eye"], mesh: ["Conjunctivitis"] },
  "dry eye": { phrases: ["dry eye syndrome"], mesh: ["Dry Eye Syndromes"] },
  "ear infection": { phrases: ["otitis media"], mesh: ["Otitis Media"] },
  "sinus infection": { phrases: ["sinusitis", "rhinosinusitis"], mesh: ["Sinusitis"] },
  sinusitis: { phrases: ["rhinosinusitis"], mesh: ["Sinusitis"] },
  sciatica: { phrases: ["lumbar radiculopathy"], mesh: ["Sciatica"] },
  "slipped disc": {
    phrases: ["herniated disc", "intervertebral disc displacement"],
  },
  osteoarthritis: {
    phrases: ["degenerative joint disease"],
    mesh: ["Osteoarthritis"],
  },
  "rheumatoid arthritis": { mesh: ["Arthritis, Rheumatoid"], abbrevs: ["RA"] },
  "giant cell arteritis": {
    phrases: ["temporal arteritis"],
    mesh: ["Giant Cell Arteritis"],
    abbrevs: ["GCA"],
  },
  "polymyalgia rheumatica": { mesh: ["Polymyalgia Rheumatica"], abbrevs: ["PMR"] },
  "plantar fasciitis": { phrases: ["plantar heel pain"], mesh: ["Fasciitis, Plantar"] },
  "trigger finger": { phrases: ["stenosing tenosynovitis"] },
  "ingrown toenail": { phrases: ["onychocryptosis"] },
  "fungal nail infection": { phrases: ["onychomycosis", "tinea unguium"] },
  warts: { phrases: ["verruca"] },
  impetigo: { phrases: ["school sores"], mesh: [] },
  "head lice": { phrases: ["pediculosis capitis"] },
  threadworms: { phrases: ["pinworm", "enterobiasis"] },
  "bacterial vaginosis": { abbrevs: ["BV"] },
  "genital warts": { phrases: ["condyloma acuminatum"] },
  hiv: { phrases: ["human immunodeficiency virus"] },
  gallstones: { phrases: ["cholelithiasis"], mesh: ["Cholelithiasis"] },
  "kidney stones": {
    phrases: ["nephrolithiasis", "renal calculi", "urolithiasis"],
    mesh: ["Nephrolithiasis"],
  },
  "overactive bladder": { mesh: ["Urinary Bladder, Overactive"] },
  "erectile dysfunction": { phrases: ["impotence"], mesh: ["Erectile Dysfunction"] },
  "low testosterone": {
    phrases: ["testosterone deficiency", "hypogonadism"],
    mesh: ["Hypogonadism"],
  },
  fibroids: { phrases: ["uterine fibroids", "uterine leiomyoma"], mesh: ["Leiomyoma"] },
  "heavy periods": {
    phrases: ["heavy menstrual bleeding", "menorrhagia"],
    mesh: ["Menorrhagia"],
  },
  "period pain": { phrases: ["dysmenorrhea"], mesh: ["Dysmenorrhea"] },
  miscarriage: {
    phrases: ["spontaneous abortion", "pregnancy loss"],
    mesh: ["Abortion, Spontaneous"],
  },
  "postnatal depression": {
    phrases: ["postpartum depression"],
    mesh: ["Depression, Postpartum"],
  },
  "postpartum depression": {
    phrases: ["postnatal depression"],
    mesh: ["Depression, Postpartum"],
  },
  "cot death": {
    phrases: ["sudden infant death syndrome"],
    mesh: ["Sudden Infant Death"],
    abbrevs: ["SIDS"],
  },
  "febrile convulsion": {
    phrases: ["febrile seizure"],
    mesh: ["Seizures, Febrile"],
  },
  "heart attack": { phrases: ["myocardial infarction"], mesh: ["Myocardial Infarction"] },
  "mini stroke": {
    phrases: ["transient ischemic attack"],
    mesh: ["Ischemic Attack, Transient"],
    abbrevs: ["TIA"],
  },
  stroke: { phrases: ["cerebrovascular accident"], mesh: ["Stroke"], abbrevs: ["CVA"] },
  "atrial fibrillation": { mesh: ["Atrial Fibrillation"], abbrevs: ["AF"] },
  "deep vein thrombosis": {
    phrases: ["venous thromboembolism"],
    mesh: ["Venous Thromboembolism"],
    abbrevs: ["DVT", "VTE"],
  },
  "pulmonary embolism": { mesh: ["Pulmonary Embolism"], abbrevs: ["PE"] },
  "peripheral arterial disease": {
    phrases: ["peripheral artery disease"],
    mesh: ["Peripheral Arterial Disease"],
    abbrevs: ["PAD"],
  },
  "celiac disease": {
    phrases: ["gluten-sensitive enteropathy"],
    mesh: ["Celiac Disease"],
  },
  "inflammatory bowel disease": {
    phrases: ["Crohn's disease", "ulcerative colitis"],
    mesh: ["Inflammatory Bowel Diseases"],
    abbrevs: ["IBD"],
  },
  "bowel cancer": {
    phrases: ["colorectal cancer", "colon cancer"],
    mesh: ["Colorectal Neoplasms"],
  },
  "colorectal cancer": {
    phrases: ["bowel cancer", "colon cancer"],
    mesh: ["Colorectal Neoplasms"],
  },
  hematuria: { phrases: ["blood in urine"], mesh: ["Hematuria"] },
  "blood in urine": { phrases: ["hematuria"], mesh: ["Hematuria"] },
  "vitamin b12 deficiency": {
    phrases: ["cobalamin deficiency", "B12 deficiency"],
    mesh: ["Vitamin B 12 Deficiency"],
  },
  "iron deficiency anemia": { mesh: ["Anemia, Iron-Deficiency"] },
  "pressure sore": {
    phrases: ["pressure ulcer", "bedsore"],
    mesh: ["Pressure Ulcer"],
  },
  "leg ulcer": { phrases: ["venous leg ulcer"], mesh: ["Leg Ulcer"] },
  "varicose veins": { mesh: ["Varicose Veins"] },
  "restless legs syndrome": { mesh: ["Restless Legs Syndrome"] },
  "sleep apnea": {
    phrases: ["obstructive sleep apnea", "obstructive sleep apnoea", "sleep apnoea"],
    mesh: ["Sleep Apnea, Obstructive"],
    abbrevs: ["OSA"],
  },
  "obstructive sleep apnea": {
    phrases: ["obstructive sleep apnoea", "sleep apnea"],
    mesh: ["Sleep Apnea, Obstructive"],
    abbrevs: ["OSA"],
  },
  "chronic fatigue syndrome": {
    phrases: ["myalgic encephalomyelitis"],
    mesh: ["Fatigue Syndrome, Chronic"],
    abbrevs: ["ME/CFS"],
  },
  "long covid": {
    phrases: ["post-acute sequelae of SARS-CoV-2", "post COVID-19 condition"],
    abbrevs: ["PASC"],
  },
  flu: { phrases: ["influenza"], mesh: ["Influenza, Human"] },
  "common cold": {
    phrases: ["upper respiratory tract infection"],
    mesh: ["Common Cold"],
  },
  "sore throat": { phrases: ["pharyngitis"], mesh: ["Pharyngitis"] },
  nosebleed: { phrases: ["epistaxis"], mesh: ["Epistaxis"] },
  "mouth ulcer": { phrases: ["aphthous ulcer"], mesh: ["Stomatitis, Aphthous"] },
  "bad breath": { phrases: ["halitosis"], mesh: ["Halitosis"] },
  "difficulty swallowing": { phrases: ["dysphagia"], mesh: ["Deglutition Disorders"] },
  depression: {
    phrases: ["depressive disorder", "major depressive disorder"],
    mesh: ["Depression"],
  },
  anxiety: { phrases: ["anxiety disorder"], mesh: ["Anxiety Disorders"] },
  dementia: { phrases: ["neurocognitive disorder"], mesh: ["Dementia"] },
  delirium: { phrases: ["acute confusion"], mesh: ["Delirium"] },
  "bipolar disorder": { phrases: ["manic depression"], mesh: ["Bipolar Disorder"] },
  autism: {
    phrases: ["autism spectrum disorder"],
    mesh: ["Autism Spectrum Disorder"],
    abbrevs: ["ASD"],
  },
  adhd: {
    phrases: ["attention deficit hyperactivity disorder"],
    mesh: ["Attention Deficit Disorder with Hyperactivity"],
  },
  "attention deficit hyperactivity disorder": {
    mesh: ["Attention Deficit Disorder with Hyperactivity"],
    abbrevs: ["ADHD"],
  },
  ptsd: {
    phrases: ["post-traumatic stress disorder"],
    mesh: ["Stress Disorders, Post-Traumatic"],
  },
  "post traumatic stress disorder": {
    mesh: ["Stress Disorders, Post-Traumatic"],
    abbrevs: ["PTSD"],
  },
  ocd: {
    phrases: ["obsessive-compulsive disorder"],
    mesh: ["Obsessive-Compulsive Disorder"],
  },
  "obsessive compulsive disorder": {
    mesh: ["Obsessive-Compulsive Disorder"],
    abbrevs: ["OCD"],
  },
  "parkinsons disease": { phrases: ["Parkinson disease"], mesh: ["Parkinson Disease"] },
  "multiple sclerosis": { mesh: ["Multiple Sclerosis"], abbrevs: ["MS"] },
  "motor neuron disease": {
    phrases: ["amyotrophic lateral sclerosis"],
    mesh: ["Motor Neuron Disease"],
    abbrevs: ["ALS"],
  },
  "bells palsy": { phrases: ["facial nerve palsy"], mesh: ["Facial Paralysis"] },
  vertigo: { phrases: ["benign paroxysmal positional vertigo"], mesh: ["Vertigo"], abbrevs: ["BPPV"] },
  tinnitus: { mesh: ["Tinnitus"] },
  "hearing loss": { phrases: ["deafness"], mesh: ["Hearing Loss"] },
  "macular degeneration": {
    phrases: ["age-related macular degeneration"],
    mesh: ["Macular Degeneration"],
    abbrevs: ["AMD"],
  },
  "nasal polyps": { mesh: ["Nasal Polyps"] },
  tonsillitis: { mesh: ["Tonsillitis"] },
  quinsy: { phrases: ["peritonsillar abscess"], mesh: ["Peritonsillar Abscess"] },
  menopause: {
    phrases: ["menopausal symptoms"],
    mesh: ["Menopause"],
  },
  "hormone replacement therapy": {
    phrases: ["menopausal hormone therapy"],
    mesh: ["Hormone Replacement Therapy"],
    abbrevs: ["HRT"],
  },
  contraception: { phrases: ["birth control"], mesh: ["Contraception"] },
  "emergency contraception": { phrases: ["morning after pill"] },
  "smoking cessation": {
    phrases: ["tobacco cessation", "quit smoking"],
    mesh: ["Tobacco Use Cessation"],
  },
  "alcohol dependence": {
    phrases: ["alcohol use disorder"],
    mesh: ["Alcoholism"],
  },
  "opioid dependence": {
    phrases: ["opioid use disorder"],
    mesh: ["Opioid-Related Disorders"],
  },
  "metabolic syndrome": { phrases: ["insulin resistance syndrome"], mesh: ["Metabolic Syndrome"] },
  osteoporosis: { mesh: ["Osteoporosis"] },
  asthma: { mesh: ["Asthma"] },
  psoriasis: { mesh: ["Psoriasis"] },
  acne: { phrases: ["acne vulgaris"], mesh: ["Acne Vulgaris"] },
  cellulitis: { mesh: ["Cellulitis"] },
  pneumonia: {
    phrases: ["community-acquired pneumonia", "community acquired pneumonia"],
    mesh: ["Pneumonia"],
  },
  obesity: { mesh: ["Obesity"] },
};

/** Curated proposals for one term, with AU spelling variants of phrases. */
export function curatedProposalsForTerm(term: string): EvidenceProposal[] {
  const entry = CURATED[canonicalKey(term)];
  if (!entry) return [];
  const proposals: EvidenceProposal[] = [];
  const push = (p: EvidenceProposal) => {
    if (normKey(p.label) === normKey(term) && p.field === "tiab") return;
    if (proposals.some((x) => termKey(x.label, x.field) === termKey(p.label, p.field)))
      return;
    proposals.push(p);
  };
  for (const phrase of entry.phrases ?? []) {
    push({ label: phrase, kind: "synonym", field: "tiab", source: "curated", autoWiden: true });
    const variant = spellingVariant(phrase);
    if (variant)
      push({ label: variant, kind: "synonym", field: "tiab", source: "curated", autoWiden: true });
  }
  for (const label of entry.mesh ?? [])
    push({ label, kind: "mesh", field: "mesh", source: "curated", autoWiden: true });
  for (const label of entry.broadMesh ?? [])
    push({
      label, kind: "mesh", field: "mesh", source: "curated",
      autoWiden: false, broad: true,
    });
  for (const label of entry.abbrevs ?? [])
    push({
      label, kind: "abbrev", field: "tiab", source: "curated",
      autoWiden: false, ambiguous: true,
    });
  return proposals;
}

/** Curated proposals for the condition group of a query. */
export function curatedProposalsForGroups(groups: EvidenceGroups): EvidenceProposal[] {
  const seen = new Set<string>();
  const out: EvidenceProposal[] = [];
  for (const term of groups[0] ?? []) {
    if (term.field !== "tiab") continue;
    for (const proposal of curatedProposalsForTerm(term.text)) {
      const key = termKey(proposal.label, proposal.field);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(proposal);
    }
  }
  return out;
}

/**
 * Search concepts derived from the note: title + aliases are the
 * condition (on by default), spelling variants join them, curated
 * synonym/MeSH/abbreviation proposals are chips (off by default —
 * auto-widen adds the safe ones only when results are scarce, and
 * says so), wikilinks are candidate intervention/population terms
 * (off by default — AND-ing them narrows unpredictably).
 */
export function deriveConcepts(
  title: string,
  aliases: string[],
  wikilinks: string[],
): EvidenceConcept[] {
  const concepts: EvidenceConcept[] = [];
  const seen = new Set<string>();
  const add = (
    label: string,
    kind: EvidenceConcept["kind"],
    defaultOn: boolean,
    extra?: Partial<EvidenceConcept>,
  ) => {
    const clean = cleanTerm(label);
    if (!clean || clean.length < 2) return;
    const field = extra?.field ?? "tiab";
    const key = termKey(clean, field);
    if (seen.has(key)) return;
    seen.add(key);
    concepts.push({
      id: `${kind}:${key}`,
      label: clean,
      kind,
      field,
      defaultOn,
      ...extra,
    });
  };

  // Title, with a trailing parenthetical abbreviation split into an alias.
  const paren = title.match(/^(.*?)\s*\(([^)]{2,30})\)\s*$/);
  add(paren?.[1] ?? title, "condition", true);
  if (paren?.[2]) add(paren[2], "alias", true);
  for (const alias of aliases.slice(0, 6)) add(alias, "alias", true);

  // Spelling variants of the condition terms.
  for (const concept of [...concepts]) {
    const variant = spellingVariant(concept.label);
    if (variant) add(variant, "variant", true);
  }

  // Curated synonym / MeSH / abbreviation proposals for the condition.
  // Known GP clusters (spec v2) start ON — the literature rarely uses
  // the umbrella title word (hyperlipidemia -> dyslipidaemia) — while
  // abbreviations and broad MeSH always stay chips-only.
  const CLUSTER_ON = new Set([
    "hyperlipidemia", "dyslipidemia", "hypercholesterolemia",
    "familial hyperlipidemia", "familial hypercholesterolemia",
    "nafld", "masld", "fatty liver", "nonalcoholic fatty liver disease",
    "metabolic dysfunction associated steatotic liver disease",
    "gestational diabetes", "diabetes in pregnancy", "gdm",
    "osa", "sleep apnea", "obstructive sleep apnea",
    "copd", "chronic obstructive pulmonary disease",
    "ckd", "chronic kidney disease",
    "pcos", "polycystic ovary syndrome",
    "gord", "gerd", "gastroesophageal reflux disease", "acid reflux",
    "bph", "benign prostatic hyperplasia", "enlarged prostate",
    "heart failure", "back pain", "low back pain",
    "b12 deficiency", "vitamin b12 deficiency",
    "atrial fibrillation", "osteoporosis", "statin", "statins", "chest pain",
    // Broad GP topics: MeSH/synonym cluster on so landmark guidelines
    // indexed under the descriptor are not missed.
    "type 2 diabetes", "type 1 diabetes", "hypertension", "asthma",
    "depression", "anxiety", "dementia", "eczema", "atopic dermatitis",
    "psoriasis", "acne", "cellulitis", "urinary tract infection",
    "pneumonia", "menopause", "obesity", "hypothyroidism",
    "hyperthyroidism", "osteoarthritis", "adhd",
    "attention deficit hyperactivity disorder",
  ]);
  const conditionLabels = concepts
    .filter((c) => c.kind === "condition" || c.kind === "alias")
    .map((c) => c.label);
  for (const label of conditionLabels) {
    const clusterOn = CLUSTER_ON.has(canonicalKey(label));
    for (const proposal of curatedProposalsForTerm(label)) {
      add(
        proposal.label,
        proposal.kind === "entry" ? "synonym" : proposal.kind,
        clusterOn && proposal.kind !== "abbrev" && !proposal.broad,
        {
          field: proposal.field,
          source: proposal.source,
          autoWiden: proposal.autoWiden,
          broad: proposal.broad,
          ambiguous: proposal.ambiguous,
        },
      );
    }
  }

  // Wikilinks by frequency in the note, capped.
  const freq = new Map<string, { label: string; count: number }>();
  for (const link of wikilinks) {
    const clean = cleanTerm(link);
    const key = normKey(clean);
    if (!key) continue;
    const entry = freq.get(key);
    if (entry) entry.count++;
    else freq.set(key, { label: clean, count: 1 });
  }
  const links = [...freq.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 10);
  for (const link of links) add(link.label, "link", false);

  return concepts;
}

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
function quoteTerm(term: string): string {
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

/* ---------- ranking ---------- */

const AU_JOURNALS = [
  "med j aust",
  "medical journal of australia",
  "aust j gen pract",
  "australian journal of general practice",
  "australian prescriber",
  "australian family physician",
  "intern med j",
  "internal medicine journal",
  "australian and new zealand journal",
  "anz j",
];

export function isAuRelevant(text: string, journal: string): boolean {
  const j = journal.toLowerCase();
  if (AU_JOURNALS.some((name) => j.includes(name))) return true;
  return /\baustralia(n)?\b/i.test(text);
}

/**
 * Issuer authority registry, region-tiered (HK > Global > UK/US >
 * AUS > EU > Other). Detected from title/authors/affiliation only,
 * never the abstract (which cites other issuers). Detection order is
 * the hierarchy order, so a joint Global + UK/US guideline reads as
 * Global, a joint ACC/AHA + ESC guideline reads as US, and an
 * ACR/EULAR guideline as US, matching the ranking.
 */
const ISSUERS: [RegExp, string, EvidenceRegion][] = [
  /* HK */
  [/hong kong college of family physicians|\bHKCFP\b/i, "HKCFP", "HK"],
  [/hong kong college of paediatricians/i, "HK College of Paediatricians", "HK"],
  [/hong kong college of physicians/i, "HK College of Physicians", "HK"],
  [/hong kong society of rheumatology|\bHKSR\b/i, "Hong Kong Society of Rheumatology", "HK"],
  [/osteoporosis society of hong kong|\bOSHK\b/i, "Osteoporosis Society of Hong Kong", "HK"],
  [/hong kong cardiovascular task force/i, "Hong Kong Cardiovascular Task Force", "HK"],
  [/hong kong society of gastroenterology/i, "Hong Kong Society of Gastroenterology", "HK"],
  [/centre for health protection/i, "Centre for Health Protection (HK)", "HK"],
  [/primary healthcare commission|health bureau.*hong kong|hong kong.*health bureau/i, "Health Bureau (HK)", "HK"],
  [/hospital authority.*hong kong|hong kong.*hospital authority/i, "Hospital Authority (HK)", "HK"],
  [/department of health.*hong kong|hong kong.*department of health/i, "Department of Health (HK)", "HK"],
  [/hong kong medical journal|\bHKMJ\b/i, "Hong Kong Medical Journal", "HK"],
  /* Global standards — badged, never treated as EU */
  [/international evidence-based guideline.*polycystic/i, "International PCOS guideline", "GLOBAL"],
  [/[Gg]lobal [Ii]nitiative for [Aa]sthma|\bGINA\b/, "GINA", "GLOBAL"],
  [/[Gg]lobal [Ii]nitiative for [Cc]hronic [Oo]bstructive|\bGOLD\b/, "GOLD", "GLOBAL"],
  [/\bKDIGO\b|[Kk]idney [Dd]isease: [Ii]mproving [Gg]lobal/, "KDIGO", "GLOBAL"],
  [/[Ww]orld [Hh]ealth [Oo]rganization|\bWHO\b/, "WHO", "GLOBAL"],
  [/international diabetes federation/i, "IDF", "GLOBAL"],
  [/international society of hypertension/i, "ISH", "GLOBAL"],
  [/international menopause society/i, "IMS", "GLOBAL"],
  [/surviving sepsis/i, "Surviving Sepsis", "GLOBAL"],
  /* UK */
  [/[Nn]ational [Ii]nstitute for [Hh]ealth and [Cc]are [Ee]xcellence|\bNICE\b/, "NICE", "UK"],
  [/scottish intercollegiate guidelines network|\bSIGN\b/, "SIGN", "UK"],
  [/royal college of general practitioners|\bRCGP\b/i, "RCGP", "UK"],
  [/british thoracic society|\bBTS\b/, "British Thoracic Society", "UK"],
  [/british society for rheumatology/i, "British Society for Rheumatology", "UK"],
  [/british menopause society/i, "British Menopause Society", "UK"],
  [/british hiv association|\bBHIVA\b/i, "BHIVA", "UK"],
  [/diabetes uk/i, "Diabetes UK", "UK"],
  [/uk kidney association|renal association.*uk/i, "UK Kidney Association", "UK"],
  [/royal college of physicians of london|royal college of physicians\b/i, "Royal College of Physicians", "UK"],
  [/healthcare improvement scotland/i, "Healthcare Improvement Scotland", "UK"],
  [/british society/i, "British society", "UK"],
  /* US */
  [/american college of cardiology|american heart association|heart failure society of america|\bACC\/AHA\b|\bAHA\/ACC\b|\bHFSA\b/i, "ACC/AHA", "US"],
  [/american diabetes association/i, "ADA", "US"],
  [/[Ee]ndocrine [Ss]ociety/, "Endocrine Society", "US"],
  [/american thyroid association/i, "American Thyroid Association", "US"],
  [/[Aa]merican [Cc]ollege of [Oo]bstetricians|\bACOG\b/, "ACOG", "US"],
  [/[Aa]merican [Aa]ssociation for the [Ss]tudy of [Ll]iver|\bAASLD\b/, "AASLD", "US"],
  [/american college of rheumatology/i, "ACR", "US"],
  [/[Ii]nfectious [Dd]iseases [Ss]ociety of [Aa]merica|\bIDSA\b/, "IDSA", "US"],
  [/US [Pp]reventive [Ss]ervices [Tt]ask [Ff]orce|\bUSPSTF\b/, "USPSTF", "US"],
  [/centers for disease control|\bCDC\b/, "CDC", "US"],
  [/american academy of dermatology/i, "AAD", "US"],
  [/american academy of pediatrics|\bAAP\b/i, "AAP", "US"],
  [/american college of physicians|\bACP\b/i, "ACP", "US"],
  [/american thoracic society|\bATS\b/i, "ATS", "US"],
  [/american gastroenterological association|\bAGA\b/i, "AGA", "US"],
  [/american society of clinical oncology|\bASCO\b/i, "ASCO", "US"],
  [/american association of clinical endocrinology|american college of endocrinology/i, "AACE", "US"],
  [/american academy of family physicians|\bAAFP\b/i, "AAFP", "US"],
  [/national kidney foundation|\bNKF\b/i, "NKF", "US"],
  [/american society of nephrology/i, "ASN", "US"],
  [/american psychiatric association/i, "APA", "US"],
  [/american psychological association/i, "APA (psychology)", "US"],
  [/american academy of child and adolescent psychiatry/i, "AACAP", "US"],
  [/american urological association/i, "AUA", "US"],
  [/american society of hematology/i, "ASH", "US"],
  [/american academy of neurology/i, "AAN", "US"],
  [/american geriatrics society/i, "American Geriatrics Society", "US"],
  [/(?<!canadian )(?<!asia pacific )heart rhythm society/i, "Heart Rhythm Society", "US"],
  [/national lipid association/i, "National Lipid Association", "US"],
  [/society for maternal-fetal medicine/i, "SMFM", "US"],
  [/infectious diseases society/i, "IDSA", "US"],
  /* AUS */
  [/royal australian college of general practitioners|\bRACGP\b/i, "RACGP", "AUS"],
  [/australian commission on safety and quality|\bACSQHC\b/i, "ACSQHC", "AUS"],
  [/national health and medical research council|\bNHMRC\b/i, "NHMRC", "AUS"],
  [/cardiac society of australia and new zealand|\bCSANZ\b/i, "CSANZ", "AUS"],
  [/national heart foundation of australia|heart foundation australia/i, "Heart Foundation", "AUS"],
  [/australasian diabetes in pregnancy society|\bADIPS\b/i, "ADIPS", "AUS"],
  [/diabetes australia/i, "Diabetes Australia", "AUS"],
  [/kidney health australia|\bCARI\b/i, "Kidney Health Australia/CARI", "AUS"],
  [/cancer council/i, "Cancer Council", "AUS"],
  [/australian college of rural and remote medicine|\bACRRM\b/i, "ACRRM", "AUS"],
  [/royal australian and new zealand college of obstetricians|\bRANZCOG\b/i, "RANZCOG", "AUS"],
  [/royal australian and new zealand college of psychiatrists|\bRANZCP\b/i, "RANZCP", "AUS"],
  [/royal australasian college of physicians|\bRACP\b/i, "RACP", "AUS"],
  [/australian and new zealand intensive care society|\bANZICS\b/i, "ANZICS", "AUS"],
  [/stroke foundation/i, "Stroke Foundation", "AUS"],
  [/national asthma council|australian asthma handbook/i, "National Asthma Council", "AUS"],
  [/asthma australia/i, "Asthma Australia", "AUS"],
  [/lung foundation australia|copd-x/i, "Lung Foundation Australia", "AUS"],
  [/arthritis australia/i, "Arthritis Australia", "AUS"],
  [/healthy bones australia/i, "Healthy Bones Australia", "AUS"],
  [/hypertension australia/i, "Hypertension Australia", "AUS"],
  [/australasian menopause society/i, "Australasian Menopause Society", "AUS"],
  [/therapeutic guidelines/i, "Therapeutic Guidelines", "AUS"],
  [/australian technical advisory group on immunisation|\bATAGI\b/i, "ATAGI", "AUS"],
  [/beyond blue/i, "Beyond Blue", "AUS"],
  [/black dog institute/i, "Black Dog Institute", "AUS"],
  [/australasian society for hiv|\bASHM\b/i, "ASHM", "AUS"],
  [/australasian sexual health/i, "Australasian Sexual Health", "AUS"],
  [/australian and new zealand society|australasian society|australian society/i, "Australian society", "AUS"],
  [/australian living evidence|living evidence for diabetes|australian evidence-based clinical guidelines/i, "AU living guideline", "AUS"],
  /* EU */
  [/[Ee]uropean [Ss]ociety of [Cc]ardiology|\bESC\b/, "ESC", "EU"],
  [/[Ee]uropean [Aa]ssociation for the [Ss]tudy of the [Ll]iver|\bEASL\b/, "EASL", "EU"],
  [/[Ee]uropean [Ll]eague [Aa]gainst [Rr]heumatism|[Ee]uropean [Aa]lliance of [Aa]ssociations for [Rr]heumatology|\bEULAR\b/, "EULAR", "EU"],
  [/european society of hypertension/i, "ESH", "EU"],
  [/european thyroid association|\bETA guidelines/i, "ETA", "EU"],
  [/european academy of dermatology|\bEADV\b/i, "EADV", "EU"],
  [/european respiratory society|\bERS\b/i, "ERS", "EU"],
  [/european society of endocrinology/i, "ESE", "EU"],
  [/european association for the study of diabetes|\bEASD\b/i, "EASD", "EU"],
  [/european society for medical oncology|\bESMO\b/i, "ESMO", "EU"],
  [/european association of urology/i, "EAU", "EU"],
  [/european heart rhythm association/i, "EHRA", "EU"],
  [/european association for the study of obesity/i, "EASO", "EU"],
  [/european menopause and andropause society|\bEMAS\b/, "EMAS", "EU"],
  [/euroguiderm/i, "EuroGuiDerm", "EU"],
  [/european (society|association|academy|college|federation|league)/i, "European society", "EU"],
  /* Other */
  [/[Cc]anadian [Nn]etwork for [Mm]ood and [Aa]nxiety|\bCANMAT\b/, "CANMAT", "OTHER"],
  [/diabetes canada/i, "Diabetes Canada", "OTHER"],
  [/society of obstetricians and gyn/i, "SOGC", "OTHER"],
  [/canadian cardiovascular society/i, "CCS", "OTHER"],
  [/canadian (society|task force|association)/i, "Canadian society", "OTHER"],
  [/asia pacific heart rhythm society/i, "APHRS", "OTHER"],
  [/(japanese|chinese|korean|brazilian|indian|taiwanese|thai|malaysian|singapore) society/i, "Regional society", "OTHER"],
];

export interface IssuerInfo {
  label: string;
  au: boolean;
  region: EvidenceRegion;
}

export function issuerFor(
  item: Pick<EvidenceItem, "title" | "journal" | "authors" | "abstract"> &
    Partial<Pick<EvidenceItem, "affiliation">>,
): IssuerInfo | null {
  const hay = `${item.title} ${item.authors} ${item.affiliation ?? ""}`;
  for (const [re, label, region] of ISSUERS) {
    // WHO collaborating-centre affiliations are not WHO guidelines.
    const target = label === "WHO" ? `${item.title} ${item.authors}` : hay;
    if (!re.test(target)) continue;
    // Canadian Stroke Foundation etc. is not the AU issuer.
    if (region === "AUS" && /canad/i.test(hay) && !/australia/i.test(hay))
      return { label, au: false, region: "OTHER" };
    return { label, au: region === "AUS", region };
  }
  // ADA as a bare acronym only when the record is plainly diabetes.
  if (/\bADA\b/.test(hay) && /diabetes/i.test(hay))
    return { label: "ADA", au: false, region: "US" };
  return null;
}

/** Guideline-site domains: issuer + region, also used to region-tag
 *  any item whose URL sits on a known guideline domain. */
export const GUIDELINE_DOMAINS: { domain: string; issuer: string; region: EvidenceRegion }[] = [
  { domain: "hkcfp.org.hk", issuer: "HKCFP", region: "HK" },
  { domain: "ha.org.hk", issuer: "Hospital Authority (HK)", region: "HK" },
  { domain: "healthbureau.gov.hk", issuer: "Health Bureau (HK)", region: "HK" },
  { domain: "chp.gov.hk", issuer: "Centre for Health Protection (HK)", region: "HK" },
  { domain: "dh.gov.hk", issuer: "Department of Health (HK)", region: "HK" },
  { domain: "hkmj.org", issuer: "Hong Kong Medical Journal", region: "HK" },
  { domain: "paediatrician.org.hk", issuer: "HK College of Paediatricians", region: "HK" },
  { domain: "nice.org.uk", issuer: "NICE", region: "UK" },
  { domain: "sign.ac.uk", issuer: "SIGN", region: "UK" },
  { domain: "rcgp.org.uk", issuer: "RCGP", region: "UK" },
  { domain: "cdc.gov", issuer: "CDC", region: "US" },
  { domain: "uspreventiveservicestaskforce.org", issuer: "USPSTF", region: "US" },
  { domain: "acc.org", issuer: "ACC", region: "US" },
  { domain: "heart.org", issuer: "AHA", region: "US" },
  { domain: "diabetes.org", issuer: "ADA", region: "US" },
  { domain: "acog.org", issuer: "ACOG", region: "US" },
  { domain: "idsociety.org", issuer: "IDSA", region: "US" },
  { domain: "aafp.org", issuer: "AAFP", region: "US" },
  { domain: "aap.org", issuer: "AAP", region: "US" },
  { domain: "rheumatology.org", issuer: "ACR", region: "US" },
  { domain: "aad.org", issuer: "AAD", region: "US" },
  { domain: "endocrine.org", issuer: "Endocrine Society", region: "US" },
  { domain: "thyroid.org", issuer: "American Thyroid Association", region: "US" },
  { domain: "aasld.org", issuer: "AASLD", region: "US" },
  { domain: "gastro.org", issuer: "AGA", region: "US" },
  { domain: "psychiatry.org", issuer: "APA", region: "US" },
  { domain: "apa.org", issuer: "APA (psychology)", region: "US" },
  { domain: "racgp.org.au", issuer: "RACGP", region: "AUS" },
  { domain: "heartfoundation.org.au", issuer: "Heart Foundation", region: "AUS" },
  { domain: "safetyandquality.gov.au", issuer: "ACSQHC", region: "AUS" },
  { domain: "wiki.cancer.org.au", issuer: "Cancer Council Australia", region: "AUS" },
  { domain: "kidney.org.au", issuer: "Kidney Health Australia", region: "AUS" },
  { domain: "asthmahandbook.org.au", issuer: "National Asthma Council", region: "AUS" },
  { domain: "health.gov.au", issuer: "Australian Government Department of Health", region: "AUS" },
  { domain: "escardio.org", issuer: "ESC", region: "EU" },
  { domain: "easl.eu", issuer: "EASL", region: "EU" },
  { domain: "eular.org", issuer: "EULAR", region: "EU" },
  { domain: "ginasthma.org", issuer: "GINA", region: "GLOBAL" },
  { domain: "goldcopd.org", issuer: "GOLD", region: "GLOBAL" },
  { domain: "kdigo.org", issuer: "KDIGO", region: "GLOBAL" },
  { domain: "who.int", issuer: "WHO", region: "GLOBAL" },
];

export function domainInfoFor(url: string): { domain: string; issuer: string; region: EvidenceRegion } | null {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  return (
    GUIDELINE_DOMAINS.find(
      (d) => host === d.domain || host.endsWith(`.${d.domain}`),
    ) ?? null
  );
}

const REGION_HEURISTICS: [RegExp, EvidenceRegion][] = [
  [/hong kong/i, "HK"],
  [/\b(united kingdom|england|scotland|wales|northern ireland)\b/i, "UK"],
  [/\b(united states|u\.s\.a\.?|usa)\b/i, "US"],
  [/\baustralia(n)?\b/i, "AUS"],
  [/\b(germany|france|italy|spain|netherlands|belgium|sweden|denmark|norway|finland|austria|switzerland|poland|portugal|greece|ireland|czech|hungary|croatia|romania)\b/i, "EU"],
  [/\b(canada|japan|china|taiwan|korea|india|brazil|mexico|south africa|new zealand|singapore|malaysia|thailand)\b/i, "OTHER"],
];

const JOURNAL_REGIONS: [RegExp, EvidenceRegion][] = [
  [/hong kong med/i, "HK"],
  [/med j aust|medical journal of australia|aust j gen pract|australian journal of general practice|australian prescriber|intern med j|internal medicine journal/i, "AUS"],
  [/eur heart j|european heart journal|european journal/i, "EU"],
  [/^bmj|british medical journal|british journal/i, "UK"],
  [/circulation|j am coll cardiol|journal of the american|diabetes care|thyroid/i, "US"],
];

/**
 * Region tier for an item: preset (registry / guideline-site) first,
 * then issuer registry, then URL domain, then affiliation/title
 * geography, then journal. Unknown is OTHER, never guessed upward.
 */
export function regionForItem(item: EvidenceItem): EvidenceRegion {
  if (item.region) return item.region;
  const issuerInfo = issuerFor(item);
  if (issuerInfo && (!item.issuer || item.issuer.includes(issuerInfo.label) || issuerInfo.label.includes(item.issuer)))
    return issuerInfo.region;
  if (item.issuer) {
    const byLabel = ISSUERS.find(([, label]) => label === item.issuer);
    if (byLabel) return byLabel[2];
    for (const [re, region] of REGION_HEURISTICS)
      if (re.test(item.issuer)) return region;
  }
  const domain = domainInfoFor(item.url);
  if (domain) return domain.region;
  if (issuerInfo) return issuerInfo.region;
  const geo = `${item.title} ${item.affiliation ?? ""}`;
  for (const [re, region] of REGION_HEURISTICS)
    if (re.test(geo)) return region;
  for (const [re, region] of JOURNAL_REGIONS)
    if (re.test(item.journal)) return region;
  if (item.au) return "AUS";
  return "OTHER";
}

/** Badge text for a guideline item, e.g. "HK", "Global standard",
 *  or the dated-HK warning. Null for OTHER (no badge). */
export function regionBadgeLabel(item: EvidenceItem): string | null {
  const region = regionForItem(item);
  const age = item.year ? new Date().getFullYear() - Number(item.year) : 0;
  if (region === "HK" && age > 5)
    return "HK · dated — check Global/UK/US for currency";
  return REGION_BADGE[region];
}

export function tierFor(types: string[], journal: string): EvidenceTier {
  const t = types.map((x) => x.toLowerCase());
  if (t.some((x) => x.includes("practice guideline") || x === "guideline")) return 1;
  if (
    t.some((x) => x.includes("systematic review") || x.includes("meta-analysis")) ||
    /cochrane/i.test(journal)
  )
    return 2;
  if (t.some((x) => x.includes("randomized controlled trial") || x.includes("clinical trial")))
    return 3;
  return 4;
}

export const TIER_LABEL: Record<EvidenceTier, string> = {
  1: "Guidelines",
  2: "Systematic reviews & meta-analyses",
  3: "Trials",
  4: "Other",
};

/* ---------- relevance: where does the concept actually match? ---------- */

/** Lowercase, diacritic-free, punctuation as spaces, padded for phrase tests. */
function normText(s: string): string {
  const clean = s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return clean ? ` ${clean} ` : " ";
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Short all-caps aliases (AF, GDM) match case-sensitively as whole words. */
function isAbbreviation(term: string): boolean {
  return /^[A-Z][A-Z0-9]{1,5}$/.test(term.trim());
}

function termOccurrences(term: string, raw: string, normed: string): number {
  if (isAbbreviation(term)) {
    return raw.match(new RegExp(`\\b${escapeRegExp(term.trim())}\\b`, "g"))?.length ?? 0;
  }
  const phrase = normText(term).trim();
  if (!phrase) return 0;
  const variants = [phrase, `${phrase}s`];
  if (phrase.endsWith("s")) variants.push(phrase.slice(0, -1));
  let count = 0;
  for (const variant of variants) {
    let at = normed.indexOf(` ${variant} `);
    while (at !== -1) {
      count++;
      at = normed.indexOf(` ${variant} `, at + variant.length);
    }
  }
  return count;
}

/**
 * Every word of the term present in the text (any order), allowing a
 * shared stem for long words: osteoporosis/osteoporotic,
 * diabetes/diabetic, hypertension/hypertensive. Catches MeSH's reversed
 * forms too ("Diabetes, Gestational").
 */
function allWordsIn(term: string, normed: string): boolean {
  const words = normText(term).trim().split(" ").filter((w) => w.length >= 3);
  if (!words.length) return false;
  const tokens = normed.trim().split(" ");
  return words.every((word) =>
    tokens.some(
      (token) =>
        token === word ||
        token === `${word}s` ||
        word === `${token}s` ||
        (word.length >= 8 && token.startsWith(word.slice(0, 6))) ||
        (token.length >= 8 && word.startsWith(token.slice(0, 6))),
    ),
  );
}

interface GroupScore {
  score: number;
  match: EvidenceMatch;
}

function scoreGroup(item: EvidenceItem, terms: EvidenceTerm[]): GroupScore {
  const titleNorm = normText(item.title);
  const abstractNorm = normText(item.abstract);
  let best: GroupScore = { score: 0, match: "none" };
  let meshMajorHit = false;
  let meshMinorHit = false;
  const consider = (score: number, match: EvidenceMatch) => {
    if (score > best.score) best = { score, match };
  };
  for (const { text: term, field } of terms) {
    const abbrev = isAbbreviation(term);
    if (field === "words") {
      // Widen step 3: every significant word present, any order. Below
      // an exact-phrase title match, above a scattered abstract mention.
      if (allWordsIn(term, titleNorm)) consider(75, "title");
      else if (item.abstract && allWordsIn(term, abstractNorm))
        consider(45, "abstract");
    } else if (field === "mesh") {
      // Descriptor words in the title/abstract are a real mention
      // (MeSH labels are often reversed: "Hyperlipidemia, Familial
      // Combined" vs a title's "familial combined hyperlipidemia").
      if (allWordsIn(term, titleNorm)) consider(80, "title");
      else if (item.abstract && allWordsIn(term, abstractNorm))
        consider(42, "abstract");
    } else {
      if (termOccurrences(term, item.title, titleNorm) > 0) {
        consider(abbrev ? 85 : 100, "title");
      } else if (!abbrev && allWordsIn(term, titleNorm)) {
        consider(80, "title");
      }
      if (item.abstract) {
        const hits = termOccurrences(term, item.abstract, abstractNorm);
        if (hits > 0) {
          if (abbrev) {
            consider(35 + Math.min(5, hits), "abstract");
          } else {
            const firstAt = abstractNorm.indexOf(` ${normText(term).trim()} `);
            consider(
              50 + Math.min(10, hits * 2) + (firstAt >= 0 && firstAt < 400 ? 5 : 0),
              "abstract",
            );
          }
        } else if (!abbrev && allWordsIn(term, abstractNorm)) {
          consider(42, "abstract");
        }
      }
    }
    const meshHit = (mesh: string[]) =>
      mesh.some((entry) => {
        const entryNorm = normText(entry);
        return (
          termOccurrences(term, entry, entryNorm) > 0 ||
          (!abbrev && allWordsIn(term, entryNorm))
        );
      });
    if (meshHit(item.meshMajor)) {
      meshMajorHit = true;
      consider(30, "mesh");
    } else if (meshHit(item.meshMinor)) {
      meshMinorHit = true;
      consider(18, "mesh");
    }
  }
  // A MeSH hit corroborates a title/abstract match; it never lifts an
  // abstract mention into the title band.
  if (best.match === "title" || best.match === "abstract") {
    if (meshMajorHit) best = { ...best, score: best.score + 8 };
    else if (meshMinorHit) best = { ...best, score: best.score + 3 };
  }
  if (best.match === "none" && !item.abstract) {
    if (terms.some((t) => t.field === "mesh")) {
      // The query could have matched on MeSH indexing alone, so an
      // abstract mention cannot be assumed. Widened steps efetch
      // abstracts to verify; what remains unverified sits in the
      // MeSH band, badged as such, below verified mentions.
      return { score: 28, match: "mesh" };
    }
    // Title/abstract-only query: a record whose abstract we were not
    // given (PubMed esummary has none) matched there by construction.
    // Score it as an abstract mention — below every verified title
    // match, above MeSH-only.
    return { score: 40, match: "abstract" };
  }
  return best;
}

/**
 * Concept centrality gate (v2): 5 MeSH-major cluster descriptor
 * + 4 cluster phrase/variant in title + 2 MeSH present (not major)
 * + 1 keyword + 0.5 abstract-only. >=4 on-topic, 2-3.5 related,
 * <2 tangential (hidden behind a toggle in the UI). A record with no
 * MeSH yet still passes on a title match, badged "Not yet indexed".
 */
export function centralityFor(
  item: EvidenceItem,
  groups: EvidenceGroups,
): { centrality: number; band: "on-topic" | "related" | "tangential"; why: string[]; match: EvidenceMatch } {
  const terms = groups[0] ?? [];
  const titleNorm = normText(item.title);
  const abstractNorm = normText(item.abstract);
  const meshMatches = (mesh: string[]) =>
    mesh.some((entry) => {
      const entryNorm = normText(entry);
      return terms.some(
        (t) =>
          termOccurrences(t.text, entry, entryNorm) > 0 ||
          (!isAbbreviation(t.text) && allWordsIn(t.text, entryNorm)),
      );
    });
  const phraseTitleHit = terms.some((t) =>
    t.field === "words"
      ? allWordsIn(t.text, titleNorm)
      : termOccurrences(t.text, item.title, titleNorm) > 0 ||
        (!isAbbreviation(t.text) && allWordsIn(t.text, titleNorm)),
  );
  // MAGICapp living guidelines are titled by topic head noun
  // ("Guidelines for Diabetes" for type 2 diabetes): that is a title
  // match for centrality, not a tangential mention.
  const magicHeadHit =
    !phraseTitleHit &&
    item.sources.includes("MAGICapp") &&
    terms.some((t) => {
      const head = significantWords(t.text).slice(-1)[0] ?? "";
      // Generic head nouns match everything ("…pulmonary disease"
      // vs a kidney-disease guideline): never a title match.
      const GENERIC_HEADS = new Set([
        "disease", "syndrome", "disorder", "failure", "infection",
        "condition", "dysfunction", "insufficiency",
      ]);
      return (
        head.length >= 5 &&
        !GENERIC_HEADS.has(head) &&
        titleNorm.includes(` ${head} `)
      );
    });
  // ADA Standards of Care sections are titled by section, not by
  // condition ("9. Pharmacologic Approaches…: Standards of Care in
  // Diabetes-2026"): for a diabetes query that is a comprehensive
  // guideline title match, not a tangential mention.
  const adaStandardsHit =
    /standards of (?:medical )?care in diabetes/i.test(item.title) &&
    terms.some((t) => /diabetes/i.test(t.text));
  const titleHit = phraseTitleHit || magicHeadHit || adaStandardsHit;
  const abstractHit = Boolean(item.abstract) && terms.some((t) =>
    termOccurrences(t.text, item.abstract, abstractNorm) > 0 ||
    (!isAbbreviation(t.text) && allWordsIn(t.text, abstractNorm)),
  );
  const keywordHit = (item.keywords ?? []).some((kw) => {
    const kwNorm = normText(kw);
    return terms.some(
      (t) => termOccurrences(t.text, kw, kwNorm) > 0 || allWordsIn(t.text, kwNorm),
    );
  });
  const majorHit = meshMatches(item.meshMajor);
  const minorHit = !majorHit && meshMatches(item.meshMinor);
  let centrality = 0;
  const why: string[] = [];
  if (majorHit) { centrality += 5; why.push("MeSH major"); }
  if (titleHit) {
    centrality += 4;
    why.push(adaStandardsHit && !phraseTitleHit ? "ADA Standards of Care" : "Title match");
  }
  if (minorHit) { centrality += 2; why.push("MeSH match"); }
  if (keywordHit) { centrality += 1; why.push("Keyword match"); }
  if (!titleHit && abstractHit) { centrality += 0.5; why.push("Abstract mention only"); }
  if (!item.abstract && !titleHit && !majorHit && !minorHit && item.sources.includes("PubMed")) {
    // No abstract given and no verified match: the field-tagged query
    // matched somewhere in title/abstract/MeSH by construction. Keep
    // it visible but low (related), never above verified title hits.
    centrality = Math.max(centrality, terms.some((t) => t.field === "mesh") ? 2 : 2.5);
    why.push("Match unverified");
  }
  const noMesh = item.meshMajor.length === 0 && item.meshMinor.length === 0;
  if (noMesh && titleHit) why.push("Not yet indexed");
  if (item.openAccess) why.push("Open access");
  if (item.retracted) why.push("Retracted");
  const band = centrality >= 4 ? "on-topic" : centrality >= 2 ? "related" : "tangential";
  const match: EvidenceMatch = titleHit ? "title" : abstractHit ? "abstract" : majorHit || minorHit ? "mesh" : "none";
  return { centrality, band, why, match };
}

/* ---------- comprehensiveness / aspect / language / presentation ---------- */

const NARROW_ASPECTS: [RegExp, string][] = [
  [/\brecurrent\b/i, "Recurrent/subgroup focus"],
  [/treatment[- ]resistant|refractory/i, "Treatment-resistant focus"],
  [/levothyroxine|methimazole|carbimazole|propylthiouracil|allopurinol|febuxostat|colchicine|bisphosphonate|denosumab|teriparatide|finasteride|dutasteride|tamsulosin|oxybutynin|mirabegron|varenicline|isotretinoin|methotrexate|ciclosporin|cyclosporine|acitretin|apremilast|dupilumab|omalizumab|mepolizumab/i, "Single-drug focus"],
  [/pharmacologic(al)? (management|treatment|therapy|interventions)/i, "Drug-treatment focus"],
  [/glucagon-like peptide/i, "Single-treatment focus"],
  [/subclinical/i, "Subclinical focus"],
  [/congenital/i, "Congenital focus"],
  [/allergic rhinitis/i, "Rhinitis focus"],
  [/pustular|erythrodermic/i, "Subtype focus"],
  [/vascular cognitive/i, "Subtype focus"],
  [/autosomal dominant|polycystic kidney/i, "Subtype focus"],
  [/glucocorticoid/i, "Drug-induced focus"],
  [/with cancer|survivors of cancer|cancer survivors/i, "Cancer population focus"],
  [/prevention and control of infection|infection (prevention|control)/i, "Infection-control focus"],
  [/infertile|infertility/i, "Fertility population focus"],
  [/atopic dermatitis|\beczema\b/i, "Eczema focus"],
  [/hearing and vision|sensory impairment/i, "Sensory focus"],
  [/withdrawal of/i, "Withdrawal focus"],
  [/in infants|in adult men/i, "Subgroup focus"],
  [/physical activity/i, "Physical activity focus"],
  [/\bexercise\b/i, "Exercise focus"],
  [/dietary|nutrition|\bdiet\b/i, "Diet focus"],
  [/breastfeeding|lactation/i, "Breastfeeding focus"],
  [/postpartum|postnatal/i, "Postpartum focus"],
  [/preconception/i, "Preconception focus"],
  [/screening|testing for/i, "Screening focus"],
  [/vaccin|immunis|immuniz/i, "Vaccination focus"],
  [/surgery|surgical|operative/i, "Surgical focus"],
  [/rehabilitation/i, "Rehabilitation focus"],
  [/in children|paediatric|pediatric|adolescent/i, "Children/adolescents focus"],
  [/older adults|elderly|geriatric/i, "Older adults focus"],
  [/in pregnancy|pregnant women|perinatal|perimenopausal/i, "Pregnancy/population focus"],
  [/metformin|insulin therapy|glp-1|sglt2|statin therapy|antibiotic|antidepressant|opioid/i, "Single-treatment focus"],
  [/chiropractic|spinal manipulative/i, "Chiropractic focus"],
  [/regenerative|interventional pain|injection therap|catheter ablation|ablation therap/i, "Interventional focus"],
  [/acupuncture/i, "Acupuncture focus"],
  [/occupational health|work participation/i, "Occupational focus"],
  [/appropriateness criteria|imaging in|diagnostic imaging/i, "Imaging focus"],
  [/physical therapy|physiotherapy/i, "Physiotherapy focus"],
  [/preexisting|pre-existing/i, "Pre-existing disease focus"],
  [/multifetal|twin pregnanc/i, "Multifetal focus"],
  [/what's changed|synopsis of|summary of the .* guideline/i, "Summary focus"],
  [/non-?low back|non-?musculoskeletal/i, "Not this presentation"],
  [/atrial fibrillation burden|disease burden/i, "Burden focus"],
  [/portopulmonary|pulmonary arterial hypertension|portal hypertension|intracranial hypertension|ocular hypertension/i, "Subtype focus"],
  [/diabetes distress/i, "Distress focus"],
  [/with chronic kidney disease|in chronic kidney disease|dialysis patients/i, "Kidney population focus"],
  [/severe asthma|severe disease/i, "Severe disease focus"],
  [/palliative care/i, "Palliative focus"],
  [/spirometry/i, "Spirometry focus"],
  [/noninvasive ventilation|mechanical ventilation/i, "Ventilation focus"],
  [/biologic/i, "Biologic focus"],
  [/companion animal|veterinary|canine|feline|icatcare|acvim/i, "Veterinary focus"],
  [/cardiac pacing|physiologic pacing|pacemaker|implantable cardioverter|cardiac resynchronization/i, "Device focus"],
  [/implementation of/i, "Implementation focus"],
  [/immunotherapy/i, "Immunotherapy focus"],
  [/remission in/i, "Remission focus"],
  [/management of anemia|management of anaemia/i, "Anaemia focus"],
  [/aortic stenosis|myocarditis/i, "Comorbidity focus"],
  [/cancer patients|in oncology/i, "Cancer population focus"],
  [/psoriatic arthritis/i, "Psoriatic arthritis focus"],
  [/latent tuberculosis/i, "TB testing focus"],
  [/systemic therap\w*|systemic treatments/i, "Systemic therapy focus"],
  [/diagnostic testing/i, "Diagnostic testing focus"],
  [/multiple sclerosis|stroke-associated/i, "Comorbidity focus"],
];

const LANGUAGE_NAMES: Record<string, string> = {
  eng: "English", en: "English", fre: "French", fra: "French", fr: "French",
  ger: "German", deu: "German", de: "German", spa: "Spanish", es: "Spanish",
  chi: "Chinese", zho: "Chinese", zh: "Chinese", jpn: "Japanese", ja: "Japanese",
  kor: "Korean", ko: "Korean", ita: "Italian", it: "Italian",
  por: "Portuguese", pt: "Portuguese", dut: "Dutch", nld: "Dutch", nl: "Dutch",
  rus: "Russian", ru: "Russian", pol: "Polish", pl: "Polish",
};
export function languageLabel(item: EvidenceItem): string | null {
  const raw = (item.language ?? "").trim().toLowerCase();
  if (!raw) return null;
  return LANGUAGE_NAMES[raw] ?? (raw.length > 3 ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw.toUpperCase());
}
function isEnglish(item: EvidenceItem): boolean | null {
  const raw = (item.language ?? "").trim().toLowerCase();
  if (!raw) return null;
  return raw === "eng" || raw.startsWith("en") || raw === "english";
}

const PRESENTATIONS = new Set([
  "chest pain", "abdominal pain", "back pain", "low back pain", "headache",
  "dizziness", "vertigo", "dyspnea", "dyspnoea", "shortness of breath",
  "fever", "cough", "fatigue", "syncope", "palpitations", "leg swelling",
  "joint pain", "sore throat", "vomiting", "diarrhea", "diarrhoea",
  "weight loss", "neck pain", "shoulder pain", "knee pain", "hip pain",
  "pelvic pain", "flank pain", "ear pain", "eye pain", "rash",
  "breast lump", "rectal bleeding", "vaginal bleeding", "haematuria",
  "hematuria", "dysuria", "constipation", "nausea", "tremor", "weakness",
  "numbness", "confusion", "insomnia", "hair loss", "swelling",
]);
function isPresentationQuery(groups: EvidenceGroups): boolean {
  return (groups[0] ?? []).some(
    (t) => t.field === "tiab" && PRESENTATIONS.has(canonicalKey(t.text)),
  );
}

/**
 * Score an item. Centrality gates the band (tangential never wins);
 * within the guideline tier comprehensiveness/aspect first, then the
 * region hierarchy HK > Global > UK/US > AUS > EU > Other, then
 * currency and citations. Region boosts deliberately exceed the
 * citation cap (12): citations must not bury a higher-tier region.
 * Aspect demotion (-55) outweighs any region gap, so a narrow HK
 * guideline never beats a comprehensive Global/UK/US one; a comprehensive
 * dated HK guideline keeps its place (rankEvidence hard rule).
 */
const REGION_BOOST: Record<EvidenceRegion, number> = {
  HK: 44, GLOBAL: 38, UK: 32, US: 32, AUS: 24, EU: 16, OTHER: 8,
};
export function scoreEvidenceItem(
  item: EvidenceItem,
  groups: EvidenceGroups,
): { relevance: number; match: EvidenceMatch; centrality: number; band: "on-topic" | "related" | "tangential"; why: string[]; aspect: string | null } {
  const [first, ...rest] = groups;
  if (!first?.length)
    return { relevance: 0, match: "none", centrality: 0, band: "tangential", why: [], aspect: null };
  const c = centralityFor(item, groups);
  if (c.centrality === 0)
    return { relevance: 0, match: "none", centrality: 0, band: "tangential", why: [], aspect: null };
  let relevance = c.centrality * 7;
  if (item.citationPercentile != null) relevance += Math.min(12, item.citationPercentile / 10);
  else if (item.fwci != null) relevance += Math.min(12, Math.log10(1 + item.fwci) * 8);
  else if (item.citedBy != null) relevance += Math.min(12, Math.log10(1 + item.citedBy) * 6);
  const issuerInfo = issuerFor(item);
  const issuer = item.issuer ?? issuerInfo?.label ?? null;
  const region = regionForItem(item);
  const why = [...c.why];
  let aspect: string | null = null;

  if (item.tier === 1) {
    // Old-guideline decay: a >5y guideline keeps its place among old
    // guidelines of its region but loses boost against current ones.
    const ageYears = item.year ? new Date().getFullYear() - Number(item.year) : 0;
    const oldGuideline = ageYears > 5;
    // Region tier boost; old-guideline decay shrinks it within the
    // tier so currency separates same-region guidelines, while the
    // HK hard rule in rankEvidence keeps a comprehensive dated HK
    // guideline first overall (badged dated).
    const boost = REGION_BOOST[region];
    if (issuer) relevance += oldGuideline ? Math.round(boost * 0.4) : boost;
    else if (region !== "OTHER")
      relevance += Math.round(boost * (oldGuideline ? 0.25 : 0.55));
    if (oldGuideline) relevance -= Math.min(18, (ageYears - 5) * 3);
    const queryText = (first ?? []).map((t) => t.text).join(" ");
    // ADA Standards sections are comprehensive even when the section
    // title names a sub-aspect (pharmacologic approaches, hospital…).
    const adaStandards = /standards of (?:medical )?care in diabetes/i.test(item.title);
    const narrow = adaStandards
      ? undefined
      : NARROW_ASPECTS.find(
          ([re]) => re.test(item.title) && !re.test(queryText),
        );
    const guidelineTitle =
      /\bguidelines?\b|consensus|standards of (?:medical )?care|recommendations|position statement|clinical practice|practice bulletin/i.test(item.title);
    if (narrow) {
      aspect = narrow[1];
      relevance -= 55;
      why.push(aspect);
    } else if ((guidelineTitle || adaStandards) && c.centrality >= 4) {
      relevance += 18;
      why.push("Comprehensive guideline");
    }
    if (/standards of (medical )?care/i.test(item.title) && issuer) relevance += 10;
    else if (/\bguidelines?\b|practice bulletin/i.test(item.title)) relevance += 6;
    else if (/consensus|statement|position paper/i.test(item.title)) relevance += 2;
    // Presentation: evaluation/diagnosis of the symptom is the point.
    if (isPresentationQuery(groups)) {
      if (/evaluation|diagnosis|assessment|approach|management of/i.test(item.title)) {
        relevance += 16;
        why.push("Evaluation/diagnosis guideline");
      }
      const qualifiers = (item.meshQualifiers ?? []).join(" ").toLowerCase();
      if (c.why.includes("MeSH major") && /diagnosis/.test(qualifiers)) {
        relevance += 10;
        why.push("MeSH major · diagnosis");
      }
    }
    const english = isEnglish(item);
    if (english === true) relevance += 4;
    else if (english === false) {
      // Strong: a non-English guideline must not top the list when an
      // English major-issuer guideline is on-topic (rankEvidence also
      // enforces this as a hard rule).
      relevance -= 60;
      const label = languageLabel(item);
      if (label) why.push(label);
    }
  } else {
    if (issuer) relevance += Math.round(REGION_BOOST[region] / 4);
    const english = isEnglish(item);
    if (english === false) {
      relevance -= 8;
      const label = languageLabel(item);
      if (label) why.push(label);
    }
  }
  if (item.openAccess) relevance += 1.5;
  // Venue quality (OpenAlex): core/DOAJ badge; unknown non-core venue
  // demoted with a Verify venue badge, never hidden.
  if (item.venueChecked) {
    if (item.venueCore) { relevance += 3; why.push("Core journal"); }
    else if (item.venueDoaj) { relevance += 2; why.push("DOAJ journal"); }
    else if (!item.publisher) { relevance -= 6; why.push("Verify venue"); }
  }
  if (item.retracted) relevance -= 40;
  for (const group of rest) {
    if (group.length) relevance += scoreGroup(item, group).score * 0.15;
  }
  if (issuer && item.tier === 1) why.push(issuer);
  if (item.citedBy != null && item.citedBy > 0)
    why.push(`Cited ${item.citedBy.toLocaleString()}×${item.citedBySource ? ` (${item.citedBySource})` : ""}`);
  return { relevance, match: c.match, centrality: c.centrality, band: c.band, why: [...new Set(why)], aspect };
}

/** Score every item, dropping those with no concept match anywhere.
 *  Tangential items are kept (band-labelled); the UI hides them
 *  behind a toggle with a count. */
export function rankEvidence(
  items: EvidenceItem[],
  groups: EvidenceGroups,
): { items: EvidenceItem[]; droppedCount: number } {
  // Operator-only search (author:/journal:/year: with no topic): the
  // source field clauses already constrained the set, so there is no
  // concept to gate on — keep everything, on-topic, tier/date order.
  if (!groups.some((g) => g.length)) {
    return {
      items: sortEvidence(
        items.map((item) => ({
          ...item,
          centrality: 4,
          centralityBand: "on-topic" as const,
          match: "title" as const,
          region: regionForItem(item),
          issuer: item.issuer ?? issuerFor(item)?.label ?? null,
        })),
      ),
      droppedCount: 0,
    };
  }
  const kept: EvidenceItem[] = [];
  let droppedCount = 0;
  for (const item of items) {
    const scored = scoreEvidenceItem(item, groups);
    if (scored.match === "none" && scored.centrality === 0) {
      droppedCount++;
      continue;
    }
    const issuerInfo = issuerFor(item);
    const region = regionForItem(item);
    kept.push({
      ...item,
      relevance: scored.relevance,
      match: scored.match,
      centrality: scored.centrality,
      centralityBand: scored.band,
      why: scored.why,
      aspect: scored.aspect,
      issuer: item.issuer ?? issuerInfo?.label ?? null,
      region,
      au: region === "AUS",
    });
  }
  // Hard rules for the top guideline slot (same centrality band only —
  // band ordering already handles the rest): a non-English or narrow-
  // aspect guideline never ranks #1 when a qualifying English
  // comprehensive major-issuer guideline is present, and a >5y-old
  // guideline loses #1 to a current one — except a comprehensive HK
  // guideline, which keeps the HK position however dated (badged
  // "HK · dated"); only an aspect/narrow HK entry can be displaced.
  const ageOf = (i: EvidenceItem) =>
    i.year ? new Date().getFullYear() - Number(i.year) : 0;
  const demoteTopBelow = (
    isWeakTop: (i: EvidenceItem) => boolean,
    isChallenger: (i: EvidenceItem) => boolean,
  ) => {
    for (let guard = 0; guard < 10; guard++) {
      const tier1 = sortEvidence(kept.filter((i) => i.tier === 1));
      const top = tier1[0];
      if (!top || !isWeakTop(top)) return;
      const challenger = tier1.find(
        (i) =>
          i !== top &&
          i.centralityBand === top.centralityBand &&
          isChallenger(i),
      );
      if (!challenger) return;
      top.relevance = challenger.relevance - 0.5;
    }
  };
  const englishMajorComprehensive = (i: EvidenceItem) =>
    Boolean(i.issuer) && isEnglish(i) !== false && !i.aspect;
  demoteTopBelow(
    (i) => isEnglish(i) === false,
    englishMajorComprehensive,
  );
  demoteTopBelow(
    (i) => Boolean(i.aspect),
    englishMajorComprehensive,
  );
  demoteTopBelow(
    (i) => ageOf(i) > 5 && !(regionForItem(i) === "HK" && !i.aspect),
    (i) => englishMajorComprehensive(i) && ageOf(i) <= 3,
  );
  // HK first: a comprehensive English HK guideline in the top band
  // outranks any non-HK top guideline, even a current Global/UK/US one
  // against a dated HK entry. Aspect HK entries do not get this.
  for (let guard = 0; guard < 10; guard++) {
    const tier1 = sortEvidence(kept.filter((i) => i.tier === 1));
    const top = tier1[0];
    if (!top || regionForItem(top) === "HK") break;
    const hk = tier1.find(
      (i) =>
        regionForItem(i) === "HK" &&
        !i.aspect &&
        isEnglish(i) !== false &&
        i.centralityBand === top.centralityBand,
    );
    if (!hk) break;
    hk.relevance = top.relevance + 0.5;
  }
  return { items: sortEvidence(kept), droppedCount };
}

/**
 * Group guideline editions: same issuer + highly overlapping titles
 * (ADA Standards 2024/2025/2026, ESC guideline + focused update) nest
 * under the newest, labelled as earlier versions. Distinct guidelines
 * from one issuer (low title overlap) stay separate.
 */
export function groupGuidelineVersions(
  items: EvidenceItem[],
  sort: EvidenceSort = "relevance",
): EvidenceItem[] {
  const GENERIC = new Set([
    "guideline", "guidelines", "clinical", "practice", "management",
    "consensus", "statement", "recommendations", "update", "updated",
    "executive", "summary", "report", "american", "european", "society",
    "college", "association", "international", "national",
  ]);
  const tokens = (title: string) =>
    new Set(normKey(title).split(" ").filter(
      (w) => w.length >= 3 && !/^\d{4}$/.test(w) && !GENERIC.has(w),
    ));
  const out: EvidenceItem[] = [];
  for (const item of items) {
    if (item.tier !== 1 || !item.issuer) { out.push(item); continue; }
    const mine = tokens(item.title);
    const primary = out.find((candidate) => {
      if (candidate.tier !== 1 || candidate.issuer !== item.issuer) return false;
      const theirs = tokens(candidate.title);
      const shared = [...mine].filter((w) => theirs.has(w)).length;
      const union = new Set([...mine, ...theirs]).size;
      const jaccard = union ? shared / union : 0;
      const updatey = /focused update|update of|updated/i.test(`${item.title} ${candidate.title}`);
      // Same aspect only: an anaemia guideline is not a version of a
      // CKD evaluation guideline from the same issuer.
      if ((item.aspect ?? null) !== (candidate.aspect ?? null)) return false;
      return jaccard >= 0.65 || (updatey && jaccard >= 0.5);
    });
    if (!primary) { out.push({ ...item, versions: item.versions ?? [] }); continue; }
    // Newest first: if this item is newer than the primary, swap roles.
    const itemDate = item.date || item.year;
    const primaryDate = primary.date || primary.year;
    if (itemDate > primaryDate) {
      const older = { ...primary, versions: [] as EvidenceItem[] };
      const idx = out.indexOf(primary);
      out[idx] = { ...item, versions: [older, ...(primary.versions ?? [])] };
    } else {
      primary.versions = [...(primary.versions ?? []), { ...item, versions: [] }]
        .sort((a, b) => (b.date || b.year).localeCompare(a.date || a.year));
    }
  }
  // A newer edition swapped into an older slot must not keep the
  // older item's rank position.
  return sortEvidence(out, sort);
}

export type EvidenceSort = "relevance" | "newest" | "cited";
export function sortEvidence(items: EvidenceItem[], sort: EvidenceSort = "relevance"): EvidenceItem[] {
  return items.slice().sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (sort === "newest") {
      const byDate = (b.date || b.year).localeCompare(a.date || a.year);
      if (byDate) return byDate;
      return b.relevance - a.relevance;
    }
    if (sort === "cited") {
      const byCited = (b.citedBy ?? -1) - (a.citedBy ?? -1);
      if (byCited) return byCited;
      return b.relevance - a.relevance;
    }
    const bandRank = (i: EvidenceItem) =>
      i.centralityBand === "on-topic" ? 0 : i.centralityBand === "related" ? 1 : 2;
    if (bandRank(a) !== bandRank(b)) return bandRank(a) - bandRank(b);
    // Guideline hierarchy gates, in order: comprehensiveness (a
    // narrow-aspect guideline never beats a comprehensive one,
    // whatever its region), language, then region tier
    // HK > Global > UK/US > AUS > EU > Other. Currency/citations
    // (inside relevance) separate guidelines only within a region —
    // so a current ESC guideline never ranks above the AUS
    // equivalent, and a dated comprehensive HK guideline stays first.
    if (a.tier === 1 && b.tier === 1) {
      const aspectRank = (i: EvidenceItem) => (i.aspect ? 1 : 0);
      if (aspectRank(a) !== aspectRank(b)) return aspectRank(a) - aspectRank(b);
      const langRank = (i: EvidenceItem) => (isEnglish(i) === false ? 1 : 0);
      if (langRank(a) !== langRank(b)) return langRank(a) - langRank(b);
      const byRegion = REGION_RANK[regionForItem(a)] - REGION_RANK[regionForItem(b)];
      if (byRegion) return byRegion;
    }
    if (a.relevance !== b.relevance) return b.relevance - a.relevance;
    const byDate = (b.date || b.year).localeCompare(a.date || a.year);
    if (byDate) return byDate;
    return (b.citedBy ?? 0) - (a.citedBy ?? 0);
  });
}

function itemKey(pmid: string | null, doi: string | null, title: string): string {
  if (doi) return `doi:${doi.toLowerCase()}`;
  if (pmid) return `pmid:${pmid}`;
  return `title:${normKey(title)}`;
}

/** Dedupe by DOI, then PMID, then normalised title; merge the richer fields. */
export function dedupeEvidence(items: EvidenceItem[]): EvidenceItem[] {
  const byKey = new Map<string, EvidenceItem>();
  const alias = new Map<string, string>(); // any identity -> canonical key
  for (const item of items) {
    const identities = [
      item.doi ? `doi:${item.doi.toLowerCase()}` : null,
      item.pmid ? `pmid:${item.pmid}` : null,
      `title:${normKey(item.title)}`,
    ].filter((x): x is string => Boolean(x));
    const existingKey = identities.map((id) => alias.get(id)).find(Boolean);
    if (!existingKey) {
      byKey.set(item.key, item);
      for (const id of identities) alias.set(id, item.key);
      continue;
    }
    const existing = byKey.get(existingKey);
    if (!existing) continue;
    const merged: EvidenceItem = {
      ...existing,
      pmid: existing.pmid ?? item.pmid,
      doi: existing.doi ?? item.doi,
      journal: existing.journal || item.journal,
      date: existing.date || item.date,
      year: existing.year || item.year,
      authors: existing.authors || item.authors,
      types: [...new Set([...existing.types, ...item.types])],
      abstract: existing.abstract.length >= item.abstract.length ? existing.abstract : item.abstract,
      sources: [...new Set([...existing.sources, ...item.sources])],
      citedBy: existing.citedBy ?? item.citedBy,
      openAccess: existing.openAccess || item.openAccess,
      au: existing.au || item.au,
      meshMajor: [...new Set([...existing.meshMajor, ...item.meshMajor])],
      meshMinor: [...new Set([...existing.meshMinor, ...item.meshMinor])],
      authorList: (existing.authorList?.length ?? 0) >= (item.authorList?.length ?? 0) ? existing.authorList : item.authorList,
      volume: existing.volume || item.volume,
      issue: existing.issue || item.issue,
      pages: existing.pages || item.pages,
      keywords: [...new Set([...(existing.keywords ?? []), ...(item.keywords ?? [])])],
      oaUrl: existing.oaUrl ?? item.oaUrl ?? null,
      oaVersion: existing.oaVersion ?? item.oaVersion ?? null,
      retracted: Boolean(existing.retracted || item.retracted),
      correctionFlag: existing.correctionFlag ?? item.correctionFlag ?? null,
      citedBySource: existing.citedBySource ?? item.citedBySource ?? null,
      language: existing.language ?? item.language ?? null,
      affiliation: [existing.affiliation, item.affiliation].filter(Boolean).join(" "),
      meshQualifiers: [...new Set([...(existing.meshQualifiers ?? []), ...(item.meshQualifiers ?? [])])],
      venueCore: existing.venueCore ?? item.venueCore ?? null,
      venueDoaj: existing.venueDoaj ?? item.venueDoaj ?? null,
      publisher: existing.publisher ?? item.publisher ?? null,
      venueChecked: Boolean(existing.venueChecked || item.venueChecked),
      fwci: existing.fwci ?? item.fwci ?? null,
      region: existing.region ?? item.region,
      citationPercentile: existing.citationPercentile ?? item.citationPercentile ?? null,
    };
    merged.tier = tierFor(merged.types, merged.journal);
    merged.key = itemKey(merged.pmid, merged.doi, merged.title);
    if (merged.key !== existingKey) {
      byKey.delete(existingKey);
      for (const [id, key] of alias) if (key === existingKey) alias.set(id, merged.key);
    }
    byKey.set(merged.key, merged);
    for (const id of identities) alias.set(id, merged.key);
  }
  return [...byKey.values()];
}

/* ---------- fetching (throttled, 429-aware) ---------- */

const TOOL = "clinical-notes-panel";
const queues = new Map<string, { chain: Promise<unknown>; lastAt: number }>();

function throttled<T>(host: string, spacingMs: number, run: () => Promise<T>): Promise<T> {
  const entry = queues.get(host) ?? { chain: Promise.resolve(), lastAt: 0 };
  queues.set(host, entry);
  const task = entry.chain.then(async () => {
    const wait = entry.lastAt + spacingMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    entry.lastAt = Date.now();
    return run();
  });
  entry.chain = task.catch(() => {});
  return task;
}

async function fetchJson(
  url: string,
  label: string,
  externalSignal?: AbortSignal,
  asText = false,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  let lastError: Error = new Error(`${label} request failed.`);
  // Two attempts at most: a slow source must not hang the whole search
  // behind retries (Europe PMC has taken >60s on some queries).
  for (let attempt = 0; attempt < 2; attempt++) {
    if (externalSignal?.aborted) throw new Error(`${label} timed out.`);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: asText ? "text/xml" : "application/json", ...(extraHeaders ?? {}) },
      }).finally(() => {
        clearTimeout(timer);
        externalSignal?.removeEventListener("abort", onExternalAbort);
      });
      if (response.status === 429 || response.status === 503) {
        const retryAfter = Number(response.headers.get("Retry-After") ?? "");
        const backoff = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 8000)
          : 1000 * 2 ** attempt;
        lastError = new Error(`${label} rate limit — wait a moment and retry.`);
        if (attempt < 1) {
          await new Promise((r) => setTimeout(r, backoff));
          continue;
        }
        throw lastError;
      }
      if (!response.ok) throw new Error(`${label} returned ${response.status}.`);
      return asText ? await response.text() : ((await response.json()) as unknown);
    } catch (e) {
      if (e instanceof Error && e.message.includes("rate limit")) throw e;
      if (externalSignal?.aborted) throw new Error(`${label} timed out.`);
      lastError =
        e instanceof Error && e.name === "AbortError"
          ? new Error(`${label} timed out.`)
          : new Error(`${label} unreachable — check connection.`);
      if (attempt < 1) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastError;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const MONTH_NUM: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

function eutilsIdParams(email: string): string {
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
async function fetchPubmed(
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

async function pubmedRecords(ids: string[], email: string): Promise<EvidenceItem[]> {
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
async function enrichPubmedDetails(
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

const MESH_CACHE_KEY = "clinical-notes.mesh-proposals.v1";
const MESH_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function loadMeshCache(term: string): EvidenceProposal[] | null {
  try {
    const raw = window.localStorage.getItem(MESH_CACHE_KEY);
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
    const raw = window.localStorage.getItem(MESH_CACHE_KEY);
    const parsed = raw
      ? (JSON.parse(raw) as Record<string, unknown>)
      : {};
    parsed[canonicalKey(term)] = { at: Date.now(), proposals };
    window.localStorage.setItem(MESH_CACHE_KEY, JSON.stringify(parsed));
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
async function fetchAtmProposals(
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

async function fetchEuropePmc(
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

/* ---------- OpenAlex enrichment ---------- */

export { OPENALEX_KEY_STORAGE } from "./storage";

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

/* ---------- MAGICapp public guidelines ---------- */

const MAGIC_CACHE_KEY = "clinical-notes.magic-guidelines.v2";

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
    const raw = window.localStorage.getItem(MAGIC_CACHE_KEY);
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
        window.localStorage.setItem(MAGIC_CACHE_KEY, JSON.stringify({ at: cachedAt, list }));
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

export { TAVILY_KEY_STORAGE } from "./storage";
const TAVILY_CACHE_KEY = "clinical-notes.guideline-sites.v1";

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
      const raw = window.localStorage.getItem(TAVILY_CACHE_KEY);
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
    const rawCache = window.localStorage.getItem(TAVILY_CACHE_KEY);
    const parsed = rawCache ? (JSON.parse(rawCache) as Record<string, unknown>) : {};
    parsed[cacheKey] = { at: Date.now(), items };
    window.localStorage.setItem(TAVILY_CACHE_KEY, JSON.stringify(parsed));
  } catch { /* cache best-effort */ }
  return { items, error: null, query, domains, fromCache: false };
}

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

/* ---------- IndexedDB: search cache (24h) + seen-set ---------- */

const DB_NAME = "clinical-notes-evidence";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface SeenRecord {
  notePath: string;
  ids: string[];
  lastCheckedAt: number;
}

interface CachedSearch {
  key: string;
  at: number;
  result: EvidenceSearchResult;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("searches"))
          db.createObjectStore("searches", { keyPath: "key" });
        if (!db.objectStoreNames.contains("seen"))
          db.createObjectStore("seen", { keyPath: "notePath" });
        if (!db.objectStoreNames.contains("enrichment"))
          db.createObjectStore("enrichment", { keyPath: "doi" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idb<T>(
  store: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const tx = db.transaction(store, mode);
          const request = run(tx.objectStore(store));
          tx.oncomplete = () => {
            db.close();
            resolve(request ? (request.result as T) : null);
          };
          tx.onerror = () => {
            db.close();
            resolve(null);
          };
          tx.onabort = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      }),
  );
}

export function searchCacheKey(
  groups: EvidenceGroups,
  types: EvidenceTypeFilter[],
  fromDate: string,
  opts?: { excludeTerms?: string[]; includeAbbreviations?: boolean; openAlexKey?: boolean; landmarkGuidelines?: boolean; scholarFilters?: ScholarFilter[] },
): string {
  // v8: Global standards moved above UK/US (HK > Global > UK/US >
  // AUS > EU) re-ranks guidelines; cached v7 rankings must not show.
  return `v8:${JSON.stringify({
    groups,
    types: [...types].sort(),
    fromDate,
    exclude: [...(opts?.excludeTerms ?? [])].sort(),
    abbrev: opts?.includeAbbreviations ?? false,
    oaKey: opts?.openAlexKey ?? false,
    landmark: opts?.landmarkGuidelines ?? true,
    scholar: (opts?.scholarFilters ?? []).map((f) => `${f.kind}:${f.value.toLowerCase()}`),
  })}`;
}

export async function loadCachedSearch(
  key: string,
): Promise<EvidenceSearchResult | null> {
  const cached = await idb<CachedSearch>("searches", "readonly", (s) =>
    s.get(key) as IDBRequest<CachedSearch>,
  );
  if (!cached || Date.now() - cached.at > CACHE_TTL_MS) return null;
  if (!cached.result || typeof cached.result.step !== "number") return null;
  return { ...cached.result, fromCache: true, fetchedAt: cached.at };
}

export async function loadSeen(notePath: string): Promise<SeenRecord | null> {
  return idb<SeenRecord>("seen", "readonly", (s) =>
    s.get(notePath) as IDBRequest<SeenRecord>,
  );
}

export async function markSeen(
  notePath: string,
  ids: string[],
): Promise<SeenRecord> {
  const existing = await loadSeen(notePath);
  const merged = [...new Set([...(existing?.ids ?? []), ...ids])].slice(-2000);
  const record: SeenRecord = {
    notePath,
    ids: merged,
    lastCheckedAt: Date.now(),
  };
  await idb("seen", "readwrite", (s) => {
    s.put(record);
  });
  return record;
}

/**
 * Europe PMC enriches (abstracts, MeSH, cited-by) but has taken >60s on
 * some queries; past the deadline the search returns PubMed-only rather
 * than hanging, and the fetch is aborted so it cannot block the next
 * search behind the per-host throttle queue.
 */
function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  const controller = new AbortController();
  return Promise.race([
    run(controller.signal),
    new Promise<T>((_, reject) =>
      setTimeout(() => {
        controller.abort();
        reject(new Error(message));
      }, ms),
    ),
  ]);
}

interface StepRun {
  items: EvidenceItem[];
  droppedCount: number;
  pubmedTypeCounts: (number | null)[];
  pubmedTranslations: (string | null)[];
  europePmcCount: number | null;
  errors: string[];
  pubmedQueries: string[];
  europePmcQuery: string;
  europePmcQueries: string[];
}

/**
 * One ladder step against both sources. PubMed is fetched per evidence
 * type; Europe PMC once, combined, under a deadline. One source
 * failing still returns the other's results, with the failure named.
 * Widened steps efetch PubMed abstracts/MeSH so MeSH-only matches are
 * verified before ranking.
 */
async function runStep(args: {
  groups: EvidenceGroups;
  types: EvidenceTypeFilter[];
  fromDate: string;
  guidelineFromDate?: string;
  email: string;
  enrich: boolean;
  europePmcDeadlineMs: number;
  scholarFilters?: ScholarFilter[];
  /** Called with ranked PubMed-only items as soon as PubMed lands,
   *  before Europe PMC finishes — the UI renders these first. */
  onPubmed?: (items: EvidenceItem[]) => void;
}): Promise<StepRun> {
  const dateFor = (type: EvidenceTypeFilter | null) =>
    type === "guideline" && args.guidelineFromDate
      ? args.guidelineFromDate
      : args.fromDate;
  const europePmcQueries = (args.types.length ? args.types : [null]).map((type) =>
    buildEuropePmcQuery(args.groups, type ? [type] : [], dateFor(type), args.scholarFilters ?? []),
  );
  const europePmcQuery = europePmcQueries.join("\n");
  const pubmedQueries = (args.types.length ? args.types : [null]).map((type) =>
    buildPubmedQuery(args.groups, type ? [type] : [], dateFor(type), args.scholarFilters ?? []),
  );
  const pubmedPromise = fetchPubmed(
    args.groups, args.types, args.fromDate, args.email, args.guidelineFromDate,
    args.scholarFilters ?? [],
  );
  const epmcPromise = withDeadline(
      async (signal) => {
        const lanes = await Promise.allSettled(
          europePmcQueries.map((q) => fetchEuropePmc(q, signal)),
        );
        const ok = lanes.filter(
          (l): l is PromiseFulfilledResult<{ items: EvidenceItem[]; count: number }> =>
            l.status === "fulfilled",
        );
        if (!ok.length) {
          const first = lanes[0];
          throw first && first.status === "rejected" && first.reason instanceof Error
            ? first.reason
            : new Error("Europe PMC failed.");
        }
        return {
          items: ok.flatMap((l) => l.value.items),
          count: ok.reduce((sum, l) => sum + l.value.count, 0),
          laneErrors: lanes
            .filter((l) => l.status === "rejected")
            .map((l) => (l as PromiseRejectedResult).reason instanceof Error
              ? ((l as PromiseRejectedResult).reason as Error).message
              : "Europe PMC lane failed."),
        };
      },
    args.europePmcDeadlineMs,
    "Europe PMC slow — showing PubMed only.",
  );
  // Progressive: PubMed renders first; Europe PMC merges in after.
  const [pubmed] = await Promise.allSettled([pubmedPromise]);
  if (pubmed.status === "fulfilled" && args.onPubmed) {
    try {
      args.onPubmed(rankEvidence(dedupeEvidence(pubmed.value.items), args.groups).items);
    } catch { /* partial render is best-effort */ }
  }
  const [epmc] = await Promise.allSettled([epmcPromise]);
  const errors: string[] = [];
  const items: EvidenceItem[] = [];
  let pubmedTypeCounts: (number | null)[] = (args.types.length ? args.types : [null]).map(
    () => null,
  );
  let pubmedTranslations: (string | null)[] = pubmedTypeCounts.map(() => null);
  let europePmcCount: number | null = null;
  if (pubmed.status === "fulfilled") {
    items.push(...pubmed.value.items);
    pubmedTypeCounts = pubmed.value.typeCounts;
    pubmedTranslations = pubmed.value.translations;
    errors.push(...pubmed.value.errors);
  } else {
    errors.push(
      pubmed.reason instanceof Error ? pubmed.reason.message : "PubMed failed.",
    );
  }
  if (epmc.status === "fulfilled") {
    items.push(...epmc.value.items);
    europePmcCount = epmc.value.count;
    errors.push(...epmc.value.laneErrors);
  } else {
    errors.push(
      epmc.reason instanceof Error ? epmc.reason.message : "Europe PMC failed.",
    );
  }
  if (pubmed.status === "rejected" && epmc.status === "rejected") {
    throw new Error(errors.join(" "));
  }
  let deduped = dedupeEvidence(items);
  if (args.enrich) deduped = await enrichPubmedDetails(deduped, args.email);
  const ranked = rankEvidence(deduped, args.groups);
  return {
    items: ranked.items,
    droppedCount: ranked.droppedCount,
    pubmedTypeCounts,
    pubmedTranslations,
    europePmcCount,
    errors,
    pubmedQueries,
    europePmcQuery,
    europePmcQueries,
  };
}

/** Merge proposal lists, first source wins per term. */
function mergeProposals(lists: EvidenceProposal[][]): EvidenceProposal[] {
  const seen = new Set<string>();
  const out: EvidenceProposal[] = [];
  for (const list of lists) {
    for (const proposal of list) {
      const key = termKey(proposal.label, proposal.field);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(proposal);
    }
  }
  return out;
}

/** The primary condition term proposals are derived from. */
function primaryTerm(groups: EvidenceGroups): string {
  const first = groups[0] ?? [];
  const phrase = first.find(
    (t) => t.field === "tiab" && !isAbbreviation(t.text),
  );
  return phrase?.text ?? first[0]?.text ?? "";
}

export const WIDEN_THRESHOLD = 5;

/**
 * Search with the auto-widen ladder (cache first unless forced).
 *
 * Step 1 is exactly the clinician's query. MeSH/entry proposals are
 * fetched in parallel (curated map + NLM lookup, ATM fallback) so
 * chips can be shown either way. Below WIDEN_THRESHOLD shown items,
 * steps 2–4 widen cumulatively — synonym phrases + specific MeSH,
 * then title words ANDed, then no type filter + 10-year window —
 * stopping as soon as enough shows. Every step run is recorded in
 * `attempts`; widening is never silent. Partial results (any source
 * error) are never cached.
 */
export async function searchEvidence(args: {
  groups: EvidenceGroups;
  types: EvidenceTypeFilter[];
  fromDate: string;
  email: string;
  force?: boolean;
  /** Proposal termKeys the clinician explicitly switched off. */
  excludeTerms?: string[];
  /** Manual widen: also auto-add abbreviation proposals. */
  includeAbbreviations?: boolean;
  /** Bring-your-own OpenAlex key (localStorage only, never embedded). */
  openAlexKey?: string;
  onProgress?: (label: string) => void;
  /** Landmark lane: guidelines searched over 10y regardless of the
   *  reviews/trials window (default on; off when she explicitly sets
   *  a date window). */
  landmarkGuidelines?: boolean;
  /** Progressive results: PubMed first, then merged/enriched final. */
  onPartial?: (result: EvidenceSearchResult) => void;
  /** Scholar operators from the free-text box (title:/author:/…). */
  scholarFilters?: ScholarFilter[];
  /** Parse warnings for unrecognised operators, named in Queries. */
  operatorWarnings?: string[];
}): Promise<EvidenceSearchResult> {
  const scholarFilters = args.scholarFilters ?? [];
  const operatorNotes = [
    ...(args.operatorWarnings ?? []),
    ...scholarClauses(scholarFilters).notes,
  ];
  const landmark = args.landmarkGuidelines ?? true;
  const guidelineFromDate = landmark
    ? [args.fromDate, windowFromDate(120)].sort()[0] ?? args.fromDate
    : args.fromDate;
  const key = searchCacheKey(args.groups, args.types, args.fromDate, {
    excludeTerms: args.excludeTerms,
    includeAbbreviations: args.includeAbbreviations,
    openAlexKey: Boolean(args.openAlexKey),
    landmarkGuidelines: landmark,
    scholarFilters,
  });
  if (!args.force) {
    const cached = await loadCachedSearch(key);
    if (cached) return cached;
  }
  const excluded = new Set(args.excludeTerms ?? []);
  const progress = args.onProgress ?? (() => {});
  const term = primaryTerm(args.groups);
  const emitPartial = (items: EvidenceItem[], label: string) => {
    if (!args.onPartial) return;
    progress(label);
    args.onPartial({
      items: items.map((i) => ({
        ...i,
        landmark: i.tier === 1 && Boolean(i.date || i.year) &&
          (i.date || `${i.year}-01-01`) < args.fromDate,
      })),
      pubmedTypeCounts: [],
      europePmcCount: null,
      pubmedTranslations: [],
      droppedCount: 0,
      errors: [],
      fetchedAt: Date.now(),
      fromCache: false,
      step: 1,
      attempts: [],
      proposals: [],
      expansionLabels: [],
      searchedGroups: args.groups,
      searchedTypes: args.types,
      searchedFromDate: args.fromDate,
      typesDropped: false,
      dateWidened: false,
      enrichmentErrors: [],
      openAlexQuery: null,
      magicCount: null,
      guidelineFromDate,
      scholarFilters,
      operatorNotes,
      updating: true,
    });
  };

  progress("Searching…");
  const proposalsPromise = (async (): Promise<{
    proposals: EvidenceProposal[];
    error: string | null;
  }> => {
    const curated = curatedProposalsForGroups(args.groups);
    let lookup: EvidenceProposal[] = [];
    let error: string | null = null;
    if (term) {
      try {
        lookup = await fetchMeshProposals(term);
      } catch {
        error = "MeSH lookup unreachable — curated synonyms only.";
      }
      const hasSpecific = [...curated, ...lookup].some((p) => p.autoWiden);
      if (!hasSpecific) {
        try {
          lookup = mergeProposals([lookup, await fetchAtmProposals(term, args.email)]);
        } catch {
          // ATM is a fallback; its failure adds nothing to report.
        }
      }
    }
    return { proposals: mergeProposals([curated, lookup]), error };
  })();

  const attempts: EvidenceAttempt[] = [];
  const runs: StepRun[] = [];
  const record = (
    step: 1 | 2 | 3 | 4,
    label: string,
    run: StepRun,
  ): StepRun => {
    attempts.push({
      step,
      label,
      shown: run.items.length,
      pubmedQueries: run.pubmedQueries,
      pubmedTranslations: run.pubmedTranslations,
      europePmcQuery: run.europePmcQuery,
      europePmcQueries: run.europePmcQueries,
    });
    runs.push(run);
    return run;
  };

  let groups = args.groups;
  let types = args.types;
  let fromDate = args.fromDate;
  let step: 1 | 2 | 3 | 4 = 1;
  let typesDropped = false;
  let dateWidened = false;
  const expansionLabels: string[] = [];

  const first = record(
    1,
    "Exact phrase",
    await runStep({
      groups, types, fromDate, guidelineFromDate, email: args.email,
      enrich: false, europePmcDeadlineMs: 14_000, scholarFilters,
      onPubmed: (items) =>
        emitPartial(items, "PubMed results — still checking Europe PMC…"),
    }),
  );
  const { proposals, error: proposalError } = await proposalsPromise;

  if (first.items.filter((i) => (i.centrality ?? 0) >= 4).length < WIDEN_THRESHOLD) {
    // Step 2: synonym phrases + specific MeSH (never abbreviations or
    // broad descriptors, unless the clinician asked for abbreviations).
    const baseKeys = new Set(
      (groups[0] ?? []).map((t) => termKey(t.text, t.field)),
    );
    const expansion = proposals.filter((p) => {
      const key2 = termKey(p.label, p.field);
      if (baseKeys.has(key2) || excluded.has(key2)) return false;
      return p.autoWiden || (args.includeAbbreviations && p.kind === "abbrev");
    });
    if (expansion.length) {
      progress("Few results — widening to synonyms & MeSH…");
      const [head, ...rest] = groups;
      groups = [
        [
          ...(head ?? []),
          ...expansion.map((p) => ({ text: p.label, field: p.field })),
        ],
        ...rest,
      ];
      expansionLabels.push(
        ...expansion.map((p) =>
          p.field === "mesh" ? `${p.label} [MeSH]` : p.label,
        ),
      );
      step = 2;
      record(
        2,
        "Synonyms & MeSH",
        await runStep({
          groups, types, fromDate, guidelineFromDate, email: args.email,
          enrich: true, europePmcDeadlineMs: 10_000, scholarFilters,
        }),
      );
    }

    const shownSoFar = () =>
      rankEvidence(dedupeEvidence(runs.flatMap((run) => run.items)), groups)
        .items.filter((i) => (i.centrality ?? 0) >= 4).length;

    // Step 3: title words ANDed in title/abstract.
    if (shownSoFar() < WIDEN_THRESHOLD) {
      const words = significantWords(term);
      const alreadyWords = (groups[0] ?? []).some(
        (t) => t.field === "words" && normKey(t.text) === normKey(term),
      );
      if (words.length > 1 && !alreadyWords && !excluded.has(termKey(term, "words"))) {
        progress("Still few — matching title words separately…");
        const [head, ...rest] = groups;
        groups = [[...(head ?? []), { text: term, field: "words" }], ...rest];
        step = 3;
        record(
          3,
          `Title words separately (${words.join(" + ")})`,
          await runStep({
            groups, types, fromDate, email: args.email,
            enrich: true, europePmcDeadlineMs: 10_000, scholarFilters,
          }),
        );
      }
    }

    // Step 4: drop the type filter, widen the window to 10 years.
    if (shownSoFar() < WIDEN_THRESHOLD) {
      const tenYearsAgo = windowFromDate(120);
      const widenedFrom = fromDate < tenYearsAgo ? fromDate : tenYearsAgo;
      if (types.length > 0 || widenedFrom !== fromDate) {
        progress("Still few — all types, last 10 years…");
        typesDropped = types.length > 0;
        dateWidened = widenedFrom !== fromDate;
        types = [];
        fromDate = widenedFrom;
        step = 4;
        record(
          4,
          "All types, 10-year window",
          await runStep({
            groups, types, fromDate, email: args.email,
            enrich: true, europePmcDeadlineMs: 10_000, scholarFilters,
          }),
        );
      }
    }
  }

  const finalRun = runs[runs.length - 1] ?? first;
  // Union across steps so an exact-phrase hit fetched at step 1 is
  // never crowded out of a later step's fetch slots; re-rank once
  // against the final (superset) query.
  let union = dedupeEvidence(runs.flatMap((run) => run.items));
  // MAGICapp public guidelines (guideline lane / all types) and
  // OpenAlex citation enrichment; both degrade with named messages.
  const enrichmentErrors: string[] = [];
  let magicCount: number | null = null;
  let magicCachedAt: number | null = null;
  // Render merged PubMed+Europe PMC now; MAGICapp/OpenAlex merge in
  // after and must never block or blank the results.
  emitPartial(
    rankEvidence(union, groups).items,
    "Still checking MAGICapp & citations…",
  );
  const [magic, enriched] = await Promise.all([
    types.length === 0 || types.includes("guideline")
      ? fetchMagicMatches(groups)
      : Promise.resolve({ items: [] as EvidenceItem[], error: null, count: null, cachedAt: null }),
    enrichOpenAlex(union, args.openAlexKey ?? ""),
  ]);
  magicCount = magic.count;
  magicCachedAt = magic.cachedAt;
  if (magic.error) enrichmentErrors.push(magic.error);
  union = enriched.items;
  const magicItems = magic.items.filter((i) =>
    itemMatchesScholarFilters(i, scholarFilters),
  );
  if (magicItems.length) union = dedupeEvidence([...union, ...magicItems]);
  if (enriched.error) enrichmentErrors.push(enriched.error);
  const rankedRaw = rankEvidence(union, groups);
  const ranked = {
    ...rankedRaw,
    items: rankedRaw.items.map((i) => ({
      ...i,
      landmark: i.tier === 1 && Boolean(i.date || i.year) &&
        (i.date || `${i.year}-01-01`) < args.fromDate,
    })),
  };
  const errors = [
    ...new Set([
      ...runs.flatMap((run) => run.errors),
      ...(proposalError && step > 1 ? [proposalError] : []),
    ]),
  ];
  const finalKeys = new Set(
    (groups[0] ?? []).map((t) => termKey(t.text, t.field)),
  );
  const result: EvidenceSearchResult = {
    items: ranked.items,
    pubmedTypeCounts: finalRun.pubmedTypeCounts,
    europePmcCount: finalRun.europePmcCount,
    pubmedTranslations: finalRun.pubmedTranslations,
    droppedCount: finalRun.droppedCount + ranked.droppedCount,
    errors,
    fetchedAt: Date.now(),
    fromCache: false,
    step,
    attempts,
    proposals: proposals.map((p) => ({
      ...p,
      included: finalKeys.has(termKey(p.label, p.field)),
    })),
    expansionLabels,
    searchedGroups: groups,
    searchedTypes: types,
    searchedFromDate: fromDate,
    typesDropped,
    dateWidened,
    enrichmentErrors,
    openAlexQuery: enriched.query,
    magicCount,
    guidelineFromDate,
    scholarFilters,
    operatorNotes,
    updating: false,
    magicCachedAt,
  };
  if (errors.length === 0) {
    await idb("searches", "readwrite", (s) => {
      const record2: CachedSearch = { key, at: result.fetchedAt, result };
      s.put(record2);
    });
  }
  return result;
}
