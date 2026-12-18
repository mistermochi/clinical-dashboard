/* Properties form model (Phase 6): surgical field edits preserve
 * comments/order/unknown fields, untouched frontmatter is identical,
 * invalid YAML is named, malformed falls back raw-only, schema-less
 * pilot addition is explicit. */
import { describe, expect, test } from "bun:test";
import {
  applyOverridesToInner,
  composeNote,
  getField,
  pilotPropertiesInner,
  propertyOverridesBetween,
  setListProperty,
  setScalarProperty,
  splitFrontmatter,
  validateFrontmatterInner,
} from "./properties";

const INNER = [
  "# pilot schema",
  "id: hypothyroidism",
  "specialty: endo",
  "depth: core",
  "volatility: medium",
  "status: to-review # check with registrar",
  "",
  "aliases:",
  "  - Underactive thyroid",
  "evidence_sources: []",
  "review_due: 2027-01-04",
  "custom_field: keep me",
  "nested:",
  "  inner: value",
].join("\n");

describe("preservation", () => {
  test("untouched frontmatter round-trips byte-identical", () => {
    const raw = `---\n${INNER}\n---\n\nBody.\n`;
    const split = splitFrontmatter(raw);
    expect(split.malformed).toBeNull();
    expect(split.inner).toBe(INNER);
    expect(composeNote(split.inner, "Body.\n")).toBe(raw);
    expect(propertyOverridesBetween(INNER, INNER)).toBeNull();
  });

  test("scalar edit changes only that line, comment kept", () => {
    const next = setScalarProperty(INNER, "status", "active");
    const before = INNER.split("\n");
    const after = next.split("\n");
    expect(after.length).toBe(before.length);
    const diff = before.filter((line, i) => line !== after[i]);
    expect(diff).toEqual(["status: to-review # check with registrar"]);
    expect(next).toContain("status: active # check with registrar");
    expect(next).toContain("custom_field: keep me");
    expect(next).toContain("# pilot schema");
    expect(propertyOverridesBetween(INNER, next)).toEqual({
      status: ["status: active # check with registrar"],
    });
  });

  test("unknown fields and order survive list edits", () => {
    const next = setListProperty(INNER, "aliases", [
      "Underactive thyroid",
      "Myxoedema",
    ]);
    expect(next.indexOf("custom_field")).toBeGreaterThan(
      next.indexOf("review_due"),
    );
    expect(next).toContain("nested:\n  inner: value");
    expect(getField(next, "aliases")?.list).toEqual([
      "Underactive thyroid",
      "Myxoedema",
    ]);
  });

  test("inline list style is preserved", () => {
    const next = setListProperty(INNER, "evidence_sources", [
      "ATA 2014 doi:10.1089/thy.2014.0028",
    ]);
    expect(next).toContain(
      'evidence_sources: ["ATA 2014 doi:10.1089/thy.2014.0028"]',
    );
  });

  test("clearing a scalar removes only its field", () => {
    const next = setScalarProperty(INNER, "review_due", null);
    expect(next).not.toContain("review_due");
    expect(propertyOverridesBetween(INNER, next)).toEqual({
      review_due: null,
    });
  });

  test("new field appends without reordering existing fields", () => {
    const next = setScalarProperty(INNER, "type", "condition");
    expect(next.startsWith("# pilot schema\nid:")).toBe(true);
    expect(next.endsWith("type: condition")).toBe(true);
  });

  test("quoted scalar keeps quoting; dates stay bare", () => {
    const inner = 'status: "to-review"\nreview_due: 2027-01-04';
    expect(setScalarProperty(inner, "status", "active")).toContain(
      'status: "active"',
    );
    expect(setScalarProperty(inner, "review_due", "2027-07-01")).toContain(
      "review_due: 2027-07-01",
    );
  });

  test("overrides rebase onto a different snapshot inner", () => {
    const edited = setScalarProperty(INNER, "volatility", "high");
    const overrides = propertyOverridesBetween(INNER, edited);
    const snapshot = "volatility: low\nstatus: active\nextra: theirs";
    const rebased = applyOverridesToInner(snapshot, overrides ?? {});
    expect(rebased).toBe("volatility: high\nstatus: active\nextra: theirs");
  });
});

