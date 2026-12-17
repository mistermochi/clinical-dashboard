/* Files Phase 5: bulk compose/collisions, drag validity, range
 * select, keyboard navigation, Review grouping/net effect, and
 * committed-overlay clearing for composed bulk batches.
 * Run: bun test bulk.test.ts */
import { describe, expect, test } from "bun:test";
import {
  composeBulkMove,
  composeBulkPin,
  composeBulkTrash,
  groupOpsByType,
  keyboardMove,
  netEffect,
  normalizeSelection,
  reviewConflicts,
  selectRange,
  validateDrop,
  type KeyRow,
} from "./bulk";
import {
  applyStagedOps,
  buildTreeEntries,
  type StagedOp,
} from "./ops";
import { committedMerged } from "./staged";
import { type RepoFile } from "./tree";

const f = (path: string): RepoFile => ({ path, sha: `sha-${path}`, size: 100 });
const BASE: RepoFile[] = [
  f("clinical/condition/endo/Hypothyroidism.md"),
  f("clinical/condition/endo/Graves disease.md"),
  f("clinical/condition/derm/Acne.md"),
  f("clinical/condition/derm/Hypothyroidism.md"),
  f("clinical/presentation/Chest pain.md"),
  f("assets/image_1.png"),
  f("system/Config.md"),
  f("empty/.gitkeep"),
  f("README.md"),
];
const file = (path: string) => ({ path, folder: false });
const folder = (path: string) => ({ path, folder: true });

describe("normalizeSelection", () => {
  test("dedupes and drops descendants of selected folders", () => {
    const { items, dropped } = normalizeSelection([
      folder("clinical/condition/endo"),
      file("clinical/condition/endo/Hypothyroidism.md"),
      file("README.md"),
      file("README.md"),
      folder("clinical/condition/endo/sub"),
    ]);
    expect(items.map((i) => i.path)).toEqual([
      "clinical/condition/endo",
      "README.md",
    ]);
    expect(dropped).toHaveLength(3);
    expect(dropped[0]?.reason).toContain("already inside selected folder");
    expect(dropped[1]?.reason).toBe("selected twice");
  });
});

describe("composeBulkMove", () => {
  test("moves several files + a folder as composed ops, overlay applies", () => {
    const compose = composeBulkMove(
      BASE,
      [
        file("clinical/condition/derm/Acne.md"),
        file("README.md"),
        folder("empty"),
      ],
      "clinical/presentation",
    );
    expect(compose.skipped).toEqual([]);
    expect(compose.ops).toHaveLength(3);
    expect(compose.fileCount).toBe(2); // empty folder's .gitkeep excluded
    const overlay = applyStagedOps(BASE, compose.ops).map((x) => x.path);
    expect(overlay).toContain("clinical/presentation/Acne.md");
    expect(overlay).toContain("clinical/presentation/README.md");
    expect(overlay).toContain("clinical/presentation/empty/.gitkeep");
    const entries = buildTreeEntries(BASE, compose.ops);
    expect(entries.filter((e) => e.fromPath)).toHaveLength(3);
  });

  test("collisions skip per item: existing dest, same basename twice, case clash", () => {
    const compose = composeBulkMove(
      BASE,
      [
        file("clinical/condition/endo/Hypothyroidism.md"),
        file("clinical/condition/derm/Hypothyroidism.md"),
        file("clinical/condition/derm/Acne.md"),
      ],
      "clinical/presentation",
    );
    // First Hypothyroidism lands; the second collides with it.
    expect(compose.ops).toHaveLength(2);
    expect(compose.skipped).toHaveLength(1);
    expect(compose.skipped[0]?.path).toBe(
      "clinical/condition/derm/Hypothyroidism.md",
    );
    expect(compose.skipped[0]?.reason).toContain("already exists");

    const existing = composeBulkMove(
      BASE,
      [file("clinical/presentation/Chest pain.md")],
      "clinical/condition/endo",
    );
    expect(existing.ops).toHaveLength(1); // no Chest pain in endo

    const caseClash = composeBulkMove(
      [...BASE, f("clinical/presentation/acne.md")],
      [file("clinical/condition/derm/Acne.md")],
      "clinical/presentation",
    );
    expect(caseClash.ops).toHaveLength(0);
    expect(caseClash.skipped[0]?.reason).toContain("clashes with");
  });

  test("same-folder no-op, missing and protected named", () => {
    const compose = composeBulkMove(
      BASE,
      [
        file("clinical/condition/derm/Acne.md"), // already in derm
        file("gone/Missing.md"),
        file("system/Config.md"), // protected: moves, but ack needed
      ],
      "clinical/condition/derm",
    );
    expect(compose.ops).toHaveLength(1);
    expect(compose.needsProtectedAck).toBe(true);
    const reasons = compose.skipped.map((s) => s.reason).join(" | ");
    expect(reasons).toContain("already in that folder");
    expect(reasons).toContain("no longer in the tree");
    // Own descendant (folder claim in normalizeSelection aside).
    const descendant = composeBulkMove(
      BASE,
      [folder("clinical")],
      "clinical/condition/derm",
    );
    expect(descendant.ops).toHaveLength(0);
    expect(descendant.skipped[0]?.reason).toContain("own subfolder");
  });

  test("moving to vault root works; folder into itself refused", () => {
    const root = composeBulkMove(
      BASE,
      [file("clinical/presentation/Chest pain.md")],
      "",
    );
    expect(root.ops[0]).toMatchObject({ kind: "move", to: "Chest pain.md" });
    const self = composeBulkMove(BASE, [folder("clinical")], "clinical");
    expect(self.ops).toHaveLength(0);
    expect(self.skipped[0]?.reason).toContain("folder itself");
  });
});

