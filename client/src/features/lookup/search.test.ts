/* Search scoring/snippet split + queue body-stats cache.
 * Run: bun test search.test.ts */
import { describe, expect, test } from "bun:test";
import { type DisplayNote } from "../../app/types";
import { bodyStats } from "../review/queue";
import { searchNote, searchSnippets } from "./search";

function note(overrides: Partial<DisplayNote>): DisplayNote {
  return {
    id: 0,
    slug: "hypertension",
    title: "Hypertension",
    specialty: "cardio",
    volatility: "medium",
    depth: "core",
    status: "active",
    reviewDue: "2027-01-01",
    batchDue: "2027-01-01",
    evidenceLastChecked: null,
    evidenceSources: [],
    keywords: "",
    aliases: ["HTN"],
    excerpt: [],
    summary: [["Management", ["- Start ACE inhibitor for hypertension"]]],
    repoPath: "clinical/condition/cardio/Hypertension.md",
    outcome: null,
    outcomeAt: null,
    flag: null,
    uncertainties: [],
    body: "## Presentation\n- Raised BP\n## Management\n- Hypertension management with ACE inhibitor\n",
    live: true,
    noteType: "condition",
    folderSpecialty: "cardio",
    sha: "abc",
    bodyLoaded: true,
    vault: true,
    ...overrides,
  } as DisplayNote;
}

describe("searchNote snippet split", () => {
  test("score-only result matches full result apart from snippets", () => {
    const n = note({});
    const full = searchNote(n, "hypertension management");
    const scored = searchNote(n, "hypertension management", {
      snippets: false,
    });
    expect(full).not.toBeNull();
    expect(scored?.score).toBe(full?.score);
    expect(scored?.matchedSummary).toBe(full?.matchedSummary);
    expect(scored?.matchedOriginal).toBe(full?.matchedOriginal);
    expect(scored?.snippets).toEqual([]);
    expect(searchSnippets(n, "hypertension management")).toEqual(
      full?.snippets ?? [],
    );
    expect(full?.snippets.length).toBeGreaterThan(0);
  });

  test("alias search still hits after an alias-only change", () => {
    const before = note({ aliases: ["HTN"] });
    expect(searchNote(before, "htn")).not.toBeNull();
    const after = note({ aliases: ["raised bp"] });
    expect(searchNote(after, "htn")).toBeNull();
    expect(searchNote(after, "raised bp")).not.toBeNull();
  });
});

describe("bodyStats cache", () => {
  test("recomputes when the body text changes", () => {
    const short = note({ body: "## Management\n- one line\n" });
    expect(bodyStats(short).lines).toBe(2);
    const longer = note({
      body: "## Management\n- one\n- two\n- three\n",
    });
    expect(bodyStats(longer).lines).toBe(4);
    expect(bodyStats(short).lines).toBe(2);
  });
});
