/* Diff review model (editor Phase 2): exact whole-change diff,
 * summary, frontmatter field diff, word pairing, collapsed context.
 * Run: bun test diff-model.test.ts */
import { buildDiffModel, diffSummaryText } from "./diff-model";
import { describe, expect, test } from "bun:test";

const NOTE = [
  "---",
  "id: hypothyroidism",
  "status: draft",
  "review_due: 2027-01-04",
  "aliases:",
  "  - Underactive thyroid",
  "custom_field: keep me",
  "---",
  "",
  "## Presentation",
  "",
  "- Fatigue",
  "\t- Worse in morning",
  "- Weight gain",
  "",
  "## Plan",
  "",
  "- Start levothyroxine 25 mcg",
  "- Recheck TSH in 6 weeks",
  "",
].join("\n");

describe("whole-change diff", () => {
  test("no change", () => {
    const model = buildDiffModel(NOTE, NOTE);
    expect(model.changed).toBe(false);
    expect(model.addedLines).toBe(0);
    expect(model.removedLines).toBe(0);
    expect(model.items).toEqual([]);
    expect(diffSummaryText(model)).toBe("No changes");
  });

  test("one line edited: counts, section, word highlight", () => {
    const after = NOTE.replace(
      "Start levothyroxine 25 mcg",
      "Start levothyroxine 50 mcg",
    );
    const model = buildDiffModel(NOTE, after);
    expect(model.changed).toBe(true);
    expect(model.addedLines).toBe(1);
    expect(model.removedLines).toBe(1);
    expect(model.sections).toEqual(["Plan"]);
    const rows = model.items.flatMap((item) =>
      item.kind === "row" ? [item.row] : [],
    );
    const removed = rows.find((row) => row.kind === "remove");
    const added = rows.find((row) => row.kind === "add");
    expect(removed?.text).toContain("25 mcg");
    expect(added?.text).toContain("50 mcg");
    // Word highlight marks only the changed dose.
    expect(
      removed?.segments?.filter((s) => s.changed).map((s) => s.text.trim()),
    ).toEqual(["25"]);
    expect(
      added?.segments?.filter((s) => s.changed).map((s) => s.text.trim()),
    ).toEqual(["50"]);
    // Line numbers are file line numbers (frontmatter included).
    expect(removed?.oldLine).toBe(18);
    expect(added?.newLine).toBe(18);
  });

  test("tab-indented lines stay exact", () => {
    const after = NOTE.replace("\t- Worse in morning", "\t- Worse at night");
    const model = buildDiffModel(NOTE, after);
    const rows = model.items.flatMap((item) =>
      item.kind === "row" ? [item.row] : [],
    );
    expect(rows.find((row) => row.kind === "remove")?.text).toBe(
      "\t- Worse in morning",
    );
    expect(model.sections).toEqual(["Presentation"]);
  });

  test("sections across the note, opening included", () => {
    const before = "Intro line.\n\n## A\n\n- one\n\n## B\n\n- two\n";
    const after = "Intro edited.\n\n## A\n\n- one\n\n## B\n\n- 2\n";
    const model = buildDiffModel(before, after);
    expect(model.sections).toEqual(["Opening", "B"]);
    expect(diffSummaryText(model)).toContain("2 sections changed");
    expect(diffSummaryText(model)).toContain("+2 −2 lines");
  });

  test("unchanged context collapses into an expandable gap", () => {
    const lines = Array.from({ length: 30 }, (_, n) => `line ${n + 1}`);
    const before = lines.join("\n") + "\n";
    const after = before.replace("line 15", "line fifteen");
    const model = buildDiffModel(before, after);
    const gaps = model.items.filter((item) => item.kind === "gap");
    expect(gaps.length).toBe(2);
    const hidden = gaps.reduce(
      (sum, gap) => sum + (gap.kind === "gap" ? gap.rows.length : 0),
      0,
    );
    // 30 lines: 1 changed + 3 context each side shown, rest hidden.
    expect(hidden).toBe(23);
    const splitGaps = model.splitItems.filter((item) => item.gapRows);
    expect(splitGaps.length).toBe(2);
  });

  test("split items align paired lines and pad unpaired", () => {
    const before = "## Plan\n\n- old dose\n- remove me\n";
    const after = "## Plan\n\n- new dose\n- added line\n- another\n";
    const model = buildDiffModel(before, after);
    const changed = model.splitItems.filter(
      (item) => item.left?.kind !== "context" || item.right?.kind !== "context",
    );
    expect(changed.some((item) => item.left && item.right)).toBe(true);
    expect(changed.some((item) => !item.left && item.right)).toBe(true);
  });

  test("CRLF normalises, content does not", () => {
    const model = buildDiffModel("a\r\nb\r\n", "a\nb\n");
    expect(model.changed).toBe(false);
  });
});

describe("frontmatter field diff", () => {
  test("changed, added and list fields listed old to new", () => {
    const after = NOTE.replace("status: draft", "status: active")
      .replace("review_due: 2027-01-04", "review_due: 2027-07-04")
      .replace(
        "  - Underactive thyroid",
        "  - Underactive thyroid\n  - Myxoedema",
      )
      .replace("custom_field: keep me", "custom_field: keep me\ndepth: core");
    const model = buildDiffModel(NOTE, after);
    expect(model.frontmatter.malformed).toBeNull();
    expect(model.frontmatter.changes).toEqual([
      { key: "status", from: "draft", to: "active" },
      { key: "review_due", from: "2027-01-04", to: "2027-07-04" },
      {
        key: "aliases",
        from: "Underactive thyroid",
        to: "Underactive thyroid; Myxoedema",
      },
      { key: "depth", from: null, to: "core" },
    ]);
    // Body untouched: no line diff, summary names properties.
    expect(model.addedLines).toBe(0);
    expect(diffSummaryText(model)).toContain("4 properties changed");
  });

  test("frontmatter gained and removed", () => {
    const body = "## Plan\n\n- one\n";
    const withFm = `---\nstatus: active\n---\n\n${body}`;
    expect(buildDiffModel(body, withFm).frontmatter.changes).toEqual([
      { key: "status", from: null, to: "active" },
    ]);
    expect(buildDiffModel(withFm, body).frontmatter.changes).toEqual([
      { key: "status", from: "active", to: null },
    ]);
  });

  test("malformed frontmatter is named and kept raw in the diff", () => {
    const before = "---\nstatus: draft\nthis is not a field\n---\n\nBody.\n";
    const after = before.replace("draft", "active");
    const model = buildDiffModel(before, after);
    expect(model.frontmatter.malformed).toContain("not a field");
    expect(model.frontmatter.beforeRaw).toContain("this is not a field");
    const rows = model.items.flatMap((item) =>
      item.kind === "row" ? [item.row] : [],
    );
    expect(rows.some((row) => row.text === "status: active")).toBe(true);
  });

  test("unclosed frontmatter is named", () => {
    const model = buildDiffModel("---\nstatus: draft\n\nBody.\n", "Body.\n");
    expect(model.frontmatter.malformed).toContain("no closing");
  });

  test("body-only text has no frontmatter section", () => {
    const model = buildDiffModel("## A\n\n- one\n", "## A\n\n- two\n");
    expect(model.frontmatter.present).toBe(false);
    expect(model.frontmatter.changes).toEqual([]);
  });
});