describe("composeBulkTrash", () => {
  test("trashes several items, destinations uniquify against existing trash", () => {
    const withTrash = [
      ...BASE,
      f(".trash/2026-12-16/README.md"),
    ];
    const compose = composeBulkTrash(
      withTrash,
      [file("README.md"), folder("clinical/condition/derm")],
      "2026-12-16",
    );
    expect(compose.skipped).toEqual([]);
    expect(compose.ops).toHaveLength(2);
    expect(compose.ops[0]).toMatchObject({
      kind: "trash",
      to: ".trash/2026-12-16/README (2).md",
    });
    expect(compose.fileCount).toBe(3);
    const overlay = applyStagedOps(withTrash, compose.ops).map((x) => x.path);
    expect(overlay).not.toContain("README.md");
    expect(overlay).toContain(
      ".trash/2026-12-16/clinical/condition/derm/Acne.md",
    );
  });

  test("protected needs ack; .trash itself blocked; strip mode carried", () => {
    const compose = composeBulkTrash(
      BASE,
      [file("system/Config.md"), file(".trash/2026-12-01/Old.md")],
      "2026-12-16",
      "strip",
    );
    expect(compose.ops).toHaveLength(1);
    expect(compose.ops[0]).toMatchObject({ linkMode: "strip" });
    expect(compose.needsProtectedAck).toBe(true);
    expect(compose.skipped[0]?.reason).toContain("cannot be deleted");
  });
});

describe("composeBulkPin", () => {
  test("pins files and folders, already-pinned reported", () => {
    const { add, skipped } = composeBulkPin(
      ["README.md"],
      [file("README.md"), folder("clinical"), file("assets/image_1.png")],
    );
    expect(add).toEqual(["clinical", "assets/image_1.png"]);
    expect(skipped[0]?.reason).toBe("already pinned");
  });
});

describe("validateDrop (drag validity)", () => {
  test("valid folder drop, partial drop still ok", () => {
    const verdict = validateDrop(
      BASE,
      [
        file("clinical/condition/derm/Acne.md"),
        file("clinical/presentation/Chest pain.md"), // already there
      ],
      "clinical/presentation",
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.compose.ops).toHaveLength(1);
    expect(verdict.compose.skipped).toHaveLength(1);
  });

  test("invalid targets named: same folder, own descendant, collision", () => {
    const same = validateDrop(
      BASE,
      [file("clinical/condition/derm/Acne.md")],
      "clinical/condition/derm",
    );
    expect(same.ok).toBe(false);
    expect(same.reason).toContain("already in that folder");

    const descendant = validateDrop(BASE, [folder("clinical")], "clinical/condition");
    expect(descendant.ok).toBe(false);
    expect(descendant.reason).toContain("own subfolder");

    const collision = validateDrop(
      BASE,
      [file("clinical/condition/derm/Hypothyroidism.md")],
      "clinical/condition/endo",
    );
    expect(collision.ok).toBe(false);
    expect(collision.reason).toContain("already exists");
  });

  test("dragging a multi-selection composes all movable items", () => {
    const verdict = validateDrop(
      BASE,
      [
        file("clinical/condition/endo/Hypothyroidism.md"),
        file("clinical/condition/endo/Graves disease.md"),
        folder("assets"),
      ],
      "clinical/presentation",
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.compose.ops).toHaveLength(3);
  });
});

