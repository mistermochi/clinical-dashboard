/* Files Phase 4: trash/restore/permanent delete — staged overlay,
 * net tree entries, grouping, collision handling, strip-links
 * rewriting, compose rules, merged detection.
 * Run: bun test trash.test.ts */
import { describe, expect, test } from "bun:test";
import { computeLinkPlan, mergeLinkEntries } from "./links";
import {
  type StagedOp,
  applyStagedOps,
  buildTreeEntries,
  effectiveOps,
  linkWarningForOp,
  opLabel,
} from "./ops";
import { committedMerged } from "./staged";
import {
  deleteProtection,
  groupTrashItems,
  parseTrashPath,
  restoreCollision,
  suggestedRestorePath,
  trashDestination,
} from "./trash";
import { type RepoFile, buildTree, flattenVisible, searchFiles } from "./tree";

const f = (path: string): RepoFile => ({ path, sha: `sha-${path}`, size: 100 });
const BASE: RepoFile[] = [
  f("clinical/condition/endo/Hypothyroidism.md"),
  f("clinical/condition/derm/Acne.md"),
  f("clinical/condition/derm/Eczema.md"),
  f("assets/image_1.png"),
  f("README.md"),
];
const DATE = "2026-12-16";
let n = 0;
const op = (o: Record<string, unknown>): StagedOp =>
  ({ id: `op-${++n}`, ...o }) as StagedOp;
const trashAcne = (linkMode: "leave" | "strip" = "leave") =>
  op({
    kind: "trash",
    from: "clinical/condition/derm/Acne.md",
    to: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
    folder: false,
    linkMode,
  });

describe("trash paths", () => {
  test("destination is .trash/<date>/<original>, uniquified same-day", () => {
    expect(
      trashDestination(BASE, "clinical/condition/derm/Acne.md", false, DATE),
    ).toBe(`.trash/${DATE}/clinical/condition/derm/Acne.md`);
    const withTrash = [
      ...BASE,
      f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
    ];
    expect(
      trashDestination(withTrash, "clinical/condition/derm/Acne.md", false, DATE),
    ).toBe(`.trash/${DATE}/clinical/condition/derm/Acne (2).md`);
    const folderTaken = [...BASE, f(`.trash/${DATE}/clinical/condition/derm/Acne.md`)];
    expect(
      trashDestination(folderTaken, "clinical/condition/derm", true, DATE),
    ).toBe(`.trash/${DATE}/clinical/condition/derm (2)`);
  });

  test("parseTrashPath handles dated and flat legacy trash", () => {
    expect(parseTrashPath(`.trash/${DATE}/a/b.md`)).toEqual({
      date: DATE,
      originalPath: "a/b.md",
    });
    expect(parseTrashPath(".trash/old.md")).toEqual({
      date: "",
      originalPath: "old.md",
    });
    expect(parseTrashPath("clinical/a.md")).toBeNull();
  });

  test("delete protection: blocked .git/.trash, confirm protected areas", () => {
    expect(deleteProtection(".git/config", false)).toBe("blocked");
    expect(deleteProtection(".trash/2026-12-16/a.md", false)).toBe("blocked");
    expect(deleteProtection("system/logs/x.md", false)).toBe("confirm");
    expect(deleteProtection("Template/Condition.md", false)).toBe("confirm");
    expect(deleteProtection("assets/sub", true)).toBe("confirm");
    expect(deleteProtection("clinical/condition/derm/Acne.md", false)).toBeNull();
  });
});

