/* Files Phase 2: staged overlay, net tree entries, validation,
 * link warnings, offline payload. Run: bun test ops.test.ts */
import { describe, expect, test } from "bun:test";
import {
  type StagedOp,
  applyStagedOps,
  applyTemplate,
  blankNoteContent,
  buildTreeEntries,
  countInboundLinks,
  duplicateName,
  effectiveOps,
  findTemplateFile,
  folderPaths,
  linkWarningForOp,
  protectedLevel,
  queuedFilesPr,
  remapPath,
  validateName,
} from "./ops";
import { committedMerged } from "./staged";
import {
  getField,
  splitFrontmatter,
} from "../editor/properties";
import { type RepoFile } from "./tree";

const f = (path: string): RepoFile => ({ path, sha: `sha-${path}`, size: 100 });
const BASE: RepoFile[] = [
  f("clinical/condition/endo/Hypothyroidism.md"),
  f("clinical/condition/endo/Graves disease.md"),
  f("clinical/condition/derm/Acne.md"),
  f("assets/image_1.png"),
  f("empty/.gitkeep"),
  f("Template/Condition template.md"),
  f("README.md"),
];
let n = 0;
const op = (o: Record<string, unknown>): StagedOp =>
  ({ id: `op-${++n}`, ...o }) as StagedOp;

describe("staged overlay", () => {
  test("create/rename/move/duplicate overlay immediately with badges", () => {
    const overlay = applyStagedOps(BASE, [
      op({ kind: "create-note", path: "clinical/condition/endo/New note.md", content: "# New" }),
      op({ kind: "create-folder", path: "clinical/condition/cardio" }),
      op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
      op({ kind: "move", from: "README.md", to: "docs/README.md", folder: false }),
      op({ kind: "duplicate", from: "assets/image_1.png", to: "assets/image_1 copy.png" }),
    ]);
    const byPath = new Map(overlay.map((x) => [x.path, x]));
    expect(byPath.get("clinical/condition/endo/New note.md")?.staged).toBe("new");
    expect(byPath.get("clinical/condition/endo/New note.md")?.content).toBe("# New");
    expect(byPath.get("clinical/condition/cardio/.gitkeep")?.staged).toBe("folder");
    expect(byPath.has("clinical/condition/derm/Acne.md")).toBe(false);
    expect(byPath.get("clinical/condition/derm/Acne vulgaris.md")?.staged).toBe("renamed");
    expect(byPath.get("clinical/condition/derm/Acne vulgaris.md")?.sha).toBe(
      "sha-clinical/condition/derm/Acne.md",
    );
    expect(byPath.get("docs/README.md")?.staged).toBe("moved");
    expect(byPath.get("assets/image_1 copy.png")?.staged).toBe("copy");
  });

  test("folder rename rewrites contained paths; create-then-rename follows", () => {
    const overlay = applyStagedOps(BASE, [
      op({ kind: "create-note", path: "clinical/condition/endo/Draft.md", content: "x" }),
      op({ kind: "rename", from: "clinical/condition/endo", to: "clinical/condition/endocrine", folder: true }),
    ]);
    const paths = overlay.map((x) => x.path);
    expect(paths).toContain("clinical/condition/endocrine/Hypothyroidism.md");
    expect(paths).toContain("clinical/condition/endocrine/Draft.md");
    expect(paths.some((p) => p.startsWith("clinical/condition/endo/"))).toBe(false);
  });

  test("undo dependency: ops on a removed create drop out", () => {
    const create = op({ kind: "create-note", path: "a/New.md", content: "x" });
    const rename = op({ kind: "rename", from: "a/New.md", to: "a/Renamed.md", folder: false });
    expect(effectiveOps(BASE, [create, rename])).toHaveLength(2);
    expect(effectiveOps(BASE, [rename])).toHaveLength(0);
  });
});

