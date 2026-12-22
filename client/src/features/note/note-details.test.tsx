/* Right-sidebar model: outline + properties from real note shapes,
 * and the stacked sections (Properties / Evidence / Outline /
 * Links / Basket).
 * Run: bun test note-details.test.tsx */
import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";
import type { DisplayNote } from "../../app/types";
import {
  NoteDetails,
  outlineFromBody,
  parseOpenSections,
  propertyRows,
  tabForSection,
  type DetailsSection,
  type DetailsTab,
} from "./note-details";
import { backlinks, outgoingLinks } from "../../lib/note-links";

const note = (partial: Partial<DisplayNote>): DisplayNote =>
  ({
    id: 0,
    slug: "asthma",
    title: "Asthma",
    specialty: "respiratory",
    volatility: "medium",
    depth: "core",
    status: "active",
    reviewDue: "2027-01-01",
    batchDue: "2027-01-01",
    evidenceLastChecked: null,
    evidenceSources: [],
    keywords: "",
    aliases: [],
    repoPath: "clinical/condition/respiratory/Asthma.md",
    outcome: null,
    outcomeAt: null,
    flag: null,
    uncertainties: [],
    noteType: "condition",
    folderSpecialty: "respiratory",
    bodyLoaded: true,
    vault: true,
    ...partial,
  }) as DisplayNote;

describe("outline", () => {
  test("headings in order, code fences and wikilink syntax handled", () => {
    const body = [
      "## Assessment",
      "text",
      "```",
      "## not a heading",
      "```",
      "### [[COPD|Chronic obstructive]] **severe**",
      "#### Plan #",
    ].join("\n");
    expect(outlineFromBody(body)).toEqual([
      { level: 2, text: "Assessment" },
      { level: 3, text: "Chronic obstructive severe" },
      { level: 4, text: "Plan" },
    ]);
    expect(outlineFromBody(undefined)).toEqual([]);
  });
});

describe("properties", () => {
  test("frontmatter fields incl. unknown, order preserved", () => {
    const raw = [
      "---",
      "status: active",
      "custom_field: keep me",
      "aliases: [wheeze, reactive airways]",
      "empty_field:",
      "---",
      "",
      "## Assessment",
    ].join("\n");
    expect(propertyRows(note({}), raw)).toEqual([
      { key: "status", value: "active" },
      { key: "custom_field", value: "keep me" },
      { key: "aliases", value: "wheeze, reactive airways" },
    ]);
  });

  test("merged fields when raw is not loaded", () => {
    const rows = propertyRows(note({ aliases: ["wheeze"] }), null);
    expect(rows).toContainEqual({ key: "specialty", value: "respiratory" });
    expect(rows).toContainEqual({ key: "aliases", value: "wheeze" });
    expect(rows.some((r) => r.key === "evidence_last_checked")).toBe(false);
  });
});

describe("links", () => {
  test("backlinks are incoming only; outgoing resolves aliases", () => {
    const asthma = note({ body: "See [[COPD]] and [[wheeze]]." });
    const copd = note({
      slug: "copd",
      title: "COPD",
      repoPath: "clinical/condition/respiratory/COPD.md",
      body: "Compare [[Asthma]].",
    });
    const other = note({
      slug: "pneumonia",
      title: "Pneumonia",
      aliases: ["wheeze"],
      repoPath: "clinical/condition/respiratory/Pneumonia.md",
      body: "No links.",
    });
    const all = [asthma, copd, other];
    expect(backlinks(asthma, all).map((n) => n.slug)).toEqual(["copd"]);
    expect(outgoingLinks(asthma, all).map((n) => n.slug)).toEqual([
      "copd",
      "pneumonia",
    ]);
  });
});

describe("sidebar sections", () => {
  const render = (open: DetailsSection[], activeTab?: DetailsTab) =>
    renderToString(
      <NoteDetails
        note={note({ body: "## Assessment\n\nSee [[COPD]]." })}
        allNotes={[note({})]}
        raw={null}
        openSections={new Set(open)}
        onToggleSection={() => {}}
        evidenceContent={<p>evidence-marker</p>}
        copilotContent={<p>copilot-marker</p>}
        basketCount={2}
        basketContent={<p>basket-marker</p>}
        onOpenNote={() => {}}
        onOutline={() => {}}
        activeTab={activeTab}
      />,
    );

  test("renders 3 tabs and default Info tab shows Properties, Outline, Links only", () => {
    const html = render(["properties", "outline", "links", "basket"]);
    expect(html).toContain("Info");
    expect(html).toContain("Evidence (2)");
    expect(html).toContain("Copilot");
    const order = ["Properties", "Outline", "Links"].map((label) =>
      html.indexOf(`>${label}`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain("evidence-marker");
    expect(html).not.toContain("copilot-marker");
    expect(html).not.toContain("basket-marker");
  });

  test("Evidence tab mounts evidence and open basket content", () => {
    const html = render(["evidence", "basket"], "evidence");
    expect(html).toContain("evidence-marker");
    expect(html).toContain("basket-marker");
    expect(html).not.toContain("copilot-marker");
  });

  test("Copilot tab mounts copilot content lazily", () => {
    const html = render(["copilot"], "copilot");
    expect(html).toContain("copilot-marker");
    expect(html).not.toContain("evidence-marker");
    expect(html).not.toContain("basket-marker");
  });

  test("tabForSection maps each section to its tab", () => {
    expect(tabForSection("properties")).toBe("info");
    expect(tabForSection("outline")).toBe("info");
    expect(tabForSection("links")).toBe("info");
    expect(tabForSection("evidence")).toBe("evidence");
    expect(tabForSection("basket")).toBe("evidence");
    expect(tabForSection("copilot")).toBe("copilot");
  });

  test("open-section persistence parsing", () => {
    expect([...parseOpenSections(null)]).toEqual(["properties"]);
    expect([...parseOpenSections("junk")]).toEqual(["properties"]);
    expect([...parseOpenSections('["evidence","bogus","basket"]')]).toEqual([
      "evidence",
      "basket",
    ]);
    expect([...parseOpenSections("[]")]).toEqual([]);
  });
});