describe("trash overlay + entries", () => {
  test("staged trash hides the file from tree and search immediately", () => {
    const overlay = applyStagedOps(BASE, [trashAcne()]);
    const trashed = overlay.find((x) =>
      x.path.startsWith(".trash/"),
    );
    expect(trashed?.staged).toBe("trashed");
    expect(trashed?.stagedFrom).toBe("clinical/condition/derm/Acne.md");
    const rows = flattenVisible(
      buildTree(overlay, { ascending: true, foldersFirst: true }),
      new Set(["clinical", "clinical/condition", "clinical/condition/derm"]),
    );
    expect(rows.some((r) => r.node.path.includes("Acne"))).toBe(false);
    expect(searchFiles(overlay, "acne", new Map())).toHaveLength(0);
  });

  test("trash file = sha-reuse add in .trash + sha:null at original", () => {
    expect(buildTreeEntries(BASE, [trashAcne()])).toEqual([
      {
        path: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
        sha: "sha-clinical/condition/derm/Acne.md",
        fromPath: "clinical/condition/derm/Acne.md",
      },
      { path: "clinical/condition/derm/Acne.md", sha: null },
    ]);
  });

  test("folder trash expands recursively; keep-empty adds .gitkeep", () => {
    const entries = buildTreeEntries(BASE, [
      op({
        kind: "trash",
        from: "clinical/condition/derm",
        to: `.trash/${DATE}/clinical/condition/derm`,
        folder: true,
        linkMode: "leave",
      }),
    ]);
    expect(entries).toHaveLength(4);
    expect(entries.filter((e) => e.sha === null)).toHaveLength(2);
    expect(
      entries.some((e) => e.path === `.trash/${DATE}/clinical/condition/derm/Eczema.md`),
    ).toBe(true);

    const solo = [f("a/Only.md"), f("README.md")];
    const kept = buildTreeEntries(solo, [
      op({
        kind: "trash",
        from: "a/Only.md",
        to: `.trash/${DATE}/a/Only.md`,
        folder: false,
        linkMode: "leave",
        keepEmptySource: true,
      }),
    ]);
    expect(kept).toContainEqual({ path: "a/.gitkeep", sha: null, content: "" });
    // Overlay shows the kept empty folder too.
    const overlay = applyStagedOps(solo, [
      op({
        kind: "trash",
        from: "a/Only.md",
        to: `.trash/${DATE}/a/Only.md`,
        folder: false,
        linkMode: "leave",
        keepEmptySource: true,
      }),
    ]);
    expect(overlay.some((x) => x.path === "a/.gitkeep")).toBe(true);
  });

  test("edited-then-trashed carries the edited content into trash", () => {
    const entries = buildTreeEntries(BASE, [
      op({ kind: "edit", path: "clinical/condition/derm/Acne.md", content: "edited" }),
      trashAcne(),
    ]);
    expect(entries).toContainEqual({
      path: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
      sha: null,
      content: "edited",
    });
    expect(entries).toContainEqual({
      path: "clinical/condition/derm/Acne.md",
      sha: null,
    });
  });

  test("create-then-trash nets out completely", () => {
    const create = op({
      kind: "create-note",
      path: "clinical/condition/derm/New.md",
      content: "# New",
    });
    const trash = op({
      kind: "trash",
      from: "clinical/condition/derm/New.md",
      to: `.trash/${DATE}/clinical/condition/derm/New.md`,
      folder: false,
      linkMode: "leave",
    });
    expect(buildTreeEntries(BASE, [create, trash])).toEqual([]);
    const overlay = applyStagedOps(BASE, [create, trash]);
    expect(overlay.some((x) => x.path.includes("New"))).toBe(false);
    // Undoing the create drops the dependent trash op.
    expect(effectiveOps(BASE, [trash])).toHaveLength(0);
    // Folder of staged-only files nets out too.
    const folderOps = [
      op({ kind: "create-folder", path: "scratch" }),
      op({ kind: "create-note", path: "scratch/A.md", content: "a" }),
      op({
        kind: "trash",
        from: "scratch",
        to: `.trash/${DATE}/scratch`,
        folder: true,
        linkMode: "leave",
      }),
    ];
    expect(buildTreeEntries(BASE, folderOps)).toEqual([]);
  });

  test("delete-then-recreate same path replaces with a guarded overwrite", () => {
    const entries = buildTreeEntries(BASE, [
      trashAcne(),
      op({
        kind: "create-note",
        path: "clinical/condition/derm/Acne.md",
        content: "# Fresh acne note",
      }),
    ]);
    expect(entries).toContainEqual({
      path: "clinical/condition/derm/Acne.md",
      sha: null,
      content: "# Fresh acne note",
      overwrite: true,
      baseSha: "sha-clinical/condition/derm/Acne.md",
    });
    expect(
      entries.some((e) => e.path.startsWith(".trash/") && e.fromPath),
    ).toBe(true);
    // No bare delete of the recreated path.
    expect(
      entries.some(
        (e) =>
          e.path === "clinical/condition/derm/Acne.md" &&
          e.sha === null &&
          e.content === undefined,
      ),
    ).toBe(false);
  });

  test("trash-then-restore in one batch nets out", () => {
    const ops = [
      trashAcne(),
      op({
        kind: "restore",
        from: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
        to: "clinical/condition/derm/Acne.md",
        folder: false,
      }),
    ];
    expect(buildTreeEntries(BASE, ops)).toEqual([]);
    const overlay = applyStagedOps(BASE, ops);
    const acne = overlay.find(
      (x) => x.path === "clinical/condition/derm/Acne.md",
    );
    expect(acne?.staged).toBeUndefined();
  });
});