describe("buildTreeEntries", () => {
  test("rename = add reusing blob SHA + sha:null delete", () => {
    const entries = buildTreeEntries(BASE, [
      op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
    ]);
    expect(entries).toEqual([
      {
        path: "clinical/condition/derm/Acne vulgaris.md",
        sha: "sha-clinical/condition/derm/Acne.md",
        fromPath: "clinical/condition/derm/Acne.md",
      },
      { path: "clinical/condition/derm/Acne.md", sha: null },
    ]);
  });

  test("folder rename expands per contained file", () => {
    const entries = buildTreeEntries(BASE, [
      op({ kind: "rename", from: "clinical/condition/endo", to: "clinical/condition/endocrine", folder: true }),
    ]);
    expect(entries).toHaveLength(4);
    expect(entries.filter((e) => e.sha === null)).toHaveLength(2);
    expect(entries.filter((e) => e.fromPath)).toHaveLength(2);
  });

  test("create note + folder; .gitkeep dropped when a note lands inside", () => {
    const entries = buildTreeEntries(BASE, [
      op({ kind: "create-folder", path: "newfolder" }),
      op({ kind: "create-note", path: "newfolder/Note.md", content: "# N" }),
      op({ kind: "create-note", path: "empty/First.md", content: "# F" }),
    ]);
    expect(entries).toContainEqual({ path: "newfolder/Note.md", sha: null, content: "# N" });
    expect(entries.some((e) => e.path === "newfolder/.gitkeep")).toBe(false);
    // Pre-existing empty folder's .gitkeep is removed by the first file.
    expect(entries).toContainEqual({ path: "empty/.gitkeep", sha: null });
    expect(entries).toContainEqual({ path: "empty/First.md", sha: null, content: "# F" });
  });

  test("empty folder alone keeps .gitkeep; keep-empty source honoured", () => {
    const folderOnly = buildTreeEntries(BASE, [
      op({ kind: "create-folder", path: "kept" }),
    ]);
    expect(folderOnly).toEqual([{ path: "kept/.gitkeep", sha: null, content: "" }]);

    const moveOut = buildTreeEntries(BASE, [
      op({ kind: "move", from: "clinical/condition/derm/Acne.md", to: "clinical/Acne.md", folder: false, keepEmptySource: true }),
    ]);
    expect(moveOut).toContainEqual({
      path: "clinical/condition/derm/.gitkeep",
      sha: null,
      content: "",
    });
    const noKeep = buildTreeEntries(BASE, [
      op({ kind: "move", from: "clinical/condition/derm/Acne.md", to: "clinical/Acne.md", folder: false, keepEmptySource: false }),
    ]);
    expect(noKeep.some((e) => e.path.endsWith(".gitkeep"))).toBe(false);
  });

  test("create-then-rename is one content add; duplicate reuses SHA", () => {
    const entries = buildTreeEntries(BASE, [
      op({ kind: "create-note", path: "a/Draft.md", content: "body" }),
      op({ kind: "rename", from: "a/Draft.md", to: "a/Final.md", folder: false }),
      op({ kind: "duplicate", from: "README.md", to: "README copy.md" }),
    ]);
    expect(entries).toContainEqual({ path: "a/Final.md", sha: null, content: "body" });
    expect(entries.some((e) => e.path === "a/Draft.md")).toBe(false);
    expect(entries).toContainEqual({
      path: "README copy.md",
      sha: "sha-README.md",
      fromPath: "README.md",
    });
  });

  test("rename there and back cancels out", () => {
    const entries = buildTreeEntries(BASE, [
      op({ kind: "rename", from: "README.md", to: "Readme2.md", folder: false }),
      op({ kind: "rename", from: "Readme2.md", to: "README.md", folder: false }),
    ]);
    expect(entries).toEqual([]);
  });
});

describe("validateName", () => {
  const siblings = ["Acne.md", "Eczema.md"];
  test("forbidden, reserved, leading dot, trailing dot/space", () => {
    expect(validateName("a/b").ok).toBe(false);
    expect(validateName("a:b").ok).toBe(false);
    expect(validateName("CON", { extension: ".md" }).ok).toBe(false);
    expect(validateName(".hidden").ok).toBe(false);
    expect(validateName("name.").ok).toBe(false);
    expect(validateName("name ").ok).toBe(false);
    expect(validateName("").ok).toBe(false);
    expect(validateName("Good name", { extension: ".md" }).ok).toBe(true);
  });
  test("case/Unicode sibling collision", () => {
    expect(
      validateName("acne", { siblings, extension: ".md" }).ok,
    ).toBe(false);
    // NFD vs NFC café
    const nfd = "cafe\u0301.md";
    expect(
      validateName("café", { siblings: [nfd], extension: ".md" }).ok,
    ).toBe(false);
    // Renaming to own name (case change) is allowed.
    expect(
      validateName("ACNE", { siblings, extension: ".md", selfName: "Acne.md" }).ok,
    ).toBe(true);
  });
  test("vault-wide basename collision warns, not blocks", () => {
    const check = validateName("Acne", {
      siblings: [],
      extension: ".md",
      allFiles: BASE,
      targetDir: "clinical/condition/endo",
    });
    expect(check.ok).toBe(true);
    expect(check.warnings.join(" ")).toContain("ambiguous");
  });
  test("protected paths", () => {
    expect(protectedLevel(".git/config")).toBe("blocked");
    expect(protectedLevel("system/logs/x.md")).toBe("confirm");
    expect(protectedLevel("Template/Condition.md")).toBe("confirm");
    expect(protectedLevel("assets/image.png")).toBe("confirm");
    expect(protectedLevel("clinical/condition/endo/X.md")).toBeNull();
  });
});

