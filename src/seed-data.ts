// The 12 real endo pilot notes, carried over verbatim from the approved
// prototype (clinical-notes-control-panel). Flags are pending verification.
export const SEED_NOTES = [
 {
  "slug": "t1dm",
  "title": "T1DM",
  "specialty": "endo",
  "volatility": "high",
  "depth": "stub",
  "status": "to-review",
  "reviewDue": "2027-01-04",
  "keywords": "type 1 diabetes sick day kit bg glucose insulin dka ketones",
  "aliases": ["T1D", "type 1 diabetes", "type 1 diabetes mellitus"],
  "excerpt": [
   "Sick day kit kept ready, usable the moment illness starts.",
   "Check blood glucose every 2 hours while unwell.",
   "If BG > 15 mmol/L: sugar-free fluids."
  ],
  "summary": [
   [
    "Definition",
    [
     "Type 1 diabetes mellitus is autoimmune destruction of pancreatic beta cells causing absolute insulin deficiency. It most often presents in childhood or young adulthood, but adult onset is common enough that age alone should never rule it out. Without insulin, patients develop hyperglycaemia, ketogenesis and eventually diabetic ketoacidosis (DKA), so insulin is life-sustaining treatment rather than an optional adjunct."
    ]
   ],
   [
    "Key features",
    [
     "- Classic presentation: polyuria, polydipsia, weight loss and fatigue over days to weeks.",
     "- DKA presentation: nausea, vomiting, abdominal pain, deep rapid breathing, dehydration and reduced consciousness.",
     "- Intercurrent illness is the highest-risk period: infection raises counter-regulatory hormones, insulin needs climb, and vomiting or poor intake makes dosing and hydration harder at exactly the wrong moment.",
     "- Hypoglycaemia remains the everyday risk of insulin therapy, especially with missed meals, exercise or alcohol."
    ]
   ],
   [
    "Investigations",
    [
     "- Capillary glucose and ketones during illness; blood ketones are preferred over urine where available.",
     "- HbA1c for longer-term control, recognising it does not capture hypoglycaemia or glycaemic variability.",
     "- Annual cycle of care: eyes, feet, kidneys (eGFR and urine ACR), lipids, blood pressure and mood.",
     "- Check the sick day kit is actually in date: ketone strips, glucose strips, fast-acting carbohydrate and glucagon where prescribed."
    ]
   ],
   [
    "Management",
    [
     "- Basal-bolus insulin or pump therapy, increasingly with continuous glucose monitoring; the GP role is coordination, repeat prescribing without gaps, and early escalation.",
     "- Sick day rules are the core safety net: never stop basal insulin, check glucose every two hours while unwell, check ketones when glucose is high or the patient feels unwell, and maintain fluids — sugar-free fluids when BG is above 15 mmol/L, carbohydrate-containing fluids if glucose is falling and food is not tolerated.",
     "- Give clear thresholds for seeking help: persistent vomiting, rising ketones, drowsiness, rapid breathing or inability to keep fluids down.",
     "- Vaccination, driving advice, travel planning and psychological support all belong in routine review."
    ]
   ],
   [
    "Pitfalls",
    [
     "The dangerous error is omitting insulin because the patient is not eating — basal insulin continues regardless. A second trap is reassurance from a single acceptable glucose reading while ketones are rising. Finally, new polyuria and weight loss in an adult is too easily labelled type 2 diabetes; ketosis, rapid onset or low BMI should prompt reconsideration and specialist input."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "gestational-diabetes",
  "title": "Gestational diabetes",
  "specialty": "endo",
  "volatility": "high",
  "depth": "stub",
  "status": "to-review",
  "reviewDue": "2027-01-04",
  "keywords": "gdm pregnancy screening ogtt bmi macrosomia glucose",
  "aliases": ["GDM", "gestational diabetes mellitus"],
  "excerpt": [
   "Risk factor: BMI > 30.",
   "Risk factor: previous macrosomia ≥ 4.5 kg.",
   "Risk factor: previous gestational diabetes."
  ],
  "summary": [
   [
    "Definition",
    [
     "Gestational diabetes mellitus (GDM) is glucose intolerance first recognised in pregnancy, usually screened for in the late second trimester. Placental hormones increase insulin resistance, and women whose beta cells cannot compensate develop hyperglycaemia that typically resolves after delivery — but leaves a substantially higher lifetime risk of type 2 diabetes."
    ]
   ],
   [
    "Key features",
    [
     "- Usually asymptomatic; detection depends on screening rather than symptoms.",
     "- Risk factors include BMI above 30, previous GDM, a previous baby weighing 4.5 kg or more, family history of diabetes, older maternal age and high-risk ethnicity.",
     "- Untreated hyperglycaemia is associated with macrosomia, shoulder dystocia, caesarean delivery, pre-eclampsia and neonatal hypoglycaemia.",
     "- Most cases are diet-responsive at first, but a significant minority need metformin or insulin as pregnancy progresses."
    ]
   ],
   [
    "Investigations",
    [
     "- Oral glucose tolerance test at the locally recommended gestation, earlier for women with previous GDM.",
     "- Thresholds for diagnosis differ between guideline bodies, so the numbers applied must be the ones used by the local maternity service — this is the single most important detail to verify in this note.",
     "- Self-monitoring of fasting and postprandial glucose once diagnosed, against pregnancy-specific targets that are tighter than non-pregnant targets.",
     "- Postpartum OGTT or HbA1c to confirm resolution, then periodic diabetes screening thereafter."
    ]
   ],
   [
    "Management",
    [
     "- Dietary advice with dietitian input, regular moderate exercise as tolerated, and structured glucose monitoring.",
     "- Metformin is commonly used when targets are not met on lifestyle measures; insulin is added when control remains inadequate or fasting glucose is markedly elevated.",
     "- Coordinate with obstetric care for growth scans and delivery planning; GDM alone is not an automatic indication for early induction, but poor control changes the calculus.",
     "- After delivery, glucose-lowering therapy usually stops, breastfeeding is encouraged, and long-term diabetes prevention becomes the focus: weight management, activity and regular HbA1c."
    ]
   ],
   [
    "Pitfalls",
    [
     "Applying non-pregnant glucose targets in pregnancy undertreats; applying another guideline's diagnostic thresholds misclassifies. The other common failure is losing the woman after delivery — the postpartum test and ongoing screening are where long-term benefit is won or lost, and they need an explicit recall, not good intentions."
    ]
   ]
  ],
  "flag": {
   "reason": "Screening thresholds and who gets tested vary between guidelines — verify the criteria used locally before relying on this note.",
   "source": "Guideline comparison",
   "flaggedOn": "2026-12-14"
  }
 },
 {
  "slug": "hypothyroidism",
  "title": "Hypothyroidism",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "stub",
  "status": "to-review",
  "reviewDue": "2027-01-04",
  "keywords": "thyroid tsh levothyroxine amiodarone lithium autoimmune hashimoto",
  "aliases": ["hypothyroid", "underactive thyroid", "Hashimoto thyroiditis"],
  "excerpt": [
   "Prevalence > 2%, more common in women over 55.",
   "Associated with other autoimmune disease.",
   "Drug causes: amiodarone, lithium."
  ],
  "summary": [
   [
    "Definition",
    [
     "Hypothyroidism is underproduction of thyroid hormone, most commonly from autoimmune (Hashimoto) thyroiditis in iodine-sufficient populations. Prevalence exceeds 2% and rises with age; women over 55 are the group in whom it is most often found. It clusters with other autoimmune conditions such as type 1 diabetes, coeliac disease and pernicious anaemia."
    ]
   ],
   [
    "Key features",
    [
     "- Symptoms are non-specific and insidious: fatigue, weight gain, cold intolerance, constipation, dry skin, hair loss, low mood and cognitive slowing.",
     "- Signs may include bradycardia, delayed reflex relaxation, puffiness and a goitre, but examination is often unremarkable.",
     "- Because symptoms overlap with depression, anaemia and normal ageing, testing is frequently prompted by pattern recognition rather than any single feature.",
     "- Drug causes must be actively considered: amiodarone and lithium are the classic culprits, alongside immune checkpoint inhibitors and previous radioiodine or thyroid surgery."
    ]
   ],
   [
    "Investigations",
    [
     "- TSH is the first test, with free T4 added when TSH is abnormal or pituitary disease is suspected.",
     "- Overt hypothyroidism: raised TSH with low free T4. Subclinical disease: raised TSH with normal free T4 — managed differently, see the separate note.",
     "- Thyroid peroxidase antibodies support an autoimmune cause and predict progression in subclinical disease, but do not change immediate treatment of overt disease.",
     "- Consider associated checks where indicated: lipids, full blood count, B12 and coeliac serology."
    ]
   ],
   [
    "Management",
    [
     "- Levothyroxine once daily, taken consistently, ideally separated from iron, calcium and food that impair absorption.",
     "- Dose by weight in younger healthy adults; start low and titrate slowly in older patients and those with cardiac disease.",
     "- Recheck TSH about six weeks after starting or changing dose, then annually once stable.",
     "- Counsel that symptom improvement lags behind biochemical correction by weeks, and that dose needs rise in pregnancy — women planning pregnancy need early review."
    ]
   ],
   [
    "Pitfalls",
    [
     "Treating a single mildly raised TSH without repeating it, since transient rises follow illness and assay interference (including biotin supplements) is increasingly common. Over-replacement is the mirror error: a suppressed TSH on treatment carries atrial fibrillation and bone risks, particularly in older women. Finally, persistent symptoms with a normal TSH usually mean looking elsewhere, not escalating the dose."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "hyperthyroidism",
  "title": "hyperthyroidism",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "core",
  "status": "to-verify",
  "reviewDue": "2027-01-11",
  "keywords": "thyrotoxicosis graves thyroid tsh ft4 t3",
  "aliases": ["thyrotoxicosis", "overactive thyroid"],
  "excerpt": [
   "Thyrotoxicosis and hyperthyroidism are not the same thing — separate them first.",
   "Most common cause: Graves' disease, 60–80% of cases."
  ],
  "summary": [
   [
    "Definition",
    [
     "Thyrotoxicosis is the clinical syndrome of excess thyroid hormone action from any cause; hyperthyroidism is the subset where the gland itself is overproducing hormone. The distinction matters because treatment differs: hormone leaking from an inflamed gland (thyroiditis) or taken exogenously will not respond to antithyroid drugs, whereas Graves' disease — 60 to 80% of cases — will."
    ]
   ],
   [
    "Key features",
    [
     "- Weight loss despite good appetite, heat intolerance, sweating, tremor, palpitations and anxiety.",
     "- Atrial fibrillation may be the presenting feature, especially in older patients, who may show few classic signs.",
     "- Graves' disease adds diffuse goitre, eye disease and occasionally pretibial myxoedema.",
     "- Toxic nodular disease tends to occur in older patients with a long-standing multinodular goitre and more cardiac presentation."
    ]
   ],
   [
    "Investigations",
    [
     "- TSH suppressed with raised free T4 and/or T3 confirms thyrotoxicosis; T3 may rise first.",
     "- TSH-receptor antibodies support Graves' disease.",
     "- ESR and clinical context help identify subacute thyroiditis, where uptake scanning (if done) shows low uptake rather than high.",
     "- Baseline full blood count and liver function before antithyroid drugs, plus ECG if palpitations or irregular pulse."
    ]
   ],
   [
    "Management",
    [
     "- Beta-blockade for symptomatic control of tremor and palpitations while definitive therapy takes effect.",
     "- Antithyroid drugs (carbimazole or propylthiouracil in specific circumstances) for Graves' disease, with explicit counselling about agranulocytosis: sore throat or fever means stop and seek an urgent blood count.",
     "- Radioiodine and surgery are definitive options, particularly for nodular disease, relapse or patient preference; involve endocrinology early.",
     "- Anticoagulation decisions in thyrotoxic AF follow usual stroke-risk assessment, and rhythm often reverts once euthyroid."
    ]
   ],
   [
    "Pitfalls",
    [
     "Calling every thyrotoxic patient hyperthyroid and starting antithyroid drugs for thyroiditis, where they do nothing. Missing the diagnosis in older patients presenting with AF, weight loss or 'anxiety'. And failing to warn about agranulocytosis — rare, but the warning is what makes it survivable."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "graves-disease",
  "title": "Graves' disease",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "stub",
  "status": "to-review",
  "reviewDue": "2027-01-11",
  "keywords": "graves atd rai thyroidectomy nice radioiodine carbimazole orbitopathy",
  "aliases": ["Graves disease", "RAI", "radioiodine", "Graves hyperthyroidism"],
  "excerpt": [
   "Three treatment options to compare: antithyroid drugs vs radioiodine vs thyroidectomy.",
   "Radioiodine is first line (NICE 2019)."
  ],
  "summary": [
   [
    "Definition",
    [
     "Graves' disease is autoimmune hyperthyroidism caused by TSH-receptor stimulating antibodies. It is the commonest cause of hyperthyroidism and uniquely combines thyroid overactivity with orbitopathy and, rarely, dermopathy. The note frames management as a three-way choice — antithyroid drugs, radioiodine or thyroidectomy — and records radioiodine as first line per NICE 2019, a claim that should be rechecked against current guidance."
    ]
   ],
   [
    "Key features",
    [
     "- Diffuse goitre, thyrotoxic symptoms, and eye signs ranging from lid retraction to sight-threatening orbitopathy.",
     "- Smoking worsens eye disease and reduces treatment response — cessation advice is part of management, not an optional extra.",
     "- Relapse after a course of antithyroid drugs is common, roughly half of patients, which is why definitive therapy is often discussed early rather than after repeated failures.",
     "- Pregnancy planning changes the calculus: antithyroid drug choice, antibody levels and radioiodine timing all need specialist coordination."
    ]
   ],
   [
    "Investigations",
    [
     "- Suppressed TSH, raised free T4/T3, positive TSH-receptor antibodies in most cases.",
     "- Baseline FBC and LFTs before antithyroid drugs; eye assessment where orbitopathy is present.",
     "- Ultrasound is not routinely needed for a diffuse goitre without nodules.",
     "- Document smoking status, pregnancy intentions and patient preference — these drive the treatment choice as much as biochemistry."
    ]
   ],
   [
    "Management",
    [
     "- Antithyroid drugs: a 12–18 month course may induce remission, avoiding permanent hypothyroidism, but requires monitoring and carries the agranulocytosis warning.",
     "- Radioiodine: single-dose, effective and definitive, but usually results in hypothyroidism requiring lifelong levothyroxine, can worsen active eye disease, and requires radiation precautions and a delay before pregnancy.",
     "- Thyroidectomy: fastest definitive control, preferred with large goitre, suspicious nodules, severe eye disease or patient preference, at the cost of surgical risks to parathyroids and recurrent laryngeal nerve.",
     "- Whichever route, the GP role is monitoring thyroid function, watching for eye symptoms, and ensuring hypothyroidism after definitive therapy is detected and treated promptly."
    ]
   ],
   [
    "Pitfalls",
    [
     "Presenting one option as simply 'first line' without the trade-offs — the right choice depends on eye disease, goitre size, pregnancy plans and patient values. Missing worsening orbitopathy after radioiodine in smokers. And losing follow-up after definitive treatment, leaving post-treatment hypothyroidism undiagnosed for months."
    ]
   ]
  ],
  "flag": {
   "reason": "This note states radioiodine is first-line treatment, citing NICE 2019 — check current guidance and local practice before relying on that claim.",
   "source": "NICE NG145",
   "flaggedOn": "2026-12-14"
  }
 },
 {
  "slug": "subclinical-hypothyroidism",
  "title": "Subclinical Hypothyroidism",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "core",
  "status": "active",
  "reviewDue": "2027-01-11",
  "keywords": "tsh ft4 thyroid subclinical levothyroxine",
  "aliases": ["subclinical hypothyroid"],
  "excerpt": [
   "TSH raised.",
   "Free T4 normal."
  ],
  "summary": [
   [
    "Definition",
    [
     "Subclinical hypothyroidism is a raised TSH with a normal free T4 in a patient without clear symptoms of thyroid failure. It is a biochemical label, not yet a disease: many cases normalise on repeat testing, some persist harmlessly for years, and a minority progress to overt hypothyroidism, particularly when TSH is above 10 or thyroid antibodies are positive."
    ]
   ],
   [
    "Key features",
    [
     "- By definition, symptoms are absent or non-specific; fatigue in a patient with a TSH of 6 is usually fatigue from something else.",
     "- Commoner in older women and in those with other autoimmune disease.",
     "- Progression risk rises with higher TSH, positive TPO antibodies and female sex.",
     "- Associations with cardiovascular risk and lipids exist at higher TSH levels, which is where treatment arguments are strongest."
    ]
   ],
   [
    "Investigations",
    [
     "- Repeat TSH and free T4 after an interval (often around three months) before labelling, since transient elevation follows illness, recovery and assay interference.",
     "- TPO antibodies help stratify progression risk.",
     "- Exclude interfering factors: biotin supplements, recent iodine exposure, amiodarone, lithium and recovery from non-thyroidal illness.",
     "- Check lipids and cardiovascular risk factors as part of the overall picture."
    ]
   ],
   [
    "Management",
    [
     "- TSH persistently above 10: treatment with levothyroxine is generally recommended.",
     "- TSH between roughly 4.5 and 10: usually monitor with periodic TSH rather than treat, unless pregnancy is planned or underway, symptoms are convincing, or patient preference after informed discussion favours a trial.",
     "- Pregnancy and preconception lower the threshold for treatment and warrant specialist advice.",
     "- If treated, aim for TSH within reference range and avoid suppression, especially in older patients."
    ]
   ],
   [
    "Pitfalls",
    [
     "Starting lifelong levothyroxine on a single borderline result. Attributing all non-specific symptoms to the thyroid and stopping the search for other causes. And the opposite error: filing a TSH above 10 without action or recall. The discipline is repeat, stratify, then decide — with a documented follow-up interval either way."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "subclinical-hyperthyroidism",
  "title": "Subclinical Hyperthyroidism",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "core",
  "status": "to-review",
  "reviewDue": "2027-01-18",
  "keywords": "tsh ft4 t3 thyroid subclinical atrial fibrillation osteoporosis",
  "aliases": ["subclinical hyperthyroid"],
  "excerpt": [
   "TSH < 0.4–0.5.",
   "Free T4 and T3 normal."
  ],
  "summary": [
   [
    "Definition",
    [
     "Subclinical hyperthyroidism is a suppressed or low TSH — the note records below about 0.4–0.5 — with normal free T4 and T3. Like its hypothyroid counterpart it is a biochemical state on a spectrum: mild suppression often reflects nodular thyroid autonomy or early Graves' disease, while a fully suppressed TSH carries real risks of atrial fibrillation and bone loss even without symptoms."
    ]
   ],
   [
    "Key features",
    [
     "- Often asymptomatic, found incidentally on thyroid testing done for other reasons.",
     "- Causes mirror overt disease: Graves' disease, toxic nodular goitre, thyroiditis in its early phase, and exogenous levothyroxine over-replacement — always check the medication list first.",
     "- Risk concentrates in older patients, postmenopausal women and those with cardiac disease.",
     "- Progression to overt hyperthyroidism occurs in a minority each year, more often with nodular disease."
    ]
   ],
   [
    "Investigations",
    [
     "- Repeat TSH with free T4 and T3 to confirm persistence and exclude transient suppression from illness, pregnancy or drugs such as glucocorticoids and dopamine.",
     "- TSH-receptor antibodies if Graves' disease is suspected; consider referral for uptake scanning where the cause is unclear.",
     "- ECG or pulse check for AF, and bone health assessment in at-risk patients.",
     "- Review levothyroxine dose in treated patients — iatrogenic suppression is the most easily fixed cause."
    ]
   ],
   [
    "Management",
    [
     "- TSH persistently below 0.1, especially in patients over 65 or with cardiac or bone risk: treatment is generally advised, via endocrinology.",
     "- Mild suppression (TSH 0.1–0.4) in younger asymptomatic patients: monitoring with repeat thyroid function is reasonable.",
     "- Treat the cause: adjust levothyroxine, antithyroid drugs or radioiodine for autonomous nodular disease as advised by specialists.",
     "- Address modifiable risk in parallel: rate control and anticoagulation assessment if AF appears, calcium, vitamin D and osteoporosis management where indicated."
    ]
   ],
   [
    "Pitfalls",
    [
     "Ignoring a suppressed TSH because free T4 is 'normal' — the risks attach to the TSH level and its duration. Equally, reacting to one low value during acute illness. And forgetting exogenous causes: a suppressed TSH in a patient on levothyroxine is a dosing problem before it is a new diagnosis."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "osteoporosis",
  "title": "Osteoporosis",
  "specialty": "endo",
  "volatility": "high",
  "depth": "core",
  "status": "active",
  "reviewDue": "2027-01-18",
  "keywords": "bone fracture menopause steroids dexa bisphosphonate frax falls",
  "aliases": ["low bone mineral density", "fragility fracture"],
  "excerpt": [
   "Risk rises after menopause.",
   "Long-term steroids.",
   "Androgen deprivation therapy."
  ],
  "summary": [
   [
    "Definition",
    [
     "Osteoporosis is reduced bone strength from loss of bone mass and deterioration of microarchitecture, predisposing to fragility fractures of hip, spine and wrist. It is silent until fracture, which is why case-finding in at-risk patients — rather than waiting for symptoms — is the whole strategy. The note highlights menopause, long-term glucocorticoids and androgen deprivation therapy as key risk contexts."
    ]
   ],
   [
    "Key features",
    [
     "- Postmenopausal women are the largest group; oestrogen loss accelerates bone resorption.",
     "- Glucocorticoid therapy causes rapid early bone loss, dose- and duration-dependent.",
     "- Androgen deprivation for prostate cancer, aromatase inhibitors, untreated hyperthyroidism, coeliac disease, alcohol excess and parental hip fracture all raise risk.",
     "- Vertebral fractures may present as height loss, kyphosis or chronic back pain rather than an acute event."
    ]
   ],
   [
    "Investigations",
    [
     "- Fracture risk assessment (for example FRAX) with or without DEXA, depending on local pathways and risk level.",
     "- DEXA of hip and spine gives BMD and T-scores, but treatment decisions integrate clinical risk, not T-score alone.",
     "- Baseline bloods where secondary causes are possible: calcium, phosphate, ALP, vitamin D, renal function, thyroid function and myeloma screen if indicated.",
     "- Falls assessment: vision, medications, postural blood pressure, home hazards and muscle strength."
    ]
   ],
   [
    "Management",
    [
     "- Lifestyle foundations for everyone: weight-bearing and resistance exercise, adequate calcium and vitamin D, smoking cessation, alcohol moderation and falls prevention.",
     "- Oral bisphosphonates are first-line pharmacotherapy for most, with strict dosing instructions to protect the oesophagus and ensure absorption.",
     "- Alternatives — intravenous bisphosphonate, denosumab or anabolic agents — via specialist pathways for intolerance, very high risk or treatment failure.",
     "- Glucocorticoid users need bone protection assessed at the start of therapy, not after a fracture; the same applies when androgen deprivation begins.",
     "- Review long-term therapy periodically, including drug holidays where appropriate, and never stop denosumab without a follow-on plan because of rebound vertebral fracture risk."
    ]
   ],
   [
    "Pitfalls",
    [
     "Treating the DEXA number instead of fracture risk. Missing secondary causes in men and younger patients. Poor bisphosphonate technique causing both side effects and non-absorption. And the classic systems failure: a fragility fracture treated in ED or orthopaedics with no bone-health follow-up arranged in primary care."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "obesity",
  "title": "Obesity",
  "specialty": "endo",
  "volatility": "high",
  "depth": "core",
  "status": "to-review",
  "reviewDue": "2027-01-18",
  "keywords": "bmi weight ddx glp-1 semaglutide tirzepatide bariatric",
  "aliases": ["BMI", "weight management"],
  "excerpt": [
   "Primary vs secondary — separate them first.",
   "Secondary causes need a differential diagnosis worked through."
  ],
  "summary": [
   [
    "Definition",
    [
     "Obesity is excess adiposity that impairs health, conventionally classified by BMI while recognising BMI's limits across ethnicity, age and muscle mass. The note's starting discipline is separating primary obesity — the common, multifactorial interplay of genetics, environment, behaviour and medication — from secondary causes that need specific treatment. It is a chronic relapsing condition, and framing it that way changes both management and tone."
    ]
   ],
   [
    "Key features",
    [
     "- Primary obesity develops gradually, often with weight-promoting medications, sleep apnoea, depression or life transitions in the story.",
     "- Secondary causes to consider: hypothyroidism, Cushing syndrome, hypothalamic injury, and drugs including antipsychotics, some antidepressants, insulin, sulfonylureas and glucocorticoids.",
     "- Complications drive urgency: type 2 diabetes, hypertension, dyslipidaemia, MASLD, osteoarthritis, sleep apnoea, infertility and cardiovascular disease.",
     "- Weight stigma itself worsens outcomes; language and permission-based discussion are clinical skills, not decoration."
    ]
   ],
   [
    "Investigations",
    [
     "- BMI, waist circumference, blood pressure and a complications screen: HbA1c, lipids, liver enzymes, renal function and urine ACR.",
     "- Targeted testing only where secondary causes are plausible — routine cortisol or extensive endocrine panels in typical primary obesity waste resources and generate false positives.",
     "- Screen mood, eating disorders, sleep apnoea symptoms and medication contributors.",
     "- Assess readiness and previous attempts; what has been tried, what helped, and what the patient actually wants."
    ]
   ],
   [
    "Management",
    [
     "- Structured lifestyle intervention remains foundational: dietary pattern, activity, sleep and behavioural support, with realistic incremental goals — 5–10% weight loss already improves metabolic risk.",
     "- Pharmacotherapy has changed substantially in the GLP-1 era: GLP-1 receptor agonists and dual GIP/GLP-1 agents produce weight loss well beyond older drugs, with gastrointestinal side effects, cost and supply constraints, and weight regain after stopping. Eligibility criteria and counselling points need to be current in this note — that is what the flag is asking to verify.",
     "- Metabolic/bariatric surgery remains the most durable option for severe obesity with comorbidity, with lifelong follow-up requirements.",
     "- Treat complications in parallel and review weight-promoting medications for alternatives where safe."
    ]
   ],
   [
    "Pitfalls",
    [
     "Attributing everything to lifestyle and missing a secondary cause — or the reverse, over-investigating typical primary obesity. Setting unattainable targets and framing regain as failure rather than expected physiology. And, currently, giving pharmacotherapy advice from pre-GLP-1 knowledge: eligibility, expectations and discontinuation planning all need up-to-date information."
    ]
   ]
  ],
  "flag": {
   "reason": "Management may predate GLP-1 era options — check whether pharmacotherapy, eligibility and counselling points are covered.",
   "source": "Guideline scan",
   "flaggedOn": "2026-12-14"
  }
 },
 {
  "slug": "metabolic-syndrome",
  "title": "Metabolic Syndrome",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "core",
  "status": "to-review",
  "reviewDue": "2027-01-25",
  "keywords": "metabolic central obesity lipids hypertension glucose insulin resistance",
  "aliases": ["MetS", "insulin resistance syndrome", "syndrome X"],
  "excerpt": [
   "Central obesity.",
   "Hyperlipidemia.",
   "Hypertension.",
   "Elevated glucose."
  ],
  "summary": [
   [
    "Definition",
    [
     "Metabolic syndrome is the clustering of central obesity, raised triglycerides, low HDL cholesterol, hypertension and elevated glucose, driven largely by insulin resistance. Definitions vary slightly between bodies, but the concept is consistent: the cluster predicts type 2 diabetes and cardiovascular disease more usefully than any single component viewed alone, and it identifies patients whose overall risk deserves active management even when individual numbers look borderline."
    ]
   ],
   [
    "Key features",
    [
     "- Central (visceral) adiposity is the visible anchor — waist circumference adds information beyond BMI.",
     "- The lipid pattern is high triglycerides with low HDL rather than isolated high LDL.",
     "- Blood pressure and fasting glucose sit in the upper ranges, often below treatment thresholds individually.",
     "- Associated conditions include MASLD, polycystic ovary syndrome, sleep apnoea, gout and chronic kidney disease."
    ]
   ],
   [
    "Investigations",
    [
     "- Waist circumference, blood pressure, fasting lipids and glucose or HbA1c as the core set.",
     "- Liver enzymes and fibrosis risk assessment where MASLD is possible.",
     "- Urine ACR and eGFR, since renal risk travels with the syndrome.",
     "- Formal cardiovascular risk scoring to translate the cluster into a treatment conversation."
    ]
   ],
   [
    "Management",
    [
     "- Lifestyle intervention is the treatment, not the preamble: dietary pattern, aerobic and resistance activity, sleep and alcohol reduction each improve multiple components at once.",
     "- Treat components to their own guidelines: statins by cardiovascular risk, antihypertensives to target, diabetes prevention or treatment as glucose dictates.",
     "- Weight loss of even 5–10% improves insulin sensitivity across the board; pharmacotherapy for obesity is considered on its own criteria.",
     "- Set a review interval and track the cluster, not just one number, so progress is visible to the patient."
    ]
   ],
   [
    "Pitfalls",
    [
     "Dismissing the syndrome because each component is 'not quite' at threshold — the clustering is the point. Focusing solely on LDL while triglycerides, glucose and waist go unaddressed. And labelling without a plan: the diagnosis only earns its place if it triggers structured lifestyle support and scheduled reassessment."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "adrenal-insufficiency",
  "title": "Adrenal insufficiency",
  "specialty": "endo",
  "volatility": "medium",
  "depth": "stub",
  "status": "to-review",
  "reviewDue": "2027-01-25",
  "keywords": "adrenal sick day hydrocortisone fever vomiting injection addison crisis",
  "aliases": ["Addison disease", "Addison's disease", "adrenal crisis"],
  "excerpt": [
   "Sick day rules are the core of this note.",
   "Fever > 37.5 °C: double the hydrocortisone dose.",
   "Vomiting and unable to take tablets: 100 mg hydrocortisone by injection."
  ],
  "summary": [
   [
    "Definition",
    [
     "Adrenal insufficiency is failure of cortisol production — primary (Addison disease, usually autoimmune) with aldosterone loss as well, or secondary to pituitary disease or long-term glucocorticoid suppression. Cortisol is essential for stress response, vascular tone and glucose maintenance, so deficiency is tolerable at rest but can become an adrenal crisis under illness, surgery or trauma. The note rightly centres on sick day rules."
    ]
   ],
   [
    "Key features",
    [
     "- Chronic features: fatigue, weight loss, postural dizziness, nausea, salt craving and, in primary disease, hyperpigmentation.",
     "- Hyponatraemia, hyperkalaemia and hypoglycaemia point to primary disease; potassium is typically normal in secondary insufficiency.",
     "- Crisis presentation: vomiting, abdominal pain, hypotension, confusion and collapse, usually precipitated by infection or missed doses.",
     "- Patients on long-term steroids for other conditions are an easily missed at-risk group when doses are reduced or illness intervenes."
    ]
   ],
   [
    "Investigations",
    [
     "- Morning cortisol and ACTH, followed by short Synacthen testing where indicated, arranged with endocrinology.",
     "- Electrolytes, glucose and renin/aldosterone in primary disease; pituitary profile if secondary cause suspected.",
     "- Adrenal antibodies and imaging as directed by specialists.",
     "- In suspected crisis, do not delay treatment for tests: take blood if immediately possible, then give hydrocortisone and fluids and transfer."
    ]
   ],
   [
    "Management",
    [
     "- Daily hydrocortisone in divided doses mimicking circadian rhythm, plus fludrocortisone in primary disease.",
     "- Sick day rules must be rehearsed until automatic: fever above 37.5 °C or significant illness means doubling the hydrocortisone dose; vomiting or inability to absorb tablets means 100 mg hydrocortisone by injection and urgent medical help.",
     "- Steroid emergency card, medical alert identification and an in-date injection kit, with family trained to use it.",
     "- Perioperative and procedural cover planned in advance with the surgical and endocrine teams.",
     "- Annual review: dose adequacy, blood pressure, electrolytes, bone health and whether the sick day plan is still understood."
    ]
   ],
   [
    "Pitfalls",
    [
     "The fatal error is delay — attributing crisis symptoms to gastroenteritis or sepsis alone and withholding hydrocortisone while awaiting confirmation. Others: patients who know the rules in clinic but have an expired injection kit at home, and steroid-treated patients whose doses are stopped abruptly. Every consultation is a chance to check the kit, the card and the plan."
    ]
   ]
  ],
  "flag": null
 },
 {
  "slug": "euglycemic-ketoacidosis",
  "title": "Euglycemic ketoacidosis",
  "specialty": "endo",
  "volatility": "high",
  "depth": "stub",
  "status": "to-review",
  "reviewDue": "2027-01-25",
  "keywords": "sglt2 ketoacidosis dka glucose ketones acidosis",
  "aliases": ["euglycaemic ketoacidosis", "euDKA", "euglycemic DKA", "SGLT2 ketoacidosis"],
  "excerpt": [
   "Associated with SGLT2 inhibitors.",
   "Symptoms are vague and non-specific.",
   "Normal glucose does not exclude ketoacidosis."
  ],
  "summary": [
   [
    "Definition",
    [
     "Euglycaemic ketoacidosis is diabetic ketoacidosis occurring with a glucose level that is normal or only modestly raised, most often in patients taking SGLT2 inhibitors. The drug lowers glucose by urinary excretion while promoting ketogenesis, so the usual hyperglycaemia alarm bell never rings. It can occur in type 2 as well as type 1 diabetes, typically precipitated by illness, fasting, low-carbohydrate intake, alcohol, surgery or insulin dose reduction."
    ]
   ],
   [
    "Key features",
    [
     "- Symptoms are vague: nausea, vomiting, abdominal pain, fatigue, breathlessness and malaise — easily attributed to the precipitating illness itself.",
     "- Rapid deep breathing and dehydration signal significant acidosis.",
     "- The defining trap is in the name: glucose may be under 14 mmol/L, or frankly normal, while ketones and acidosis are severe.",
     "- Recent SGLT2 inhibitor use, even if stopped a day or two earlier, is the key historical clue."
    ]
   ],
   [
    "Investigations",
    [
     "- Capillary or blood ketones in any unwell patient on an SGLT2 inhibitor, regardless of glucose.",
     "- Venous blood gas for pH and bicarbonate, electrolytes, renal function and anion gap.",
     "- Look for the precipitant: infection screen, medication review, recent fasting, surgery or insulin changes.",
     "- Do not be reassured by urine ketones alone where blood testing is available; blood beta-hydroxybutyrate tracks severity better."
    ]
   ],
   [
    "Management",
    [
     "- This is a hospital condition: stop the SGLT2 inhibitor, give insulin and dextrose-containing fluids (dextrose is needed precisely because glucose is not high), correct electrolytes and treat the precipitant.",
     "- GP role is recognition and same-day escalation — a patient who is vomiting, breathless or ketotic on an SGLT2 inhibitor needs urgent assessment, not watchful waiting.",
     "- Prevention counselling at prescribing: sick day rules for SGLT2 inhibitors, pausing during acute illness, fasting or before surgery per local guidance, and avoiding very-low-carbohydrate diets.",
     "- After an episode, restarting the drug class requires specialist input and often does not happen."
    ]
   ],
   [
    "Pitfalls",
    [
     "Ruling out ketoacidosis because glucose is normal — the exact error this note exists to prevent. Attributing nausea and breathlessness to a viral illness without checking ketones in an SGLT2-treated patient. And prescribing the drug without sick day counselling, leaving the patient with no plan for the first gastroenteritis that comes along."
    ]
   ]
  ],
  "flag": null
 }
] as const;