describe("restore", () => {
  const WITH_TRASH: RepoFile[] = [
    ...BASE.filter((x) => !x.path.includes("Acne")),
    f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
  ];

  test("restore moves back reusing the blob, badged restored", () => {
    const restore = op({
      kind: "restore",
      from: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
      to: "clinical/condition/derm/Acne.md",
      folder: false,
    });
    const overlay = applyStagedOps(WITH_TRASH, [restore]);
    expect(
      overlay.find((x) => x.path === "clinical/condition/derm/Acne.md")
        ?.staged,
    ).toBe("restored");
    expect(buildTreeEntries(WITH_TRASH, [restore])).toEqual([
      { path: `.trash/${DATE}/clinical/condition/derm/Acne.md`, sha: null },
      {
        path: "clinical/condition/derm/Acne.md",
        sha: `sha-.trash/${DATE}/clinical/condition/derm/Acne.md`,
        fromPath: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
      },
    ]);
  });

  test("collision blocks restore; suggested name renames around it", () => {
    const collided = [...WITH_TRASH, f("clinical/condition/derm/Acne.md")];
    expect(
      restoreCollision(collided, "clinical/condition/derm/Acne.md", false),
    ).toBe(true);
    expect(
      suggestedRestorePath(collided, "clinical/condition/derm/Acne.md", false),
    ).toBe("clinical/condition/derm/Acne (restored).md");
    const blocked = op({
      kind: "restore",
      from: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
      to: "clinical/condition/derm/Acne.md",
      folder: false,
    });
    expect(effectiveOps(collided, [blocked])).toHaveLength(0);
    const renamed = op({
      kind: "restore",
      from: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
      to: "clinical/condition/derm/Acne (restored).md",
      folder: false,
    });
    expect(effectiveOps(collided, [renamed])).toHaveLength(1);
  });

  test("folder restore: gitkeep-only destination does not collide", () => {
    const files = [
      f("clinical/condition/derm/.gitkeep"),
      f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
      f(`.trash/${DATE}/clinical/condition/derm/Eczema.md`),
    ];
    expect(
      restoreCollision(files, "clinical/condition/derm", true),
    ).toBe(false);
    const entries = buildTreeEntries(files, [
      op({
        kind: "restore",
        from: `.trash/${DATE}/clinical/condition/derm`,
        to: "clinical/condition/derm",
        folder: true,
      }),
    ]);
    // Restored files land, trash copies delete, .gitkeep auto-removed.
    expect(entries).toContainEqual({
      path: "clinical/condition/derm/.gitkeep",
      sha: null,
    });
    expect(
      entries.filter((e) => e.path.startsWith("clinical/") && e.fromPath),
    ).toHaveLength(2);
  });
});

