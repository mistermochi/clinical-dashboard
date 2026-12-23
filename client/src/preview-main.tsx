/* Dev-only editor preview harness (client/preview.html, served by
 * `bun run dev` at /preview.html). Not part of the production build:
 * Vite only bundles index.html. Lets the editor be checked
 * locally — light/dark, phone width — before any PR. */
import { createRoot } from "react-dom/client";
import { useState } from "react";
import MdxEditor from "./features/editor/mdx-editor";
import { DiffReview } from "./features/editor/diff-review";
import { Markdown } from "./markdown";
import "./theme.css";
const SAMPLE = `# Acne vulgaris

Intro with **bold**, *italic*, \`inline code\`, [[Rosacea]], [[Topical Corticosteroid|topical steroid]], **[[Perioral dermatitis]]**, [[Missing note]], [[#Management]] and [RACGP](https://www.racgp.org.au) plus https://example.com/guideline.

## Assessment
- Comedones, papules and pustules in seborrhoeic distribution
- Severity: mild / moderate / severe
\t- Check scarring and pigmentation
\t- Threshold example: lesions <5 mm, Hb <= 11.5 g/dL parses as text
- Family history

### Differentials
- Rosacea
- Perioral dermatitis

## Management
1. Topical retinoid nightly; benzoyl peroxide in the morning
2. Review in 6-8 weeks
\t1. Escalate if no improvement
\t2. Refer if scarring
3. Maintenance therapy

- [ ] Baseline photos
- [x] Counsel on adherence

| Agent | Use | Caution |
|---|---|---|
| Adapalene | [[Rosacea]] | Irritation |
| Oral isotretinoin | Severe / scarring | [[Topical Corticosteroid\|steroid]] caution |

## Leg ulcer comparison

| Assessment | Venous | Arterial |
|---|---|---|
| Site | Gaiter area, medial malleolus | Toes, heel, lateral leg, pressure points |
| Pain | Aching, worse standing, relieved by elevation | Severe, worse at night, relieved by dependency |
| Surrounding skin | Haemosiderin deposition, lipodermatosclerosis, varicose eczema | Shiny, hairless, cool, pale on elevation |
| Pulses | Present | Absent or reduced, ABPI < 0.8 |
| Risk factors | Previous DVT, varicose veins, obesity, prolonged standing | Smoking, diabetes, hypertension, hyperlipidaemia |

| Drug | Dose | Frequency | Duration | Monitoring | Notes |
|---|---|---|---|---|---|
| Metformin | 500 mg | BD | Ongoing | eGFR yearly | With food |
| Gliclazide | 80 mg | Daily | Ongoing | HbA1c 3-monthly | Hypoglycaemia risk |

> Counsel on adherence: visible change takes weeks, not days.

![[acne-diagram.png|320]]

![[Rosacea]]

\`\`\`
dose = weight * 0.5  # mg/kg
\`\`\`
`;
const NOTES = [
  { slug: "acne-vulgaris", title: "Acne vulgaris", aliases: ["Acne"], body: "#endo" },
  { slug: "rosacea", title: "Rosacea", aliases: [], body: "" },
  { slug: "topical-corticosteroid", title: "Topical Corticosteroid", aliases: ["topical steroid"], body: "" },
  { slug: "perioral-dermatitis", title: "Perioral dermatitis", aliases: [], body: "" },
  { slug: "hypothyroidism", title: "Hypothyroidism", aliases: ["Underactive thyroid"], body: "" },
];
function Preview() {
  const [value, setValue] = useState(SAMPLE);
  const [log, setLog] = useState("");
  const [cursor, setCursor] = useState(-1);
  return (
    <div style={{ padding: 16, maxWidth: 760, margin: "0 auto" }}>
      <h1 style={{ fontSize: 20 }}>Acne vulgaris — editor preview</h1>
      <p data-testid="preview-log">{log} cursor={cursor}</p>
      <button type="button" onClick={() => setValue((v) => v + "\nCopilot appended section with [[Hypothyroidism]].\n")}>
        Simulate Copilot append
      </button>{" "}
      <button type="button" onClick={() => setValue(SAMPLE)}>
        Simulate draft restore
      </button>
      <div style={{ display: "flex", flexDirection: "column", height: "72dvh" }}>
      <MdxEditor
        value={value}
        onChange={setValue}
        ariaLabel="Preview"
        variant="page"
        notes={NOTES}
        repoPath="clinical/condition/derm/Acne vulgaris.md"
        noteSlug="acne-vulgaris"
        onCursorChange={setCursor}
        onOpenNote={(slug, heading) => setLog(`open:${slug}${heading ? "#" + heading : ""}`)}
      />
      </div>
      <h2 style={{ fontSize: 16 }}>Read mode (same markdown)</h2>
      <div data-testid="preview-read" style={{ padding: "0 16px" }}>
        <Markdown source={value} notes={NOTES} repoPath="clinical/condition/derm/Acne vulgaris.md" />
      </div>
      <h2 style={{ fontSize: 16 }}>Save diff vs original</h2>
      <DiffReview before={SAMPLE} after={value} />
      <details>
        <summary>Current markdown</summary>
        <pre data-testid="preview-markdown" style={{ whiteSpace: "pre-wrap" }}>{value}</pre>
      </details>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
