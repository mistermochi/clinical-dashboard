// Ranking: centrality, scoring, rank/sort/dedupe (split from evidence.ts).

import { canonicalKey, normKey, significantWords } from "./concepts";
import { issuerFor, regionForItem, tierFor } from "./region";
import { allWordsIn, isAbbreviation, normText, termOccurrences } from "./text";
import { type EvidenceGroups, type EvidenceItem, type EvidenceMatch, type EvidenceRegion, type EvidenceTerm, REGION_RANK } from "./types";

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

export function itemKey(pmid: string | null, doi: string | null, title: string): string {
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
