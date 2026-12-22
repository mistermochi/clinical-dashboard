import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";
import type { DisplayNote } from "../../app/types";
import { FlagBanner, Meta } from "./flag-banner";
import { RelatedNotes } from "./related";

const baseNote = (partial: Partial<DisplayNote> = {}): DisplayNote =>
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

describe("Meta", () => {
  test("shows overdue indicator and open gap count", () => {
    const html = renderToString(
      <Meta
        note={baseNote({ reviewDue: "2020-01-15" })}
        openGapCount={2}
      />,
    );
    expect(html).toContain("Overdue");
    expect(html).toContain("2 open gaps");
  });

  test("uses singular open gap copy and omits when zero", () => {
    const one = renderToString(
      <Meta note={baseNote()} openGapCount={1} />,
    );
    expect(one).toContain("1 open gap");
    expect(one).not.toContain("1 open gaps");

    const zero = renderToString(
      <Meta note={baseNote()} openGapCount={0} />,
    );
    expect(zero).not.toContain("open gap");
  });
});

describe("FlagBanner", () => {
  test("renders unverified possible update banner with Accept and Dismiss", () => {
    const html = renderToString(
      <FlagBanner
        note={baseNote({
          flag: {
            id: 7,
            reason: "Guideline updated stepping down ICS dose.",
            source: "GINA 2026",
            flaggedOn: "2026-10-01",
          },
        })}
        github={null}
        onNotice={() => {}}
      />,
    );
    expect(html).toContain("Possible update");
    expect(html).toContain("Unverified");
    expect(html).toContain("Guideline updated stepping down ICS dose.");
    expect(html).toContain("Accept");
    expect(html).toContain("Dismiss");
  });

  test("renders nothing when note has no flag", () => {
    expect(
      renderToString(
        <FlagBanner note={baseNote()} github={null} onNotice={() => {}} />,
      ),
    ).toBe("");
  });
});

describe("RelatedNotes", () => {
  test("renders hairline list with linked label", () => {
    const asthma = baseNote({ body: "See [[COPD]]." });
    const copd = baseNote({
      slug: "copd",
      title: "COPD",
      repoPath: "clinical/condition/respiratory/COPD.md",
      body: "",
    });
    const html = renderToString(
      <RelatedNotes note={asthma} allNotes={[asthma, copd]} onOpen={() => {}} />,
    );
    expect(html).toContain("Related notes");
    expect(html).toContain("COPD");
    expect(html).toContain("linked");
  });
});