describe("selectRange (shift-click)", () => {
  const order = ["a", "b", "c", "d", "e"];
  test("unions the anchor..target range either direction", () => {
    expect([...selectRange(order, "b", "d", new Set(["a"]))].sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect([...selectRange(order, "d", "b", new Set())].sort()).toEqual([
      "b",
      "c",
      "d",
    ]);
  });
  test("no anchor selects just the target", () => {
    expect([...selectRange(order, null, "c", new Set(["a"]))].sort()).toEqual([
      "a",
      "c",
    ]);
  });
});

describe("keyboardMove", () => {
  const rows: KeyRow[] = [
    { path: "clinical", folder: true, depth: 0, expanded: true },
    { path: "clinical/condition", folder: true, depth: 1, expanded: false },
    { path: "clinical/presentation", folder: true, depth: 1, expanded: true },
    { path: "clinical/presentation/Chest pain.md", folder: false, depth: 2, expanded: false },
    { path: "README.md", folder: false, depth: 0, expanded: false },
  ];
  test("arrows step, clamp at ends, Home/End", () => {
    expect(keyboardMove(rows, "clinical", "ArrowDown").focus).toBe(
      "clinical/condition",
    );
    expect(keyboardMove(rows, "README.md", "ArrowDown").focus).toBe("README.md");
    expect(keyboardMove(rows, "clinical", "ArrowUp").focus).toBe("clinical");
    expect(keyboardMove(rows, "README.md", "Home").focus).toBe("clinical");
    expect(keyboardMove(rows, "clinical", "End").focus).toBe("README.md");
    expect(keyboardMove(rows, null, "ArrowDown").focus).toBe("clinical");
  });
  test("Right expands collapsed, then steps in; Left collapses, then parent", () => {
    expect(keyboardMove(rows, "clinical/condition", "ArrowRight")).toEqual({
      focus: "clinical/condition",
      expand: "clinical/condition",
    });
    expect(keyboardMove(rows, "clinical/presentation", "ArrowRight").focus).toBe(
      "clinical/presentation/Chest pain.md",
    );
    expect(keyboardMove(rows, "clinical/presentation", "ArrowLeft")).toEqual({
      focus: "clinical/presentation",
      collapse: "clinical/presentation",
    });
    expect(
      keyboardMove(rows, "clinical/presentation/Chest pain.md", "ArrowLeft")
        .focus,
    ).toBe("clinical/presentation");
    expect(keyboardMove(rows, "README.md", "ArrowLeft").focus).toBe("README.md");
  });
});

describe("Review grouping + net effect + conflicts", () => {
  let n = 0;
  const op = (o: Record<string, unknown>): StagedOp =>
    ({ id: `op-${++n}`, ...o }) as StagedOp;

  test("groups by type in fixed order, original indices kept", () => {
    const ops = [
      op({ kind: "trash", from: "a.md", to: ".trash/2026-12-16/a.md", folder: false, linkMode: "leave" }),
      op({ kind: "create-note", path: "b.md", content: "# B" }),
      op({ kind: "move", from: "c.md", to: "d/c.md", folder: false }),
      op({ kind: "move", from: "e.md", to: "d/e.md", folder: false }),
      op({ kind: "rename", from: "f.md", to: "g.md", folder: false }),
    ];
    const groups = groupOpsByType(ops);
    expect(groups.map((g) => g.label)).toEqual([
      "New",
      "Renamed",
      "Moved",
      "Moved to trash",
    ]);
    expect(groups[2]?.items.map((i) => i.index)).toEqual([2, 3]);
  });

  test("net effect counts added/moved/modified/removed", () => {
    const effect = netEffect([
      { path: "new.md", sha: null, content: "# New" },
      { path: "moved.md", sha: "s1", fromPath: "old/moved.md" },
      { path: "edited.md", sha: null, content: "x", overwrite: true },
      { path: "gone.md", sha: null },
      { path: "gone2.md", sha: null },
    ]);
    expect(effect).toMatchObject({ added: 1, moved: 1, modified: 1, removed: 2 });
    expect(effect.summary).toBe("+1 added · →1 moved · ~1 modified · −2 removed");
    expect(netEffect([]).summary).toBe("No net file change");
  });

  test("conflicts name ineffective ops, ack, ambiguous, unscanned", () => {
    const lines = reviewConflicts({
      ineffective: [
        op({ kind: "move", from: "gone.md", to: "x/gone.md", folder: false }),
      ],
      warnings: [
        {
          breaking: 2,
          bare: 2,
          pathForm: 0,
          files: [],
          message: "m",
          requiresAck: true,
        },
        null,
      ],
      ambiguousCount: 1,
      unscannedFiles: 3,
      updateLinks: false,
    });
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("No longer applies");
    expect(lines[1]).toContain("acknowledgement required");
    expect(
      reviewConflicts({
        ineffective: [],
        warnings: [],
        ambiguousCount: 0,
        unscannedFiles: 0,
        updateLinks: true,
      }),
    ).toEqual([]);
  });
});

describe("committed overlay clearing for bulk batches", () => {
  test("bulk move batch clears once merged tree contains destinations", () => {
    const compose = composeBulkMove(
      BASE,
      [
        file("clinical/condition/derm/Acne.md"),
        file("README.md"),
      ],
      "clinical/presentation",
    );
    // Before merge: destinations absent -> overlay stays.
    expect(committedMerged(BASE, compose.ops)).toBe(false);
    // After merge: base tree is the overlay result.
    const merged = applyStagedOps(BASE, compose.ops);
    expect(committedMerged(merged, compose.ops)).toBe(true);
  });

  test("bulk trash batch clears once trash copies land", () => {
    const compose = composeBulkTrash(
      BASE,
      [file("README.md"), folder("assets")],
      "2026-12-16",
    );
    expect(committedMerged(BASE, compose.ops)).toBe(false);
    const merged = applyStagedOps(BASE, compose.ops);
    expect(committedMerged(merged, compose.ops)).toBe(true);
  });
});
