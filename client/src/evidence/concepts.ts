// Concepts from the note: spelling variants, curated synonym map, deriveConcepts (split from evidence.ts).

import { type EvidenceConcept, type EvidenceGroups, type EvidenceProposal, type EvidenceTermField } from "./types";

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

export function normKey(s: string): string {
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
export function canonicalKey(term: string): string {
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