describe("permanent delete + empty trash", () => {
  const WITH_TRASH: RepoFile[] = [
    f("README.md"),
    f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
    f(`.trash/${DATE}/clinical/condition/derm/Eczema.md`),
    f(".trash/2026-12-01/old/Old.md"),
  ];

  test("permanent file/folder entries are sha:null", () => {
    expect(
      buildTreeEntries(WITH_TRASH, [
        op({
          kind: "permanent-delete",
          path: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
          folder: false,
        }),
      ]),
    ).toEqual([
      { path: `.trash/${DATE}/clinical/condition/derm/Acne.md`, sha: null },
    ]);
    const folderEntries = buildTreeEntries(WITH_TRASH, [
      op({
        kind: "permanent-delete",
        path: `.trash/${DATE}/clinical/condition/derm`,
        folder: true,
      }),
    ]);
    expect(folderEntries).toHaveLength(2);
    expect(folderEntries.every((e) => e.sha === null)).toBe(true);
  });

  test("empty trash deletes every trash file, overlay empties", () => {
    const empty = op({ kind: "empty-trash", count: 3 });
    const entries = buildTreeEntries(WITH_TRASH, [empty]);
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.sha === null && e.path.startsWith(".trash/"))).toBe(true);
    const overlay = applyStagedOps(WITH_TRASH, [empty]);
    expect(overlay.some((x) => x.path.startsWith(".trash/"))).toBe(false);
    expect(opLabel(empty)).toContain("Empty trash (3 files)");
  });

  test("trash-then-permanent in one batch nets to deleting the original", () => {
    const entries = buildTreeEntries(BASE, [
      trashAcne(),
      op({
        kind: "permanent-delete",
        path: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
        folder: false,
      }),
    ]);
    expect(entries).toEqual([
      { path: "clinical/condition/derm/Acne.md", sha: null },
    ]);
  });

  test("permanent delete outside .trash is ineffective", () => {
    expect(
      effectiveOps(BASE, [
        op({ kind: "permanent-delete", path: "README.md", folder: false }),
      ]),
    ).toHaveLength(0);
  });
});

describe("trash grouping", () => {
  test("staged folder trash stays one item; dates sort newest first", () => {
    const overlay = applyStagedOps(BASE, [
      op({
        kind: "trash",
        from: "clinical/condition/derm",
        to: `.trash/${DATE}/clinical/condition/derm`,
        folder: true,
        linkMode: "leave",
      }),
    ]);
    const withOld = [...overlay, f(".trash/2026-12-01/old/Old.md")];
    const items = groupTrashItems(withOld, [
      op({
        kind: "trash",
        from: "clinical/condition/derm",
        to: `.trash/${DATE}/clinical/condition/derm`,
        folder: true,
        linkMode: "leave",
      }),
    ]);
    expect(items).toHaveLength(2);
    expect(items[0]?.folder).toBe(true);
    expect(items[0]?.originalPath).toBe("clinical/condition/derm");
    expect(items[0]?.fileCount).toBe(2);
    expect(items[0]?.staged).toBe(true);
    expect(items[1]?.date).toBe("2026-12-01");
    expect(items[1]?.originalPath).toBe("old/Old.md");
  });

  test("merged folder trash is inferred; live-folder files stay individual", () => {
    const merged = [
      f("clinical/condition/endo/Hypothyroidism.md"),
      f("README.md"),
      f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
      f(`.trash/${DATE}/clinical/condition/derm/Eczema.md`),
    ];
    const items = groupTrashItems(merged, []);
    expect(items).toHaveLength(1);
    expect(items[0]?.folder).toBe(true);
    expect(items[0]?.originalPath).toBe("clinical/condition/derm");

    const partial = [
      ...BASE, // derm still live with Acne+Eczema
      f(`.trash/${DATE}/clinical/condition/derm/Psoriasis.md`),
      f(`.trash/${DATE}/clinical/condition/derm/Rosacea.md`),
    ];
    const partialItems = groupTrashItems(partial, []);
    expect(partialItems).toHaveLength(2);
    expect(partialItems.every((i) => !i.folder)).toBe(true);
  });

  test("empty folder trash lists as a folder item", () => {
    const items = groupTrashItems(
      [f("README.md"), f(`.trash/${DATE}/scratch/.gitkeep`)],
      [],
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.folder).toBe(true);
    expect(items[0]?.originalPath).toBe("scratch");
    expect(items[0]?.fileCount).toBe(0);
  });
});

