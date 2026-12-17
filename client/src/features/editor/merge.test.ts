/* Three-way merge (editor Phase 4): clean disjoint merge, same-line
 * conflict, keep-both, frontmatter field conflict, identical changes,
 * delete-vs-edit, merged re-diff gate, staged main+PR merge.
 * Run: bun test merge.test.ts */
import {
  type MergeContext,
  applyFrontmatterOverrides,
  frontmatterOverridesFor,
  mergeStages,
  planThreeWayMerge,
  resolveMerge,
  verifyCleanMerge,
} from "./merge";
import { describe, expect, test } from "bun:test";

const labels = { mineLabel: "Your version", theirsLabel: "Newer version" };

describe("body merge", () => {
  test("clean merge of disjoint edits, tabs preserved", () => {
    const base = "## Plan\n\n- Start 25 mcg\n\t- Recheck TSH\n\n## Notes\n\n- Review in spring\n";
    const mine = base.replace("Start 25 mcg", "Start 50 mcg");
    const theirs = base.replace("Review in spring", "Review in autumn");
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.clean).toBe(true);
    expect(plan.conflicts).toEqual([]);
    expect(plan.mergedText).toContain("Start 50 mcg");
    expect(plan.mergedText).toContain("\t- Recheck TSH");
    expect(plan.mergedText).toContain("Review in autumn");
  });

  test("same-line conflict needs an explicit choice", () => {
    const base = "## Plan\n\n- Start 25 mcg\n- Recheck TSH\n";
    const mine = base.replace("25 mcg", "50 mcg");
    const theirs = base.replace("25 mcg", "75 mcg");
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.clean).toBe(false);
    expect(plan.mergedText).toBeNull();
    expect(plan.conflicts).toHaveLength(1);
    const conflict = plan.conflicts[0];
    expect(conflict?.kind).toBe("body");
    expect(conflict?.mine).toEqual(["- Start 50 mcg"]);
    expect(conflict?.theirs).toEqual(["- Start 75 mcg"]);
    expect(conflict?.contextBefore).toContain("## Plan");
    expect(conflict?.contextAfter).toContain("- Recheck TSH");
    // No choice, no resolution — never silently pick a side.
    expect(resolveMerge(plan, {})).toBeNull();
    expect(resolveMerge(plan, { [conflict?.id ?? ""]: "mine" })).toContain(
      "50 mcg",
    );
    expect(resolveMerge(plan, { [conflict?.id ?? ""]: "theirs" })).toContain(
      "75 mcg",
    );
  });

  test("keep both keeps mine then theirs", () => {
    const base = "## Plan\n\n- Start 25 mcg\n";
    const mine = "## Plan\n\n- Start 50 mcg\n- Counsel on timing\n";
    const theirs = "## Plan\n\n- Start 75 mcg\n";
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.conflicts).toHaveLength(1);
    const resolved = resolveMerge(plan, {
      [plan.conflicts[0]?.id ?? ""]: "both",
    });
    expect(resolved).toContain("- Start 50 mcg\n- Counsel on timing\n- Start 75 mcg");
  });

  test("identical changes on both sides merge cleanly", () => {
    const base = "## Plan\n\n- Start 25 mcg\n";
    const changed = "## Plan\n\n- Start 50 mcg\n";
    const plan = planThreeWayMerge({
      base,
      mine: changed,
      theirs: changed,
      ...labels,
    });
    expect(plan.clean).toBe(true);
    expect(plan.mergedText).toBe(changed);
  });

  test("delete vs edit is a conflict, not a silent deletion", () => {
    const base = "## Plan\n\n- Start 25 mcg\n- Old advice\n- Recheck TSH\n";
    const mine = "## Plan\n\n- Start 25 mcg\n- Recheck TSH\n";
    const theirs = base.replace("Old advice", "Updated advice");
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.clean).toBe(false);
    expect(plan.conflicts).toHaveLength(1);
    const conflict = plan.conflicts[0];
    expect(conflict?.mine).toEqual([]);
    expect(conflict?.theirs).toEqual(["- Updated advice"]);
    const kept = resolveMerge(plan, { [conflict?.id ?? ""]: "theirs" });
    expect(kept).toContain("Updated advice");
    const deleted = resolveMerge(plan, { [conflict?.id ?? ""]: "mine" });
    expect(deleted).not.toContain("advice");
    expect(deleted).toContain("Recheck TSH");
  });

  test("merged re-diff gate rejects a merge that dropped a side", () => {
    const base = "A\nB\nC\n";
    const mine = "A mine\nB\nC\n";
    const theirs = "A\nB\nC theirs\n";
    const good = "A mine\nB\nC theirs\n";
    expect(verifyCleanMerge({ base, mine, theirs, ...labels }, good)).toBe(
      true,
    );
    // Dropping either side's change fails the gate.
    expect(verifyCleanMerge({ base, mine, theirs, ...labels }, theirs)).toBe(
      false,
    );
    expect(verifyCleanMerge({ base, mine, theirs, ...labels }, mine)).toBe(
      false,
    );
    // Inventing a change fails too.
    expect(
      verifyCleanMerge(
        { base, mine, theirs, ...labels },
        "A mine\nB invented\nC theirs\n",
      ),
    ).toBe(false);
    // A conflicting merge is never clean, whatever text is offered.
    expect(
      verifyCleanMerge(
        { base, mine: "A mine\nB\nC\n", theirs: "A theirs\nB\nC\n", ...labels },
        "A mine\nB\nC\n",
      ),
    ).toBe(false);
  });
});

