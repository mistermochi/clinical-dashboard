/* Evidence declutter budgets: slim card (≤4 visible actions incl.
 * Cite per audit P1-18, ≤2
 * badges), sticky basket bar, refine summary defaults.
 * Run: bun test declutter.test.tsx */
import type { EvidenceItem as EvidenceItemData } from "../../evidence/types";

import { BasketBar, saveBasket } from "./basket";
import { EvidenceItem, cardBadges } from "./evidence-item";
import { refineSummary } from "./evidence-view";
import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";

const ITEM: EvidenceItemData = {
  key: "pmid:123",
  pmid: "123",
  doi: "10.1000/test",
  title: "Hypertension guideline 2026",
  journal: "Lancet",
  date: "2026-01-15",
  year: "2026",
  authors: "Smith J et al.",
  types: ["Practice Guideline"],
  tier: 1,
  abstract: "A long abstract that stays behind the disclosure.",
  url: "https://example.org/guideline",
  sources: ["PubMed", "Europe PMC"],
  citedBy: 42,
  openAccess: true,
  au: false,
  meshMajor: [],
  meshMinor: [],
  relevance: 10,
  match: "title",
  why: ["Title match", "Guideline issuer", "Recent"],
  region: "UK",
};

function renderCard(item: EvidenceItemData = ITEM): string {
  saveBasket([]);
  return renderToString(
    <EvidenceItem
      item={item}
      seen={null}
      seenIds={new Set()}
      expandedKey={null}
      setExpandedKey={() => {}}
      basket={{
        items: [],
        toggle: () => {},
        remove: () => {},
        clear: () => {},
        has: () => false,
      }}
      copiedKey={null}
      copyCitation={async () => {}}
      citingKey={null}
      gatedAction={async () => {}}
      savedKeys={new Set()}
      savingKey={null}
      loadRelated={async () => {}}
      related={{}}
      citePicker={null}
    />,
  );
}

describe("slim evidence card", () => {
  test("at most four visible actions: Pick, Cite, disclosure, overflow", () => {
    const html = renderCard();
    const buttons = html.match(/<button/g) ?? [];
    expect(buttons.length).toBeLessThanOrEqual(4);
    expect(html).toContain("Pick");
    // Cite is visible, not hidden behind overflow (audit P1-18).
    expect(html).toContain("Cite in note: Hypertension guideline 2026");
    expect(html).toContain("More actions: Hypertension guideline 2026");
    // Remaining overflow contents are not rendered until opened.
    expect(html).not.toContain("Save to Inbox");
    expect(html).not.toContain("Cited by");
    expect(html).not.toContain("BibTeX");
  });

  test("at most two badges visible; the rest wait behind Why", () => {
    const html = renderCard();
    const badges = html.match(/ui-badge/g) ?? [];
    expect(badges.length).toBeLessThanOrEqual(2);
    expect(html).toContain("Why · Abstract");
    expect(html).not.toContain("A long abstract");
  });

  test("badge priority: retracted, then New, then region", () => {
    const badges = cardBadges({ ...ITEM, retracted: true }, true);
    expect(badges[0]?.label).toBe("Retracted");
    expect(badges[1]?.label).toBe("New");
    expect(badges[2]?.label).toBe("UK");
  });
});

describe("inline basket strip", () => {
  test("hidden when empty, one tap to review when picked", () => {
    saveBasket([]);
    const empty = renderToString(
      <BasketBar
        allNotes={[]}
        fixedNote={null}
        github={null}
        onNotice={() => {}}
        above="tab"
      />,
    );
    expect(empty).toBe("");
    saveBasket([ITEM]);
    try {
      const html = renderToString(
        <BasketBar
          allNotes={[]}
          fixedNote={null}
          github={null}
          onNotice={() => {}}
          above="note"
        />,
      );
      expect(html).toContain("1 picked");
      expect(html).toContain("Review &amp; cite");
      expect(html).toContain("basket-strip--note");
    } finally {
      saveBasket([]);
    }
  });
});

describe("refine summary", () => {
  const defaults = {
    types: new Set<"guideline" | "review" | "trial">(["guideline", "review"]),
    months: 36,
    defaultMonths: 36,
    sort: "relevance" as const,
    regionFilter: "ALL" as const,
    oaOnly: false,
    showTangential: false,
    operatorCount: 0,
    termsChanged: false,
    queryEdited: false,
  };

  test("defaults read calmly with no indicator", () => {
    const summary = refineSummary(defaults);
    expect(summary.label).toBe("Guidelines + Reviews · 3y");
    expect(summary.nonDefault).toBe(false);
  });

  test("changes show in the label and light the indicator", () => {
    const summary = refineSummary({
      ...defaults,
      types: new Set(),
      months: 12,
      regionFilter: "HK",
      oaOnly: true,
    });
    expect(summary.label).toContain("All types");
    expect(summary.label).toContain("1y");
    expect(summary.label).toContain("HK");
    expect(summary.label).toContain("Open access");
    expect(summary.nonDefault).toBe(true);
  });
});