describe("strip inbound links", () => {
  const bodies = [
    {
      path: "README.md",
      text: [
        "See [[Acne]], [[Acne|skin]], [[clinical/condition/derm/Acne#Treatment]],",
        "![[image_1.png|200]], [the note](clinical/condition/derm/Acne.md),",
        "![alt text](assets/image_1.png), [ref link][acne-ref].",
        "",
        "[acne-ref]: clinical/condition/derm/Acne.md",
        "`[[Acne]]` in code stays.",
      ].join("\n"),
      sha: "sha-README.md",
    },
  ];

  test("strip keeps display text across link forms, code untouched", () => {
    const plan = computeLinkPlan(BASE, [trashAcne("strip")], bodies);
    expect(plan.hasLinkOps).toBe(true);
    expect(plan.strippedLinks).toBeGreaterThan(0);
    const after = plan.rewrites.find((r) => r.path === "README.md")?.after ?? "";
    expect(after).toContain("See Acne, skin, Acne,");
    expect(after).toContain("[the note](clinical/condition/derm/Acne.md)".replace("[the note](clinical/condition/derm/Acne.md)", "the note"));
    expect(after).toContain("ref link.");
    expect(after).not.toContain("[acne-ref]:");
    expect(after).toContain("`[[Acne]]` in code stays.");
    // Image embed/link untouched: only Acne was trashed.
    expect(after).toContain("![[image_1.png|200]]");
    expect(after).toContain("![alt text](assets/image_1.png)");
    // Preview lines carry before/after.
    const rewrite = plan.rewrites.find((r) => r.path === "README.md");
    expect(rewrite?.changedLines.length).toBeGreaterThan(0);
    expect(rewrite?.linkCount).toBe(plan.totalLinks);
  });

  test("trashing an asset strips embeds to the filename", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "trash",
          from: "assets/image_1.png",
          to: `.trash/${DATE}/assets/image_1.png`,
          folder: false,
          linkMode: "strip",
        }),
      ],
      bodies,
    );
    const after = plan.rewrites.find((r) => r.path === "README.md")?.after ?? "";
    expect(after).toContain("image_1.png,");
    expect(after).toContain("alt text,");
    expect(after).toContain("[[Acne]]");
  });

  test("leave mode rewrites nothing and warns with the count", () => {
    const plan = computeLinkPlan(BASE, [trashAcne("leave")], bodies);
    expect(plan.rewrites).toHaveLength(0);
    expect(plan.hasLinkOps).toBe(false);
    const warning = linkWarningForOp(trashAcne("leave"), BASE, bodies);
    expect(warning?.breaking).toBeGreaterThan(0);
    expect(warning?.requiresAck).toBe(false);
    expect(warning?.message).toContain("work again if restored");
  });

  test("strip applies even when Update links toggle is off", () => {
    const plan = computeLinkPlan(BASE, [trashAcne("strip")], bodies, {
      updateLinks: false,
    });
    expect(plan.rewrites).toHaveLength(1);
    expect(plan.strippedLinks).toBeGreaterThan(0);
    const entries = mergeLinkEntries(
      buildTreeEntries(BASE, [trashAcne("strip")]),
      plan,
    );
    const readme = entries.find((e) => e.path === "README.md");
    expect(readme?.content).toContain("See Acne, skin, Acne,");
    expect(readme?.overwrite).toBe(true);
    expect(readme?.baseSha).toBe("sha-README.md");
  });

  test("folder trash: internal links travel intact, external stripped", () => {
    const folderBodies = [
      {
        path: "clinical/condition/derm/Eczema.md",
        text: "Compare [[Acne]].",
        sha: "sha-clinical/condition/derm/Eczema.md",
      },
      { path: "README.md", text: "See [[Acne]] and [[Eczema]].", sha: "sha-README.md" },
    ];
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "trash",
          from: "clinical/condition/derm",
          to: `.trash/${DATE}/clinical/condition/derm`,
          folder: true,
          linkMode: "strip",
        }),
      ],
      folderBodies,
    );
    expect(plan.rewrites.map((r) => r.path)).toEqual(["README.md"]);
    expect(plan.rewrites[0]?.after).toBe("See Acne and Eczema.");
    const warning = linkWarningForOp(
      op({
        kind: "trash",
        from: "clinical/condition/derm",
        to: `.trash/${DATE}/clinical/condition/derm`,
        folder: true,
        linkMode: "leave",
      }),
      BASE,
      folderBodies,
    );
    // Only README's two links count; Eczema's internal link excluded.
    expect(warning?.breaking).toBe(2);
    expect(warning?.files).toEqual(["README.md"]);
  });

  test("ambiguous duplicate-basename links are reported, never stripped", () => {
    const dupBase = [
      f("a/Hypertension.md"),
      f("b/Hypertension.md"),
      f("README.md"),
    ];
    const plan = computeLinkPlan(
      dupBase,
      [
        op({
          kind: "trash",
          from: "a/Hypertension.md",
          to: `.trash/${DATE}/a/Hypertension.md`,
          folder: false,
          linkMode: "strip",
        }),
      ],
      [{ path: "README.md", text: "See [[Hypertension]] and [[a/Hypertension]].", sha: "sha-README.md" }],
    );
    expect(plan.ambiguous).toHaveLength(1);
    expect(plan.ambiguous[0]?.target).toBe("Hypertension");
    const after = plan.rewrites[0]?.after ?? "";
    expect(after).toBe("See [[Hypertension]] and Hypertension.");
  });
});