describe("frontmatter merge", () => {
  const base = [
    "---",
    "id: hypothyroidism",
    "status: draft",
    "review_due: 2027-01-04",
    "evidence_sources:",
    "  - RACGP guideline",
    "custom_field: keep me",
    "---",
    "",
    "## Plan",
    "",
    "- Start 25 mcg",
    "",
  ].join("\n");

  test("field changed by one side only merges cleanly, unknown fields kept", () => {
    const mine = base.replace("review_due: 2027-01-04", "review_due: 2027-12-16");
    const theirs = base.replace("status: draft", "status: active");
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.clean).toBe(true);
    expect(plan.mergedText).toContain("status: active");
    expect(plan.mergedText).toContain("review_due: 2027-12-16");
    expect(plan.mergedText).toContain("custom_field: keep me");
  });

  test("frontmatter field conflict is a Mine/Theirs choice, no keep-both", () => {
    const mine = base.replace("status: draft", "status: active");
    const theirs = base.replace("status: draft", "status: archived");
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.clean).toBe(false);
    expect(plan.conflicts).toHaveLength(1);
    const conflict = plan.conflicts[0];
    expect(conflict?.kind).toBe("frontmatter");
    expect(conflict?.field).toBe("status");
    expect(conflict?.mineDisplay).toBe("active");
    expect(conflict?.theirsDisplay).toBe("archived");
    expect(conflict?.baseDisplay).toBe("draft");
    expect(conflict?.allowBoth).toBe(false);
    expect(resolveMerge(plan, { [conflict?.id ?? ""]: "both" })).toBeNull();
    expect(
      resolveMerge(plan, { [conflict?.id ?? ""]: "theirs" }),
    ).toContain("status: archived");
    expect(resolveMerge(plan, { [conflict?.id ?? ""]: "mine" })).toContain(
      "status: active",
    );
  });

  test("evidence_sources additions from both sides combine", () => {
    const mine = base.replace(
      "  - RACGP guideline",
      "  - RACGP guideline\n  - ESC guideline doi:10.1/esc",
    );
    const theirs = base.replace(
      "  - RACGP guideline",
      "  - RACGP guideline\n  - NICE guideline",
    );
    const plan = planThreeWayMerge({ base, mine, theirs, ...labels });
    expect(plan.clean).toBe(true);
    expect(plan.mergedText).toContain("RACGP guideline");
    expect(plan.mergedText).toContain("ESC guideline");
    expect(plan.mergedText).toContain("NICE guideline");
  });

  test("malformed frontmatter falls back to raw region conflicts", () => {
    const broken = "---\nstatus: draft\nstatus: active\n---\n\nBody line\n";
    const mine = broken.replace("Body line", "Body mine");
    const theirs = broken.replace("Body line", "Body theirs");
    const plan = planThreeWayMerge({
      base: broken,
      mine,
      theirs,
      ...labels,
    });
    expect(plan.structured).toBe(false);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]?.kind).toBe("body");
  });

  test("overrides reproduce the resolved properties on theirs", () => {
    const resolved = base
      .replace("status: draft", "status: archived")
      .replace("custom_field: keep me", "custom_field: changed");
    const overrides = frontmatterOverridesFor(resolved, base);
    expect(overrides.status).toEqual(["status: archived"]);
    expect(overrides.custom_field).toEqual(["custom_field: changed"]);
    const rebuilt = applyFrontmatterOverrides(
      base.replace("status: draft", "status: active"),
      overrides,
    );
    expect(rebuilt).toContain("status: archived");
    expect(rebuilt).toContain("custom_field: changed");
    expect(rebuilt).toContain("review_due: 2027-01-04");
  });
});

