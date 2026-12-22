// Curated landmark-guideline registry.
//
// The guidelines actually cited in practice are often web-only
// (HK reference frameworks, NICE, RACGP, GINA, GOLD, Australian
// Asthma Handbook, Heart Foundation, ACSQHC standards) and never
// surface as PubMed practice guidelines. This registry maps topic
// clusters to those known landmarks, shown as a labelled group above
// search results, ordered by the region hierarchy HK > Global
// standard > UK/US > AUS > EU > Other (paid link-out last). It never
// suppresses search results and shows nothing when no cluster
// matches. HK has no comprehensive guideline library — most topics
// have no HK entry and fall through to Global/UK/US; no HK AF, heart
// failure, asthma, COPD, thyroid, PCOS, menopause or adult
// depression guideline exists, so none is faked here.
//
// Every URL/DOI below was verified live on 2026-12-16: fetched and
// confirmed to resolve to that guideline (publisher bot-walls that
// still redirect a DOI to the correct article were cross-checked
// against PubMed/Crossref titles). Dropped as unverifiable that day:
// Choosing Wisely Australia (redirects to an ACSQHC page), RANZCOG
// statements directory (401), RANZCP anxiety guideline (404), IDSA
// UTI page (redirects to a guideline index), NHMRC obesity guideline
// page (unreachable, 2013). RACGP has no low-back-pain guideline;
// ACSQHC + NICE cover that cluster. To maintain: edit this one list,
// re-verify the link, update verifiedOn.

import {
REGION_RANK,
type EvidenceGroups,
type EvidenceItem,
type EvidenceRegion,
} from "../../evidence";

export interface LandmarkEntry {
  title: string;
  issuer: string;
  /** Publication year, or "" for living/current-edition guidelines. */
  year: string;
  /** Version label when year alone is not the story (living, 10th ed…). */
  version?: string;
  url: string;
  doi?: string;
  au: boolean;
  region: EvidenceRegion;
  /** Within-region order: specific module/core document above index. */
  priority?: number;
  /** Topic phrases that must NOT surface this entry (e.g. an adult
   *  diabetes framework on a gestational-diabetes search). */
  notIf?: string[];
  /** Paid source, link-out only (Therapeutic Guidelines). */
  paid?: boolean;
  /** Canonical topic phrases that surface this entry. */
  match: string[];
  verifiedOn: string;
}

const V = "2026-12-16";

