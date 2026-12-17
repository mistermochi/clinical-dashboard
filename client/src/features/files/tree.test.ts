/* Files Phase 1: tree build/sort/filter/reveal/pins.
 * Run: bun test tree.test.ts */
import { describe, expect, test } from "bun:test";
import {
  ancestorPaths,
  buildTree,
  displayName,
  flattenVisible,
  formatSize,
  isHiddenFile,
  pushRecent,
  searchFiles,
  togglePin,
  type RepoFile,
} from "./tree";

const f = (path: string, size = 100): RepoFile => ({ path, sha: `sha-${path}`, size });

const FILES: RepoFile[] = [
  f("clinical/condition/derm/Acne.md"),
  f("clinical/condition/derm/Eczema.md"),
  f("clinical/condition/endo/Hypothyroidism.md"),
  f("clinical/Hypertension management.md"),
  f("assets/image_1.png", 2048),
  f("assets/scan.jpg"),
  f("system/Template note.md"),
  f("README.md"),
  f("notes.txt"),
  f("empty-folder/.gitkeep", 0),
  f(".github/workflows/validate.yml"),
  f(".obsidian/app.json"),
  f("clinical/.hidden.md"),
];

const ASC = { ascending: true, foldersFirst: true };

describe("buildTree", () => {
  test("whole repo: folders first, name sort, counts", () => {
    const tree = buildTree(FILES, ASC);
    expect(tree.map((n) => n.name)).toEqual([
      "assets",
      "clinical",
      "empty-folder",
      "system",
      "notes.txt",
      "README",
    ]);
    const clinical = tree.find((n) => n.name === "clinical");
    expect(clinical?.fileCount).toBe(4);
    expect(clinical?.children.map((n) => n.name)).toEqual([
      "condition",
      "Hypertension management",
    ]);
  });

  test("dot-folders and dot-files hidden; .gitkeep folder kept", () => {
    const tree = buildTree(FILES, ASC);
    const names = JSON.stringify(tree);
    expect(names).not.toContain(".github");
    expect(names).not.toContain(".obsidian");
    expect(names).not.toContain(".gitkeep");
    expect(names).not.toContain(".hidden");
    const empty = tree.find((n) => n.name === "empty-folder");
    expect(empty?.kind).toBe("folder");
    expect(empty?.children).toEqual([]);
    expect(empty?.fileCount).toBe(0);
  });

  test("kinds and display names", () => {
    const tree = buildTree(FILES, ASC);
    const assets = tree.find((n) => n.name === "assets");
    expect(assets?.children.map((n) => [n.name, n.kind])).toEqual([
      ["image_1.png", "image"],
      ["scan.jpg", "image"],
    ]);
    expect(displayName("a/B note.md")).toBe("B note");
    expect(displayName("a/data.csv")).toBe("data.csv");
    expect(isHiddenFile(".trash/2026-12-16/a.md")).toBe(true);
    expect(isHiddenFile("clinical/a.md")).toBe(false);
  });

  test("descending sort and folders-first off", () => {
    const desc = buildTree(FILES, { ascending: false, foldersFirst: true });
    expect(desc.map((n) => n.name)).toEqual([
      "system",
      "empty-folder",
      "clinical",
      "assets",
      "README",
      "notes.txt",
    ]);
    const mixed = buildTree(FILES, { ascending: true, foldersFirst: false });
    expect(mixed.map((n) => n.name)).toEqual([
      "assets",
      "clinical",
      "empty-folder",
      "notes.txt",
      "README",
      "system",
    ]);
  });

  test("numeric-aware name sort", () => {
    const tree = buildTree([f("a/Note 10.md"), f("a/Note 2.md")], ASC);
    expect(tree[0]?.children.map((n) => n.name)).toEqual(["Note 2", "Note 10"]);
  });
});

describe("flattenVisible + reveal", () => {
  test("collapsed subtrees are not materialised", () => {
    const tree = buildTree(FILES, ASC);
    const rows = flattenVisible(tree, new Set(["clinical"]));
    const paths = rows.map((r) => r.node.path);
    expect(paths).toContain("clinical/condition");
    expect(paths).not.toContain("clinical/condition/derm/Acne.md");
    const derm = rows.find((r) => r.node.path === "clinical/condition");
    expect(derm?.depth).toBe(1);
  });

  test("expanding ancestors reveals the file", () => {
    const tree = buildTree(FILES, ASC);
    const target = "clinical/condition/derm/Acne.md";
    expect(ancestorPaths(target)).toEqual([
      "clinical",
      "clinical/condition",
      "clinical/condition/derm",
    ]);
    const rows = flattenVisible(tree, new Set(ancestorPaths(target)));
    const row = rows.find((r) => r.node.path === target);
    expect(row?.depth).toBe(3);
  });
});

describe("searchFiles", () => {
  const aliases = new Map([["clinical/condition/endo/Hypothyroidism.md", ["Underactive thyroid"]]]);

  test("name, path and alias match; hidden excluded", () => {
    expect(searchFiles(FILES, "acne", aliases).map((x) => x.path)).toEqual([
      "clinical/condition/derm/Acne.md",
    ]);
    expect(searchFiles(FILES, "derm", aliases)).toHaveLength(2);
    expect(searchFiles(FILES, "underactive", aliases).map((x) => x.path)).toEqual([
      "clinical/condition/endo/Hypothyroidism.md",
    ]);
    expect(searchFiles(FILES, "validate", aliases)).toEqual([]);
    expect(searchFiles(FILES, "gitkeep", aliases)).toEqual([]);
  });

  test("every term must match; name ranks above path", () => {
    expect(searchFiles(FILES, "clinical acne", aliases)).toHaveLength(1);
    expect(searchFiles(FILES, "clinical zzz", aliases)).toEqual([]);
    const both = searchFiles(
      [f("eczema/Other.md"), f("clinical/Eczema.md")],
      "eczema",
      new Map(),
    );
    expect(both[0]?.path).toBe("clinical/Eczema.md");
  });
});

describe("pins and recent", () => {
  test("togglePin adds to front and removes", () => {
    expect(togglePin([], "a.md")).toEqual(["a.md"]);
    expect(togglePin(["a.md", "b.md"], "a.md")).toEqual(["b.md"]);
    expect(togglePin(["b.md"], "a.md")).toEqual(["a.md", "b.md"]);
  });

  test("pushRecent dedupes, fronts and caps", () => {
    expect(pushRecent(["a", "b"], "b")).toEqual(["b", "a"]);
    let recent: string[] = [];
    for (let i = 0; i < 20; i++) recent = pushRecent(recent, `n${i}`);
    expect(recent).toHaveLength(12);
    expect(recent[0]).toBe("n19");
  });
});

describe("formatSize", () => {
  test("human sizes", () => {
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(2048)).toBe("2.0 KB");
    expect(formatSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