describe("validation", () => {
  test("invalid YAML is named with its line", () => {
    expect(validateFrontmatterInner("status active")).toContain(
      "not a field",
    );
    expect(validateFrontmatterInner("status: active\nstatus: draft")).toContain(
      'repeats the field "status"',
    );
    expect(validateFrontmatterInner("tags: [a, b")).toContain("unclosed [");
    expect(validateFrontmatterInner('status: "active')).toContain(
      "unclosed quote",
    );
    expect(validateFrontmatterInner("status:active")).toContain(
      "space after the colon",
    );
    expect(validateFrontmatterInner("\tstatus: active")).toContain("tab");
    expect(validateFrontmatterInner("status: active: draft")).toContain(
      'second ": "',
    );
    expect(validateFrontmatterInner("tags: [a, b]]")).toContain("stray");
    expect(validateFrontmatterInner("x: {a: b}}")).toContain("stray");
    expect(
      validateFrontmatterInner('title: "Review: part 1"\nurl: https://x.y'),
    ).toBeNull();
    expect(validateFrontmatterInner("- orphan")).toContain(
      "before any field",
    );
  });

  test("valid shapes pass: nested, flow, comments, blanks", () => {
    expect(validateFrontmatterInner(INNER)).toBeNull();
    expect(
      validateFrontmatterInner("tags: [endo, thyroid]\n# note\n\nx: 1"),
    ).toBeNull();
  });

  test("invalid edited YAML yields no overrides (commit blocked)", () => {
    expect(propertyOverridesBetween(INNER, "status active")).toBeNull();
  });
});

describe("malformed and schema-less", () => {
  test("malformed existing frontmatter is named, raw kept", () => {
    const split = splitFrontmatter(
      "---\nthis is not a field\nstatus: active\n---\n\nBody\n",
    );
    expect(split.malformed).toContain("not a field");
    expect(split.inner).toContain("this is not a field");
    expect(propertyOverridesBetween(split.inner, "status: active")).toBeNull();
  });

  test("unclosed frontmatter is named", () => {
    expect(splitFrontmatter("---\nstatus: active\nBody\n").malformed).toContain(
      "no closing",
    );
  });

  test("schema-less note: no frontmatter, pilot add is explicit", () => {
    const split = splitFrontmatter("Body only.\n");
    expect(split.present).toBe(false);
    expect(split.inner).toBeNull();
    const pilot = pilotPropertiesInner({
      id: "new-note",
      type: "condition",
      specialty: "endo",
    });
    expect(validateFrontmatterInner(pilot)).toBeNull();
    expect(getField(pilot, "status")?.scalar).toBe("to-review");
    const overrides = propertyOverridesBetween(null, pilot);
    expect(Object.keys(overrides ?? {})).toContain("status");
    expect(composeNote(pilot, "Body only.\n")).toStartWith(
      "---\nid: new-note\n",
    );
  });

  test("list add/remove round-trips through overrides", () => {
    const added = setListProperty(INNER, "tags", ["thyroid"]);
    expect(getField(added, "tags")?.list).toEqual(["thyroid"]);
    const removed = setListProperty(added, "tags", []);
    expect(removed).toContain("tags: []");
    expect(propertyOverridesBetween(INNER, removed)).toEqual({
      tags: ["tags: []"],
    });
  });
});

describe("tab-indented frontmatter", () => {
  test("composeNote detabs frontmatter lists, body untouched", () => {
    const note = composeNote(
      "type: condition\nstatus: to-review\naliases:\n\t- GERD",
      "\t- body item\n",
    );
    const split = splitFrontmatter(note);
    expect(split.malformed).toBeNull();
    expect(getField(split.inner, "aliases")?.list).toEqual(["GERD"]);
    expect(note).toContain("\n\t- body item");
  });
});