export const LANDMARKS: LandmarkEntry[] = [
  /* ----- diabetes ----- */
  {
    title: "Standards of Care in Diabetes",
    issuer: "American Diabetes Association",
    year: "2026",
    version: "current edition",
    url: "https://professional.diabetes.org/standards-of-care",
    au: false,
    region: "US",
    match: ["diabetes", "diabetic"],
    verifiedOn: V,
  },
  {
    title: "Management of type 2 diabetes: a handbook for general practice",
    issuer: "RACGP",
    year: "2024",
    url: "https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/management-of-type-2-diabetes",
    au: true,
    region: "AUS",
    match: ["type 2 diabetes", "t2dm", "diabetes mellitus type 2"],
    verifiedOn: V,
  },
  {
    title: "Australian Evidence-Based Clinical Guidelines for Diabetes (Living Evidence for Diabetes Consortium)",
    issuer: "Australian living guideline (MAGICapp)",
    year: "",
    version: "living guideline",
    url: "https://app.magicapp.org/#/guideline/E5AbPE",
    au: true,
    region: "AUS",
    match: ["type 2 diabetes", "t2dm", "type 1 diabetes", "t1dm"],
    verifiedOn: V,
  },
  {
    title: "ADIPS 2025 consensus recommendations for the screening, diagnosis and classification of gestational diabetes",
    issuer: "ADIPS",
    year: "2025",
    url: "https://www.mja.com.au/journal/2025/223/3/australasian-diabetes-pregnancy-society-adips-2025-consensus-recommendations",
    doi: "10.5694/mja2.52696",
    au: true,
    region: "AUS",
    match: ["gestational diabetes", "gdm", "diabetes in pregnancy"],
    verifiedOn: V,
  },
  /* ----- cardiovascular ----- */
  {
    title: "Australian clinical guidelines for the diagnosis and management of atrial fibrillation",
    issuer: "Heart Foundation / CSANZ",
    year: "2018",
    url: "https://www.heartfoundation.org.au/for-professionals/atrial-fibrillation-for-professionals",
    doi: "10.1016/j.hlc.2018.06.1043",
    au: true,
    region: "AUS",
    match: ["atrial fibrillation"],
    verifiedOn: V,
  },
  {
    title: "2024 ESC Guidelines for the management of atrial fibrillation",
    issuer: "ESC",
    year: "2024",
    url: "https://doi.org/10.1093/eurheartj/ehae176",
    doi: "10.1093/eurheartj/ehae176",
    au: false,
    region: "EU",
    match: ["atrial fibrillation"],
    verifiedOn: V,
  },
  {
    title: "2023 ACC/AHA/ACCP/HRS Guideline for the Diagnosis and Management of Atrial Fibrillation",
    issuer: "ACC/AHA",
    year: "2023",
    url: "https://doi.org/10.1161/CIR.0000000000001193",
    doi: "10.1161/CIR.0000000000001193",
    au: false,
    region: "US",
    match: ["atrial fibrillation"],
    verifiedOn: V,
  },
  {
    title: "Australian guideline for assessing and managing cardiovascular disease risk",
    issuer: "Heart Foundation",
    year: "2023",
    url: "https://www.cvdcheck.org.au/",
    au: true,
    region: "AUS",
    match: [
      "cardiovascular risk", "cvd risk", "cardiovascular disease risk",
      "hyperlipidemia", "dyslipidemia", "hypercholesterolemia", "statin",
    ],
    verifiedOn: V,
  },
  {
    title: "Comprehensive Australian clinical guideline for diagnosing and managing acute coronary syndromes",
    issuer: "Heart Foundation / CSANZ",
    year: "2025",
    url: "https://www.heartfoundation.org.au/for-professionals/acs-guideline",
    doi: "10.1016/j.hlc.2025.02.102",
    au: true,
    region: "AUS",
    match: ["acute coronary syndrome", "myocardial infarction", "heart attack", "chest pain"],
    verifiedOn: V,
  },
  {
    title: "Guidelines for the prevention, detection and management of heart failure in Australia",
    issuer: "Heart Foundation / CSANZ",
    year: "2018",
    url: "https://www.heartfoundation.org.au/for-professionals/heart-failure-clinical-guidelines",
    au: true,
    region: "AUS",
    match: ["heart failure", "hfref", "hfpef"],
    verifiedOn: V,
  },
  {
    title: "2024 ESC Guidelines for the management of elevated blood pressure and hypertension",
    issuer: "ESC",
    year: "2024",
    url: "https://doi.org/10.1093/eurheartj/ehae178",
    doi: "10.1093/eurheartj/ehae178",
    au: false,
    region: "EU",
    match: ["hypertension", "high blood pressure", "elevated blood pressure"],
    verifiedOn: V,
  },
  {
    title: "Hypertension Australia — guidelines and resources",
    issuer: "Hypertension Australia",
    year: "",
    version: "current",
    url: "https://hypertension.org.au/",
    au: true,
    region: "AUS",
    match: ["hypertension", "high blood pressure"],
    verifiedOn: V,
  },
  {
    title: "2025 Focused Update of the 2019 ESC/EAS Guidelines for the management of dyslipidaemias",
    issuer: "ESC/EAS",
    year: "2025",
    url: "https://doi.org/10.1093/eurheartj/ehaf190",
    doi: "10.1093/eurheartj/ehaf190",
    au: false,
    region: "EU",
    match: [
      "hyperlipidemia", "dyslipidemia", "hypercholesterolemia",
      "high cholesterol", "familial hyperlipidemia", "familial hypercholesterolemia",
    ],
    verifiedOn: V,
  },
  /* ----- respiratory ----- */
  {
    title: "Global Strategy for Asthma Management and Prevention (GINA report)",
    issuer: "GINA",
    year: "2026",
    version: "current report",
    url: "https://ginasthma.org/reports/",
    au: false,
    region: "GLOBAL",
    match: ["asthma"],
    verifiedOn: V,
  },
  {
    title: "Australian Asthma Handbook",
    issuer: "National Asthma Council Australia",
    year: "",
    version: "living handbook",
    url: "https://www.asthmahandbook.org.au/",
    au: true,
    region: "AUS",
    match: ["asthma"],
    verifiedOn: V,
  },
  {
    title: "Global Strategy for the Diagnosis, Management and Prevention of COPD (GOLD report)",
    issuer: "GOLD",
    year: "",
    version: "current report",
    url: "https://goldcopd.org/gold-reports/",
    au: false,
    region: "GLOBAL",
    match: ["copd", "chronic obstructive pulmonary disease"],
    verifiedOn: V,
  },
  {
    title: "COPD-X Plan: Australia's clinical guidelines for COPD management",
    issuer: "Lung Foundation Australia",
    year: "",
    version: "living guideline",
    url: "https://copdx.org.au/",
    au: true,
    region: "AUS",
    match: ["copd", "chronic obstructive pulmonary disease"],
    verifiedOn: V,
  },
  /* ----- MSK / pain ----- */
  {
    title: "Low back pain and sciatica in over 16s: assessment and management (NG59)",
    issuer: "NICE",
    year: "2016",
    version: "updated",
    url: "https://www.nice.org.uk/guidance/ng59",
    au: false,
    region: "UK",
    match: ["back pain", "low back pain", "sciatica"],
    verifiedOn: V,
  },
  {
    title: "Low Back Pain Clinical Care Standard",
    issuer: "ACSQHC",
    year: "2022",
    url: "https://www.safetyandquality.gov.au/standards/clinical-care-standards/low-back-pain-clinical-care-standard/information-clinicians",
    au: true,
    region: "AUS",
    match: ["back pain", "low back pain"],
    verifiedOn: V,
  },
  {
    title: "Guideline for the management of knee and hip osteoarthritis",
    issuer: "RACGP",
    year: "2018",
    version: "2nd edition",
    url: "https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/knee-and-hip-osteoarthritis",
    au: true,
    region: "AUS",
    match: ["osteoarthritis", "knee osteoarthritis", "hip osteoarthritis"],
    verifiedOn: V,
  },
  {
    title: "Osteoarthritis of the Knee Clinical Care Standard",
    issuer: "ACSQHC",
    year: "2024",
    url: "https://www.safetyandquality.gov.au/sites/default/files/2024-08/osteoarthritis-knee-clinical-care-standard-2024.pdf",
    au: true,
    region: "AUS",
    match: ["osteoarthritis", "knee osteoarthritis", "knee pain"],
    verifiedOn: V,
  },
  {
    title: "2019 American College of Rheumatology/Arthritis Foundation Guideline for the Management of Osteoarthritis",
    issuer: "ACR",
    year: "2019",
    url: "https://doi.org/10.1002/art.41142",
    doi: "10.1002/art.41142",
    au: false,
    region: "US",
    match: ["osteoarthritis"],
    verifiedOn: V,
  },
  /* ----- mental health ----- */
  {
    title: "Mood disorders clinical practice guideline",
    issuer: "RANZCP",
    year: "2020",
    url: "https://www.ranzcp.org/clinical-guidelines-publications/clinical-guidelines-publications-library/mood-disorders-cpg",
    au: true,
    region: "AUS",
    match: ["depression", "major depressive disorder", "mood disorder", "bipolar"],
    verifiedOn: V,
  },
  {
    title: "CANMAT 2023 Update on Clinical Guidelines for Management of Major Depressive Disorder in Adults",
    issuer: "CANMAT",
    year: "2023",
    url: "https://doi.org/10.1177/07067437241245384",
    doi: "10.1177/07067437241245384",
    au: false,
    region: "OTHER",
    match: ["depression", "major depressive disorder"],
    verifiedOn: V,
  },
  {
    title: "Australian Evidence-Based Clinical Practice Guideline for ADHD",
    issuer: "AADPA",
    year: "2022",
    url: "https://adhdguideline.aadpa.com.au/",
    au: true,
    region: "AUS",
    match: ["adhd", "attention deficit hyperactivity disorder"],
    verifiedOn: V,
  },
  /* ----- dermatology ----- */
  {
    title: "Atopic dermatitis clinical guideline",
    issuer: "American Academy of Dermatology",
    year: "",
    version: "current",
    url: "https://www.aad.org/member/clinical-quality/guidelines/atopic-dermatitis",
    au: false,
    region: "US",
    match: ["eczema", "atopic dermatitis"],
    verifiedOn: V,
  },
  {
    title: "Acne clinical guideline",
    issuer: "American Academy of Dermatology",
    year: "",
    version: "current",
    url: "https://www.aad.org/member/clinical-quality/guidelines/acne",
    au: false,
    region: "US",
    match: ["acne"],
    verifiedOn: V,
  },
  {
    title: "Psoriasis clinical guideline",
    issuer: "American Academy of Dermatology",
    year: "",
    version: "current",
    url: "https://www.aad.org/member/clinical-quality/guidelines/psoriasis",
    au: false,
    region: "US",
    match: ["psoriasis"],
    verifiedOn: V,
  },
  {
    title: "Cancer Council Australia clinical practice guidelines (including melanoma)",
    issuer: "Cancer Council Australia",
    year: "",
    version: "current",
    url: "https://www.cancer.org.au/health-professionals/clinical-practice-guidelines",
    au: true,
    region: "AUS",
    match: ["melanoma", "skin cancer"],
    verifiedOn: V,
  },
  /* ----- infectious ----- */
  {
    title: "Urinary tract infection (lower): antimicrobial prescribing (NG109)",
    issuer: "NICE",
    year: "2018",
    version: "updated",
    url: "https://www.nice.org.uk/guidance/ng109",
    au: false,
    region: "UK",
    match: ["urinary tract infection", "uti", "cystitis"],
    verifiedOn: V,
  },
  {
    title: "IDSA guidelines for the diagnosis and management of skin and soft tissue infections",
    issuer: "IDSA",
    year: "2014",
    url: "https://www.idsociety.org/practice-guideline/skin-and-soft-tissue-infections/",
    au: false,
    region: "US",
    match: ["cellulitis", "skin and soft tissue infection", "erysipelas"],
    verifiedOn: V,
  },
  {
    title: "Australian STI Management Guidelines",
    issuer: "ASHM",
    year: "",
    version: "living guideline",
    url: "https://sti.guidelines.org.au/",
    au: true,
    region: "AUS",
    match: [
      "sexually transmitted infection", "sexually transmitted", "chlamydia",
      "gonorrhoea", "gonorrhea", "syphilis",
    ],
    verifiedOn: V,
  },
  {
    title: "The Australian Immunisation Handbook",
    issuer: "ATAGI",
    year: "",
    version: "living handbook",
    url: "https://immunisationhandbook.health.gov.au/",
    au: true,
    region: "AUS",
    match: ["immunisation", "immunization", "vaccination", "vaccine"],
    verifiedOn: V,
  },
  {
    title: "Therapeutic Guidelines",
    issuer: "Therapeutic Guidelines Limited",
    year: "",
    version: "paid — link only",
    url: "https://www.tg.org.au/",
    au: true,
    region: "AUS",
    paid: true,
    match: [
      "urinary tract infection", "uti", "cellulitis", "hypothyroidism",
      "hyperthyroidism", "eczema", "psoriasis", "acne", "obesity",
      "pneumonia", "otitis media", "sinusitis", "tonsillitis",
      "atrial fibrillation", "heart failure", "hypertension",
    ],
    verifiedOn: V,
  },
  /* ----- endocrine ----- */
  {
    title: "Guidelines for the Treatment of Hypothyroidism (American Thyroid Association)",
    issuer: "American Thyroid Association",
    year: "2014",
    url: "https://doi.org/10.1089/thy.2014.0028",
    doi: "10.1089/thy.2014.0028",
    au: false,
    region: "US",
    match: ["hypothyroidism", "subclinical hypothyroidism"],
    verifiedOn: V,
  },
  {
    title: "Diagnosis and Treatment of Primary Adrenal Insufficiency: An Endocrine Society Clinical Practice Guideline",
    issuer: "Endocrine Society",
    year: "2016",
    url: "https://doi.org/10.1210/jc.2015-1710",
    doi: "10.1210/jc.2015-1710",
    au: false,
    region: "US",
    match: ["adrenal insufficiency", "addisons disease"],
    verifiedOn: V,
  },
  {
    title: "Osteoporosis prevention, diagnosis and management in postmenopausal women and men over 50",
    issuer: "RACGP / Healthy Bones Australia",
    year: "2024",
    url: "https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/osteoporosis",
    au: true,
    region: "AUS",
    match: ["osteoporosis", "osteopenia"],
    verifiedOn: V,
  },
  {
    title: "International evidence-based guideline for the assessment and management of polycystic ovary syndrome",
    issuer: "International PCOS guideline (Monash-led)",
    year: "2023",
    url: "https://www.monash.edu/medicine/mchri/pcos/guideline",
    doi: "10.1210/clinem/dgad463",
    au: true,
    region: "GLOBAL",
    match: ["polycystic ovary syndrome", "polycystic ovarian syndrome", "pcos"],
    verifiedOn: V,
  },
  {
    title: "Australasian Menopause Society — information and guidance for health professionals",
    issuer: "Australasian Menopause Society",
    year: "",
    version: "current",
    url: "https://www.menopause.org.au/",
    au: true,
    region: "AUS",
    match: ["menopause", "perimenopause"],
    verifiedOn: V,
  },
  {
    title: "Obesity and cardiovascular disease: a clinical consensus statement",
    issuer: "Heart Foundation",
    year: "",
    version: "consensus statement",
    url: "https://www.heartfoundation.org.au/for-professionals/obesity-cvd-consensus-statement",
    au: true,
    region: "AUS",
    match: ["obesity", "overweight"],
    verifiedOn: V,
  },
  /* ----- kidney ----- */
  {
    title: "KDIGO 2024 Clinical Practice Guideline for the Evaluation and Management of Chronic Kidney Disease",
    issuer: "KDIGO",
    year: "2024",
    url: "https://doi.org/10.1016/j.kint.2023.10.018",
    doi: "10.1016/j.kint.2023.10.018",
    au: false,
    region: "GLOBAL",
    match: ["chronic kidney disease", "ckd", "kidney failure"],
    verifiedOn: V,
  },
  {
    title: "CARI Guidelines (Caring for Australasians with Renal Impairment)",
    issuer: "Kidney Health Australia / CARI",
    year: "",
    version: "living guidelines",
    url: "https://www.cariguidelines.org/",
    au: true,
    region: "AUS",
    match: ["chronic kidney disease", "ckd", "kidney disease", "kidney failure"],
    verifiedOn: V,
  },
  /* ----- neuro / geriatrics ----- */
  {
    title: "Clinical Practice Guidelines and Principles of Care for People with Dementia",
    issuer: "NHMRC Cognitive Decline Partnership Centre",
    year: "2016",
    url: "https://cdpc.sydney.edu.au/wp-content/uploads/2019/06/CDPC-Dementia-Guidelines_WEB.pdf",
    au: true,
    region: "AUS",
    match: ["dementia", "alzheimers disease", "cognitive impairment"],
    verifiedOn: V,
  },
  {
    title: "Living Clinical Guidelines for Stroke Management",
    issuer: "Stroke Foundation",
    year: "",
    version: "living guideline",
    url: "https://informme.org.au/guidelines/living-clinical-guidelines-for-stroke-management",
    au: true,
    region: "AUS",
    match: ["stroke", "transient ischaemic attack", "transient ischemic attack"],
    verifiedOn: V,
  },
  /* ----- gyn / screening ----- */
  {
    title: "National Cervical Screening Program guidelines",
    issuer: "Cancer Council Australia",
    year: "2025",
    version: "MAGICapp",
    url: "https://www.cancer.org.au/health-professionals/clinical-practice-guidelines/cervical-cancer-screening",
    au: true,
    region: "AUS",
    match: ["cervical screening", "cervical cancer", "pap smear", "hpv screening"],
    verifiedOn: V,
  },
  /* ----- general GP ----- */
  {
    title: "Guidelines for preventive activities in general practice (Red Book)",
    issuer: "RACGP",
    year: "2024",
    version: "10th edition",
    url: "https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/preventive-activities-in-general-practice/about-the-red-book",
    au: true,
    region: "AUS",
    match: ["preventive", "prevention", "screening", "health assessment", "red book"],
    verifiedOn: V,
  },
  {
    title: "Clinical Care Standards",
    issuer: "ACSQHC",
    year: "",
    version: "index",
    url: "https://www.safetyandquality.gov.au/standards/clinical-care-standards",
    au: true,
    region: "AUS",
    match: ["clinical care standard", "choosing wisely"],
    verifiedOn: V,
  },
  /* ----- Hong Kong (verified live 2026-12-16; HKMJ/HKU hub are
     bot-walled to plain fetch and were confirmed via browser) ----- */
  {
    title: "Hong Kong Reference Framework for Diabetes Care for Adults in Primary Care Settings",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "2023",
    version: "Revised 2023",
    url: "https://www.healthbureau.gov.hk/pho/rfs/src/pdfviewer/web/pdf/diabetescare/en/coredocuments/15_en_diabetes_care.pdf",
    au: false, region: "HK", priority: 2,
    match: ["diabetes", "type 2 diabetes", "hyperglycaemia", "hyperglycemia"],
    notIf: ["gestational", "type 1 diabetes", "diabetic ketoacidosis"],
    verifiedOn: V,
  },
  {
    title: "Diabetes care reference framework — Module 9: lipid management in diabetes",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "",
    version: "Module 9",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/src/pdfviewer/web/pdf/diabetescare/en/10_en_professionals_DM_Module9.pdf",
    au: false, region: "HK", priority: 2,
    match: ["hyperlipidemia", "hyperlipidaemia", "dyslipidemia", "dyslipidaemia", "lipid management", "high cholesterol", "hypercholesterolemia"],
    verifiedOn: V,
  },
  {
    title: "Diabetes care reference framework — Module 11: diabetic eye disease",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "",
    version: "Module 11",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/src/pdfviewer/web/pdf/diabetescare/en/12_en_professionals_DM_Module11.pdf",
    au: false, region: "HK", priority: 2,
    match: ["diabetic retinopathy", "diabetic eye", "diabetic macular"],
    verifiedOn: V,
  },
  {
    title: "Hong Kong Reference Framework for Hypertension Care for Adults in Primary Care Settings",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "2021",
    version: "Revised 2021",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/src/pdfviewer/web/pdf/hypertensioncareforadults/en/coredocument/15_en_hypertension_care.pdf",
    au: false, region: "HK", priority: 2,
    match: ["hypertension", "high blood pressure", "elevated blood pressure"],
    notIf: ["pulmonary hypertension", "portal hypertension", "intracranial hypertension", "ocular hypertension", "gestational hypertension", "pregnancy"],
    verifiedOn: V,
  },
  {
    title: "Hypertension care reference framework — Module 9: lipid management in hypertension",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "",
    version: "Module 9",
    url: "https://www.healthbureau.gov.hk/pho/rfs/src/pdfviewer/web/pdf/hypertensioncareforadults/en/10_en_professionals_HT_Module9.pdf",
    au: false, region: "HK", priority: 1,
    match: ["hyperlipidemia", "hyperlipidaemia", "dyslipidemia", "dyslipidaemia", "lipid management"],
    verifiedOn: V,
  },
  {
    title: "Hong Kong Reference Framework for Common Musculoskeletal Problems in Primary Care",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "2022",
    version: "index",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/english/reference_framework/common_musc_problems.html",
    au: false, region: "HK", priority: 0,
    match: ["back pain", "low back pain", "knee osteoarthritis", "osteoarthritis", "osteoporosis", "musculoskeletal"],
    verifiedOn: V,
  },
  {
    title: "Musculoskeletal reference framework — module on osteoporosis",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "",
    version: "osteoporosis module",
    url: "https://www.healthbureau.gov.hk/pho/rfs/src/pdfviewer/web/pdf/musculoskeletal/en/05_Moduleonosteoporosis/11_Module_on_Osteo.pdf",
    au: false, region: "HK", priority: 1,
    match: ["osteoporosis", "osteopenia"],
    verifiedOn: V,
  },
  {
    title: "Musculoskeletal reference framework — low back pain two-page summary",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "",
    version: "two-page summary",
    url: "https://www.healthbureau.gov.hk/pho/rfs/src/pdfviewer/web/pdf/musculoskeletal/en/10_en_Twopagesummary-LBP.pdf",
    au: false, region: "HK", priority: 2,
    match: ["back pain", "low back pain", "sciatica"],
    verifiedOn: V,
  },
  {
    title: "Antibiotic Guidance Notes in Community Setting",
    issuer: "Centre for Health Protection (HK)",
    year: "2026",
    version: "updated Jan 2026",
    url: "https://www.chp.gov.hk/en/features/49811.html",
    au: false, region: "HK", priority: 2,
    match: [
      "urinary tract infection", "uti", "cystitis", "cellulitis",
      "skin and soft tissue infection", "sinusitis", "pharyngitis",
      "tonsillitis", "otitis media", "community acquired pneumonia",
      "copd exacerbation", "antibiotic guidance",
    ],
    verifiedOn: V,
  },
  {
    title: "IMPACT — Interhospital Multi-disciplinary Programme on Antimicrobial ChemoTherapy (community chapters)",
    issuer: "Centre for Health Protection (HK)",
    year: "",
    version: "current",
    url: "https://impact.chp.gov.hk/chapters_4_1.php",
    au: false, region: "HK", priority: 0,
    match: ["antibiotic guidance", "antimicrobial stewardship", "antibiotic prescribing", "urinary tract infection", "cellulitis"],
    verifiedOn: V,
  },
  {
    title: "Management of chronic kidney disease: a Hong Kong consensus recommendation",
    issuer: "Hong Kong CKD consensus (HKMJ)",
    year: "2024",
    url: "https://www.hkmj.org/abstracts/v30n6/478.htm",
    au: false, region: "HK", priority: 2,
    match: ["chronic kidney disease", "ckd", "kidney failure"],
    verifiedOn: V,
  },
  {
    title: "Hong Kong Society of Rheumatology consensus recommendations for the management of gout",
    issuer: "Hong Kong Society of Rheumatology",
    year: "2023",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10345000/",
    doi: "10.1007/s10067-023-06578-9",
    au: false, region: "HK", priority: 2,
    match: ["gout", "hyperuricaemia", "hyperuricemia"],
    verifiedOn: V,
  },
  {
    title: "Consensus recommendations for the screening, diagnosis, and management of Helicobacter pylori infection in Hong Kong",
    issuer: "Hong Kong H. pylori consensus (HKMJ)",
    year: "2023",
    url: "https://www.hkmj.org/abstracts/v29n6/532.htm",
    au: false, region: "HK", priority: 2,
    match: ["helicobacter pylori", "h pylori"],
    verifiedOn: V,
  },
  {
    title: "2024 OSHK Guideline for Clinical Management of Postmenopausal Osteoporosis in Hong Kong",
    issuer: "Osteoporosis Society of Hong Kong",
    year: "2024",
    version: "PMID 39113555",
    url: "https://pubmed.ncbi.nlm.nih.gov/39113555/",
    au: false, region: "HK", priority: 2,
    match: ["osteoporosis", "postmenopausal osteoporosis"],
    verifiedOn: V,
  },
  {
    title: "Module on Common Mental Health Problems in Older Adults",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "2019",
    version: "older adults",
    url: "https://www.healthbureau.gov.hk/phcc/files/Module_on_Common_Mental_Health_Problems.pdf",
    au: false, region: "HK", priority: 1,
    match: ["mental health in older adults", "older adult mental health", "depression in older adults", "geriatric depression"],
    verifiedOn: V,
  },
  {
    title: "Module on Cognitive Impairment (preventive care for older adults)",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "",
    version: "older adults module",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/src/pdfviewer/web/pdf/preventivecareforolderadults/en/11_Module_on_Cognitive_Impairment/07_Module_on_Cognitive_Impairment.pdf",
    au: false, region: "HK", priority: 2,
    match: ["dementia", "cognitive impairment", "alzheimers disease"],
    verifiedOn: V,
  },
  {
    title: "Hong Kong Reference Framework for Life Course Preventive Care in Primary Care Settings",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "2023",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/src/pdfviewer/web/pdf/lcpc/en/14_en_LCPC.pdf",
    au: false, region: "HK", priority: 1,
    match: ["preventive", "prevention", "health assessment", "life course preventive"],
    verifiedOn: V,
  },
  {
    title: "Women's preventive care reference framework — cervical cancer screening",
    issuer: "Health Bureau / Primary Healthcare Commission (HK)",
    year: "2025",
    url: "https://www.healthbureau.gov.hk/phcc/rfs/assets/pdf/women/cancer/printing_cervical_cancer_screening.pdf",
    au: false, region: "HK", priority: 2,
    match: ["cervical screening", "cervical cancer screening", "pap smear", "hpv screening"],
    verifiedOn: V,
  },
  {
    title: "Cancer Expert Working Group summary tables on cancer screening recommendations (11 cancer sites)",
    issuer: "Centre for Health Protection (HK)",
    year: "",
    version: "summary tables",
    url: "https://www.chp.gov.hk/files/pdf/12_summary_tables_on_extracted_cewg_recommendations_all_11_cancer_sites_eng.pdf",
    au: false, region: "HK", priority: 1,
    match: ["cancer screening", "colorectal cancer screening", "breast cancer screening", "lung cancer screening", "prostate cancer screening", "cervical screening"],
    verifiedOn: V,
  },
  {
    title: "Vaccination Schemes",
    issuer: "Centre for Health Protection (HK)",
    year: "",
    version: "current schemes",
    url: "https://www.chp.gov.hk/en/r/1065.html",
    au: false, region: "HK", priority: 2,
    match: ["vaccination", "immunisation", "immunization", "vaccine"],
    verifiedOn: V,
  },
  {
    title: "Clinical Guidelines and Updates (paediatric)",
    issuer: "HK College of Paediatricians",
    year: "",
    version: "paediatric index",
    url: "https://www.paediatrician.org.hk/index.php?option=com_content&view=article&id=365&Itemid=28",
    au: false, region: "HK", priority: 1,
    match: ["paediatric eczema", "pediatric eczema", "bronchiolitis", "paediatric pneumonia", "pediatric pneumonia", "paediatric community acquired pneumonia"],
    verifiedOn: V,
  },
  {
    title: "2016 Consensus statement on prevention of atherosclerotic cardiovascular disease in the Hong Kong population",
    issuer: "Hong Kong Cardiovascular Task Force",
    year: "2017",
    version: "2016 consensus",
    url: "https://hub.hku.hk/bitstream/10722/248429/1/content.pdf?accept=1",
    doi: "10.12809/hkmj165045",
    au: false, region: "HK", priority: 0,
    match: ["cardiovascular risk", "cvd risk", "cardiovascular disease risk", "atherosclerotic cardiovascular", "hyperlipidemia", "dyslipidemia"],
    verifiedOn: V,
  },
  /* ----- UK/US additions so depression/menopause/HF lead with
     UK/US above AUS/EU (verified live 2026-12-16) ----- */
  {
    title: "Depression in adults: treatment and management (NG222)",
    issuer: "NICE",
    year: "2022",
    version: "updated",
    url: "https://www.nice.org.uk/guidance/ng222",
    au: false, region: "UK", priority: 2,
    match: ["depression", "major depressive disorder"],
    verifiedOn: V,
  },
  {
    title: "Menopause: identification and management (NG23)",
    issuer: "NICE",
    year: "2015",
    version: "updated",
    url: "https://www.nice.org.uk/guidance/ng23",
    au: false, region: "UK", priority: 2,
    match: ["menopause", "perimenopause"],
    verifiedOn: V,
  },
  {
    title: "2022 AHA/ACC/HFSA Guideline for the Management of Heart Failure",
    issuer: "ACC/AHA/HFSA",
    year: "2022",
    url: "https://doi.org/10.1161/CIR.0000000000001063",
    doi: "10.1161/CIR.0000000000001063",
    au: false, region: "US", priority: 2,
    match: ["heart failure", "hfref", "hfpef"],
    verifiedOn: V,
  },

];

