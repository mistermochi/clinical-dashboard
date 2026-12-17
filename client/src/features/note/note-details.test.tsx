/* Right-sidebar model: outline + properties from real note shapes,
 * and the stacked sections (Properties / Evidence / Outline /
 * Links / Basket).
 * Run: bun test note-details.test.tsx */
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { DisplayNote } from "../../app/types";
import {
  NoteDetails,
  outlineFromBody,
  parseOpenSections,
  propertyRows,
  type DetailsSection,
} from "./note-details";
import { backlinks, outgoingLinks } from "./related";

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
    excerpt: [],
    summary: [],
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
  const render = (open: DetailsSection[]) =>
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
        pendingCount={0}
        onOpenNote={() => {}}
        onOutline={() => {}}
        onOpenPending={() => {}}
      />,
    );

  test("order: Properties, Evidence, Copilot, Outline, Links, Basket", () => {
    const html = render(["properties", "evidence", "copilot", "outline", "links", "basket"]);
    const order = ["Properties", "Evidence", "Copilot", "Outline", "Links", "Basket"].map(
      (label) => html.indexOf(`>${label}`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain("evidence-marker");
    expect(html).toContain("copilot-marker");
    expect(html).toContain("basket-marker");
    // No tab strip: sections stack, several open at once.
    expect(html).not.toContain("details-tabs");
    expect(html).not.toContain("Note details views");
  });

  test("collapsed Evidence renders no evidence content (lazy)", () => {
    const html = render(["properties"]);
    expect(html).toContain("Evidence");
    expect(html).not.toContain("evidence-marker");
    expect(html).not.toContain("copilot-marker");
    expect(html).not.toContain("basket-marker");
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
