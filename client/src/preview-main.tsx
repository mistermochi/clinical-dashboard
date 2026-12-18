/* Dev-only editor preview harness (client/preview.html, served by
 * `bun run dev` at /preview.html). Not part of the production build:
 * Vite only bundles index.html. Lets the visual editor be checked
 * locally — light/dark, phone width — before any PR. */
import { createRoot } from "react-dom/client";
import { useState } from "react";
import MdxEditor from "./features/editor/mdx-editor";
import "./theme.css";
const SAMPLE = `# Acne vulgaris

Intro paragraph with **bold**, *italic* and \`inline code\`.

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
| Adapalene | Comedonal | Irritation |
| Oral isotretinoin | Severe / scarring | Teratogenic |

> Counsel on adherence: visible change takes weeks, not days.

\`\`\`
dose = weight * 0.5  # mg/kg
\`\`\`
`;
function Preview() {
  const [value, setValue] = useState(SAMPLE);
  return (
    <div style={{ padding: 16, maxWidth: 760, margin: "0 auto" }}>
      <h1 style={{ fontSize: 20 }}>Acne vulgaris — visual editor preview</h1>
      <MdxEditor value={value} onChange={setValue} ariaLabel="Preview" variant="page" />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