describe("staged merge (main + PR branch both moved)", () => {
  const context: MergeContext = {
    baseRaw: "## Plan\n\n- Start 25 mcg\n- PR line\n\n## Notes\n\n- Review in spring\n",
    mineRaw: "## Plan\n\n- Start 50 mcg\n- PR line\n\n## Notes\n\n- Review in spring\n",
    mainRaw: "## Plan\n\n- Start 25 mcg\n\n## Notes\n\n- Review in autumn\n",
    branchRaw:
      "## Plan\n\n- Start 25 mcg\n- PR line\n- Branch line\n\n## Notes\n\n- Review in spring\n",
    ancestorRaw: "## Plan\n\n- Start 25 mcg\n\n## Notes\n\n- Review in spring\n",
    bodyOnly: true,
    editingBranch: true,
    mainChanged: true,
    branchChanged: true,
    branch: "panel/edit-x-2026-12-16",
    prNumber: 7,
    prUrl: "https://github.com/x/pull/7",
    snapshot: {
      baseCommitSha: "main222",
      blobSha: "branch-blob",
      mainBlobSha: "main-blob",
      branch: "panel/edit-x-2026-12-16",
    },
  };

  test("newer versions combine against the ancestor first", () => {
    const stages = mergeStages(context, null);
    expect(stages).toHaveLength(1);
    expect(stages[0]?.id).toBe("newer");
    expect(stages[0]?.base).toBe(context.ancestorRaw ?? "");
    expect(stages[0]?.mineLabel).toBe("Main version");
    const first = planThreeWayMerge(stages[0] as never);
    expect(first.clean).toBe(true);
    expect(first.mergedText).toContain("Review in autumn");
    expect(first.mergedText).toContain("PR line");
    expect(first.mergedText).toContain("Branch line");

    const both = mergeStages(context, first.mergedText);
    expect(both).toHaveLength(2);
    const second = planThreeWayMerge(both[1] as never);
    expect(second.clean).toBe(true);
    expect(second.mergedText).toContain("Start 50 mcg");
    expect(second.mergedText).toContain("Review in autumn");
    expect(second.mergedText).toContain("Branch line");
  });

  test("main moved while editing a PR: ancestor base keeps PR changes", () => {
    const stages = mergeStages(
      { ...context, branchChanged: false, branchRaw: context.baseRaw },
      null,
    );
    expect(stages).toHaveLength(1);
    expect(stages[0]?.base).toBe(context.ancestorRaw ?? "");
    const plan = planThreeWayMerge(stages[0] as never);
    expect(plan.clean).toBe(true);
    // PR line survives; the main change is incorporated.
    expect(plan.mergedText).toContain("PR line");
    expect(plan.mergedText).toContain("Review in autumn");
    expect(plan.mergedText).toContain("Start 50 mcg");
    expect(stages[0]?.diffAgainst).toBe(context.baseRaw);
  });
});