function canonical(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/**
 * Registry entries for a search: matched on the note/topic title plus
 * the first concept group's terms (synonyms included, so a widened
 * query still finds its landmarks). Ordered by the region hierarchy
 * HK > Global > UK/US > AUS > EU > Other, specific documents before
 * indexes within a region, then newest; paid link-out always last.
 * A dated HK entry keeps the HK position (badged dated in the UI).
 */
export function landmarksFor(
  groups: EvidenceGroups,
  titleText: string,
): EvidenceItem[] {
  const haystack = canonical(
    [titleText, ...(groups[0] ?? []).map((t) => t.text)].join(" "),
  );
  if (!haystack.trim()) return [];
  const matched = LANDMARKS.filter(
    (entry) =>
      entry.match.some((phrase) => haystack.includes(canonical(phrase))) &&
      !(entry.notIf ?? []).some((phrase) => haystack.includes(canonical(phrase))),
  );
  matched.sort((a, b) => {
    // Paid link-out (Therapeutic Guidelines) always last.
    if (Boolean(a.paid) !== Boolean(b.paid)) return a.paid ? 1 : -1;
    const byRegion = REGION_RANK[a.region] - REGION_RANK[b.region];
    if (byRegion) return byRegion;
    const byPriority = (b.priority ?? 0) - (a.priority ?? 0);
    if (byPriority) return byPriority;
    return (b.year || "9999").localeCompare(a.year || "9999");
  });
  return matched.map((entry) => {
    const why = ["Curated landmark"];
    if (entry.paid) why.push("Paid — link only");
    if (entry.version) why.push(entry.version);
    return {
      key: `registry:${entry.url}`,
      pmid: null,
      doi: entry.doi ?? null,
      title: entry.title,
      journal: entry.issuer,
      date: "",
      year: entry.year,
      authors: "",
      authorList: [entry.issuer],
      types: ["Practice Guideline"],
      tier: 1 as const,
      abstract: "",
      url: entry.url,
      sources: ["Curated registry"],
      citedBy: null,
      openAccess: !entry.paid,
      au: entry.region === "AUS",
      region: entry.region,
      meshMajor: [],
      meshMinor: [],
      relevance: 0,
      match: "title" as const,
      centralityBand: "on-topic" as const,
      why,
      issuer: entry.issuer,
      language: "eng",
      registry: true,
      paid: entry.paid ?? false,
      verifiedOn: entry.verifiedOn,
    };
  });
}

/** Registry topic phrases for Evidence autocomplete (on-device only).
 * The registry is static, so the derived list is computed once. */
let landmarkTopicsCache: string[] | null = null;
export function landmarkTopics(): string[] {
  if (landmarkTopicsCache) return landmarkTopicsCache;
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const entry of LANDMARKS) {
    for (const phrase of entry.match) {
      const key = phrase.toLowerCase();
      if (seen.has(key) || phrase.length < 4) continue;
      seen.add(key);
      topics.push(phrase.charAt(0).toUpperCase() + phrase.slice(1));
    }
  }
  landmarkTopicsCache = topics.sort((a, b) => a.localeCompare(b));
  return landmarkTopicsCache;
}
