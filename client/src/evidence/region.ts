// Region/issuer detection: HK > Global > UK/US > AUS > EU (split from evidence.ts).

import { type EvidenceItem, type EvidenceRegion, type EvidenceTier, REGION_BADGE } from "./types";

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