describe("link warnings", () => {
  const bodies = [
    { path: "a.md", text: "See [[Acne]] and [[clinical/condition/derm/Acne|skin]] and ![[image_1.png]]" },
    { path: "b.md", text: "```\n[[Acne]] in code\n```\n[[Acne#Treatment]]" },
  ];
  test("counts bare vs path-form, code masked", () => {
    const links = countInboundLinks(bodies, "clinical/condition/derm/Acne.md");
    expect(links.bare).toBe(2);
    expect(links.pathForm).toBe(1);
    expect(links.files).toEqual(["a.md", "b.md"]);
  });
  test("markdown links count as path-form inbound", () => {
    const links = countInboundLinks(
      [
        {
          path: "clinical/presentation/Rash.md",
          text: "[acne](../condition/derm/Acne.md) [web](https://x.test/Acne.md)",
        },
      ],
      "clinical/condition/derm/Acne.md",
    );
    expect(links.pathForm).toBe(1);
    expect(links.files).toEqual(["clinical/presentation/Rash.md"]);
  });
  test("title rename warns with count; move warns only on path-form", () => {
    const rename = linkWarningForOp(
      op({ kind: "rename", from: "clinical/condition/derm/Acne.md", to: "clinical/condition/derm/Acne vulgaris.md", folder: false }),
      BASE,
      bodies,
    );
    expect(rename?.breaking).toBe(3);
    expect(rename?.message).toContain("will not update links (Update links is off");
    const move = linkWarningForOp(
      op({ kind: "move", from: "clinical/condition/derm/Acne.md", to: "clinical/Acne.md", folder: false }),
      BASE,
      bodies,
    );
    expect(move?.breaking).toBe(1);
    const quietMove = linkWarningForOp(
      op({ kind: "move", from: "README.md", to: "docs/README.md", folder: false }),
      BASE,
      bodies,
    );
    expect(quietMove).toBeNull();
    const asset = linkWarningForOp(
      op({ kind: "rename", from: "assets/image_1.png", to: "assets/acne.png", folder: false }),
      BASE,
      bodies,
    );
    expect(asset?.breaking).toBe(1);
  });
});

describe("templates, duplicate names, folders, remap", () => {
  test("blank note frontmatter by folder", () => {
    const clinical = blankNoteContent("New thing", "clinical/condition/endo");
    expect(clinical).toContain("type: condition");
    expect(clinical).toContain("specialty: endo");
    expect(clinical).toContain("status: to-review");
    expect(blankNoteContent("Loose", "")).toBe("# Loose\n\n");
  });
  test("template discovery prefers condition template", () => {
    expect(findTemplateFile(BASE)?.path).toBe("Template/Condition template.md");
    expect(findTemplateFile([f("a/b.md")])).toBeNull();
  });
  test("condition template with tab-indented aliases yields valid YAML", () => {
    const template = [
      "---",
      "type: condition",
      "status: to-review",
      "aliases:",
      "\t- {{title}}",
      "\t- GORD",
      "---",
      "",
      "# {{title}}",
      "\t- body tab list stays",
      "",
    ].join("\n");
    const note = applyTemplate(template, "GERD");
    const split = splitFrontmatter(note);
    expect(split.malformed).toBeNull();
    expect(split.inner).not.toContain("\t");
    expect(getField(split.inner, "type")?.scalar).toBe("condition");
    expect(getField(split.inner, "status")?.scalar).toBe("to-review");
    expect(getField(split.inner, "aliases")?.list).toEqual(["GERD", "GORD"]);
    expect(note).toContain("\n\t- body tab list stays");
  });
  test("duplicateName uniquifies", () => {
    expect(duplicateName("a/Note.md", ["Note.md"])).toBe("Note copy.md");
    expect(duplicateName("a/Note.md", ["Note.md", "Note copy.md"])).toBe(
      "Note copy 2.md",
    );
  });
  test("folderPaths excludes dot folders; remapPath folder prefix", () => {
    expect(folderPaths([...BASE, f(".github/workflows/x.yml")])).not.toContain(".github");
    expect(remapPath("a/b/c.md", "a/b", "a/z", true)).toBe("a/z/c.md");
    expect(remapPath("a/bc.md", "a/b", "a/z", true)).toBe("a/bc.md");
  });
});

describe("offline payload + merged detection", () => {
  test("queuedFilesPr parses outbox rows, rejects others", () => {
    const row = {
      id: 7,
      kind: "files_pr",
      detail: {
        filesPr: {
          summary: "Files: 1 change",
          entries: [{ path: "a/New.md", sha: null, content: "# N" }],
          ops: [{ id: "x", kind: "create-note", path: "a/New.md", content: "# N" }],
        },
      },
    };
    expect(queuedFilesPr(row)?.entries).toHaveLength(1);
    expect(queuedFilesPr({ ...row, kind: "update_pr" })).toBeNull();
  });
  test("committedMerged once effects are in base tree", () => {
    const ops = [
      op({ kind: "create-note", path: "a/New.md", content: "x" }),
      op({ kind: "rename", from: "README.md", to: "docs/README.md", folder: false }),
    ];
    expect(committedMerged(BASE, ops)).toBe(false);
    expect(
      committedMerged([f("a/New.md"), f("docs/README.md")], ops),
    ).toBe(true);
  });
});