describe("committed overlay clearing", () => {
  test("trash merged once trash copy exists and original is gone", () => {
    const committed = [trashAcne()];
    expect(committedMerged(BASE, committed)).toBe(false);
    const merged = [
      ...BASE.filter((x) => !x.path.includes("Acne")),
      f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
    ];
    expect(committedMerged(merged, committed)).toBe(true);
  });

  test("composed batches that net out still clear", () => {
    // create-then-trash
    expect(
      committedMerged(BASE, [
        op({ kind: "create-note", path: "a/New.md", content: "x" }),
        op({
          kind: "trash",
          from: "a/New.md",
          to: `.trash/${DATE}/a/New.md`,
          folder: false,
          linkMode: "leave",
        }),
      ]),
    ).toBe(true);
    // trash-then-permanent: original gone, no trash copy
    expect(
      committedMerged(
        BASE.filter((x) => !x.path.includes("Acne")),
        [
          trashAcne(),
          op({
            kind: "permanent-delete",
            path: `.trash/${DATE}/clinical/condition/derm/Acne.md`,
            folder: false,
          }),
        ],
      ),
    ).toBe(true);
    // trash-then-recreate: original present again (the fresh note)
    expect(
      committedMerged(
        [...BASE, f(`.trash/${DATE}/clinical/condition/derm/Acne.md`)],
        [
          trashAcne(),
          op({
            kind: "create-note",
            path: "clinical/condition/derm/Acne.md",
            content: "# Fresh",
          }),
        ],
      ),
    ).toBe(true);
    // empty-then-trash: new trash copy remains
    expect(
      committedMerged(
        [
          ...BASE.filter((x) => !x.path.includes("Acne")),
          f(`.trash/${DATE}/clinical/condition/derm/Acne.md`),
        ],
        [op({ kind: "empty-trash", count: 2 }), trashAcne()],
      ),
    ).toBe(true);
  });
});
