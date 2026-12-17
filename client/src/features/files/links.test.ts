/* Files Phase 3: link rewriting engine — alias/heading/block/embed/
 * asset/path-form/relative/ambiguous/code-masked/frontmatter/
 * compose ops. Run: bun test links.test.ts */
import { describe, expect, test } from "bun:test";
import {
  computeLinkPlan,
  mergeLinkEntries,
  overlayBodies,
} from "./links";
import { buildTreeEntries, type StagedOp } from "./ops";
import { type RepoFile } from "./tree";

const f = (path: string): RepoFile => ({ path, sha: `sha-${path}`, size: 100 });
let n = 0;
const op = (o: Record<string, unknown>): StagedOp =>
  ({ id: `op-${++n}`, ...o }) as StagedOp;
const body = (path: string, text: string) => ({ path, text, sha: `sha-${path}` });

const BASE: RepoFile[] = [
  f("clinical/condition/derm/Acne.md"),
  f("clinical/condition/derm/Eczema.md"),
  f("clinical/condition/endo/Hypothyroidism.md"),
  f("clinical/presentation/Rash.md"),
  f("assets/image_1.png"),
  f("README.md"),
];
const renameAcne = () =>
  op({
    kind: "rename",
    from: "clinical/condition/derm/Acne.md",
    to: "clinical/condition/derm/Acne vulgaris.md",
    folder: false,
  });

function afterOf(
  plan: ReturnType<typeof computeLinkPlan>,
  path: string,
): string | undefined {
  return plan.rewrites.find((r) => r.path === path)?.after;
}

describe("wikilink rewriting", () => {
  test("bare, alias, heading, block, embed, .md and case-insensitive", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body(
        "clinical/presentation/Rash.md",
        [
          "See [[Acne]] and [[Acne|the acne note]] and [[acne]].",
          "[[Acne#Treatment]] [[Acne#^block1]] [[Acne.md]] ![[Acne]]",
          "[[Eczema]] stays, [[Nonexistent]] broken stays.",
        ].join("\n"),
      ),
    ]);
    const after = afterOf(plan, "clinical/presentation/Rash.md") ?? "";
    expect(after).toContain("[[Acne vulgaris]] and [[Acne vulgaris|the acne note]] and [[Acne vulgaris]]");
    expect(after).toContain(
      "[[Acne vulgaris#Treatment]] [[Acne vulgaris#^block1]] [[Acne vulgaris.md]] ![[Acne vulgaris]]",
    );
    expect(after).toContain("[[Eczema]] stays, [[Nonexistent]] broken stays.");
    expect(plan.totalLinks).toBe(7);
    expect(plan.affectedFiles).toBe(1);
    expect(plan.ambiguous).toEqual([]);
  });

  test("table escaped pipe preserved", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body("README.md", "| [[Acne\\|skin]] | x |"),
    ]);
    expect(afterOf(plan, "README.md")).toContain("[[Acne vulgaris\\|skin]]");
  });

  test("path-form keeps segment count; move updates path-form only", () => {
    const renamed = computeLinkPlan(BASE, [renameAcne()], [
      body("README.md", "[[derm/Acne]] [[clinical/condition/derm/Acne|a]]"),
    ]);
    expect(afterOf(renamed, "README.md")).toBe(
      "[[derm/Acne vulgaris]] [[clinical/condition/derm/Acne vulgaris|a]]",
    );

    const moved = computeLinkPlan(
      BASE,
      [
        op({
          kind: "move",
          from: "clinical/condition/derm/Acne.md",
          to: "clinical/presentation/Acne.md",
          folder: false,
        }),
      ],
      [
        body(
          "README.md",
          "bare [[Acne]] path [[derm/Acne]] full [[clinical/condition/derm/Acne]]",
        ),
      ],
    );
    expect(afterOf(moved, "README.md")).toBe(
      "bare [[Acne]] path [[presentation/Acne]] full [[clinical/presentation/Acne]]",
    );
  });

  test("folder rename updates path-form links to contained files", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "rename",
          from: "clinical/condition/derm",
          to: "clinical/condition/dermatology",
          folder: true,
        }),
      ],
      [
        body(
          "README.md",
          "[[Acne]] [[derm/Acne]] [[condition/derm/Eczema]] [[image_1.png]]",
        ),
      ],
    );
    expect(afterOf(plan, "README.md")).toBe(
      "[[Acne]] [[dermatology/Acne]] [[condition/dermatology/Eczema]] [[image_1.png]]",
    );
  });

  test("asset rename preserves embed size and Logseq attrs", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "rename",
          from: "assets/image_1.png",
          to: "assets/acne-photo.png",
          folder: false,
        }),
      ],
      [
        body(
          "clinical/condition/derm/Acne.md",
          "![[image_1.png|300x200]]\n![[image_1.png]] {:height 100, :width 200}\n[[assets/image_1.png]]",
        ),
      ],
    );
    const after = afterOf(plan, "clinical/condition/derm/Acne.md") ?? "";
    expect(after).toContain("![[acne-photo.png|300x200]]");
    expect(after).toContain("![[acne-photo.png]] {:height 100, :width 200}");
    expect(after).toContain("[[assets/acne-photo.png]]");
  });

  test("frontmatter wikilink values rewritten, id untouched", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body(
        "clinical/presentation/Rash.md",
        '---\nid: rash\nrelated: "[[Acne]]"\nsee_also:\n  - "[[derm/Acne|Acne]]"\n---\nBody [[Acne]].',
      ),
    ]);
    const after = afterOf(plan, "clinical/presentation/Rash.md") ?? "";
    expect(after).toContain('related: "[[Acne vulgaris]]"');
    expect(after).toContain('- "[[derm/Acne vulgaris|Acne]]"');
    expect(after).toContain("id: rash");
  });

  test("code fences, inline code and comments are masked", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body(
        "README.md",
        [
          "Real [[Acne]].",
          "```",
          "[[Acne]] in fence",
          "```",
          "`[[Acne]]` inline, <!-- [[Acne]] --> html, %%[[Acne]]%% obsidian",
          "~~~md",
          "[[Acne]] tilde fence",
          "~~~",
        ].join("\n"),
      ),
    ]);
    const after = afterOf(plan, "README.md") ?? "";
    expect(after).toContain("Real [[Acne vulgaris]].");
    expect(after).toContain("[[Acne]] in fence");
    expect(after).toContain("`[[Acne]]` inline, <!-- [[Acne]] --> html, %%[[Acne]]%% obsidian");
    expect(after).toContain("[[Acne]] tilde fence");
    expect(plan.totalLinks).toBe(1);
  });

  test("self heading links untouched; linking note itself renamed", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body(
        "clinical/condition/derm/Acne.md",
        "# Acne\nSee [[#Treatment]], [[Acne]] and [[Eczema]].",
      ),
      body("clinical/condition/derm/Eczema.md", "Compare [[Acne]]."),
    ]);
    const self = plan.rewrites.find(
      (r) => r.path === "clinical/condition/derm/Acne vulgaris.md",
    );
    expect(self?.originPath).toBe("clinical/condition/derm/Acne.md");
    expect(self?.after).toContain("[[#Treatment]], [[Acne vulgaris]] and [[Eczema]]");
    expect(afterOf(plan, "clinical/condition/derm/Eczema.md")).toBe(
      "Compare [[Acne vulgaris]].",
    );
  });
});

describe("ambiguity", () => {
  const DUP: RepoFile[] = [
    f("clinical/condition/cardio/Hypertension.md"),
    f("clinical/condition/renal/Hypertension.md"),
    f("README.md"),
  ];
  test("duplicate basename: bare listed never guessed, path-form rewritten", () => {
    const plan = computeLinkPlan(
      DUP,
      [
        op({
          kind: "rename",
          from: "clinical/condition/cardio/Hypertension.md",
          to: "clinical/condition/cardio/Hypertension arterial.md",
          folder: false,
        }),
      ],
      [
        body(
          "README.md",
          "bare [[Hypertension]] path [[cardio/Hypertension]] other [[renal/Hypertension]]",
        ),
      ],
    );
    expect(afterOf(plan, "README.md")).toBe(
      "bare [[Hypertension]] path [[cardio/Hypertension arterial]] other [[renal/Hypertension]]",
    );
    expect(plan.ambiguous).toHaveLength(1);
    expect(plan.ambiguous[0]?.target).toBe("Hypertension");
    expect(plan.ambiguous[0]?.candidates).toEqual([
      "clinical/condition/cardio/Hypertension arterial.md",
      "clinical/condition/renal/Hypertension.md",
    ]);
  });

  test("ambiguous bare link not reported when only a move happens", () => {
    const plan = computeLinkPlan(
      DUP,
      [
        op({
          kind: "move",
          from: "clinical/condition/cardio/Hypertension.md",
          to: "clinical/presentation/Hypertension.md",
          folder: false,
        }),
      ],
      [body("README.md", "bare [[Hypertension]]")],
    );
    expect(plan.rewrites).toEqual([]);
    expect(plan.ambiguous).toEqual([]);
  });

  test("rename onto an existing basename renders shortest unique suffix", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "rename",
          from: "clinical/condition/derm/Acne.md",
          to: "clinical/condition/derm/Rash.md",
          folder: false,
        }),
      ],
      [body("README.md", "[[Acne]] and [[Rash]]")],
    );
    // [[Acne]] meant the renamed file -> unique path-form.
    // [[Rash]] meant the presentation note; it would become
    // ambiguous, so it is pinned to its unique suffix too.
    expect(afterOf(plan, "README.md")).toBe(
      "[[derm/Rash]] and [[presentation/Rash]]",
    );
  });
});

describe("markdown links", () => {
  test("relative links recomputed on target rename and source move", () => {
    const renamed = computeLinkPlan(BASE, [renameAcne()], [
      body(
        "clinical/presentation/Rash.md",
        "[acne](../condition/derm/Acne.md) ![img](../../assets/image_1.png)",
      ),
      body("README.md", "[acne](clinical/condition/derm/Acne.md#treatment)"),
    ]);
    expect(afterOf(renamed, "clinical/presentation/Rash.md")).toBe(
      "[acne](../condition/derm/Acne%20vulgaris.md) ![img](../../assets/image_1.png)",
    );
    expect(afterOf(renamed, "README.md")).toBe(
      "[acne](clinical/condition/derm/Acne%20vulgaris.md#treatment)",
    );

    // Source moves deeper: relative link to an unmoved target changes.
    const sourceMoved = computeLinkPlan(
      BASE,
      [
        op({
          kind: "move",
          from: "clinical/presentation/Rash.md",
          to: "clinical/presentation/skin/Rash.md",
          folder: false,
        }),
      ],
      [
        body(
          "clinical/presentation/Rash.md",
          "[acne](../condition/derm/Acne.md) [eczema](../condition/derm/Eczema.md)",
        ),
      ],
    );
    expect(afterOf(sourceMoved, "clinical/presentation/skin/Rash.md")).toBe(
      "[acne](../../condition/derm/Acne.md) [eczema](../../condition/derm/Eczema.md)",
    );
  });

  test("angle brackets, titles, reference definitions, external untouched", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body(
        "README.md",
        [
          '[a](<clinical/condition/derm/Acne.md> "the title")',
          "[web](https://example.com/Acne.md) [mail](mailto:a@b.c) [top](#top)",
          "[ref][acne-ref]",
          "",
          "[acne-ref]: clinical/condition/derm/Acne.md \"Acne\"",
          "[^1]: footnote text, not a link definition",
        ].join("\n"),
      ),
    ]);
    const after = afterOf(plan, "README.md") ?? "";
    expect(after).toContain('[a](<clinical/condition/derm/Acne vulgaris.md> "the title")');
    expect(after).toContain("[web](https://example.com/Acne.md) [mail](mailto:a@b.c) [top](#top)");
    expect(after).toContain('[acne-ref]: clinical/condition/derm/Acne%20vulgaris.md "Acne"');
    expect(after).toContain("[^1]: footnote text, not a link definition");
  });

  test("markdown image relative recompute on asset move", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "move",
          from: "assets/image_1.png",
          to: "assets/derm/image_1.png",
          folder: false,
        }),
      ],
      [body("clinical/condition/derm/Acne.md", "![x](../../../assets/image_1.png)")],
    );
    expect(afterOf(plan, "clinical/condition/derm/Acne.md")).toBe(
      "![x](../../../assets/derm/image_1.png)",
    );
  });
});

describe("composing staged ops", () => {
  test("rename A->B then B->C nets to C, counted once", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        renameAcne(),
        op({
          kind: "rename",
          from: "clinical/condition/derm/Acne vulgaris.md",
          to: "clinical/condition/derm/Acne (vulgaris).md",
          folder: false,
        }),
      ],
      [body("README.md", "[[Acne]] [[derm/Acne]]")],
    );
    expect(afterOf(plan, "README.md")).toBe(
      "[[Acne (vulgaris)]] [[derm/Acne (vulgaris)]]",
    );
    expect(plan.totalLinks).toBe(2);
  });

  test("rename there and back cancels: no rewrite", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        renameAcne(),
        op({
          kind: "rename",
          from: "clinical/condition/derm/Acne vulgaris.md",
          to: "clinical/condition/derm/Acne.md",
          folder: false,
        }),
      ],
      [body("README.md", "[[Acne]]")],
    );
    expect(plan.rewrites).toEqual([]);
    expect(plan.totalLinks).toBe(0);
  });

  test("edit then rename: edited content rewritten at new path", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "edit",
          path: "clinical/presentation/Rash.md",
          content: "Edited: see [[Acne]].",
        }),
        renameAcne(),
      ],
      [body("clinical/presentation/Rash.md", "old [[Acne]]")],
    );
    const rewrite = plan.rewrites.find(
      (r) => r.path === "clinical/presentation/Rash.md",
    );
    expect(rewrite?.before).toBe("Edited: see [[Acne]].");
    expect(rewrite?.after).toBe("Edited: see [[Acne vulgaris]].");
  });

  test("created note linking to a renamed note is rewritten", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "create-note",
          path: "clinical/presentation/New rash.md",
          content: "See [[Acne]].",
        }),
        renameAcne(),
      ],
      [],
    );
    expect(afterOf(plan, "clinical/presentation/New rash.md")).toBe(
      "See [[Acne vulgaris]].",
    );
    expect(plan.unscannedFiles).toBeGreaterThan(0);
  });

  test("folder rename + file rename inside compose", () => {
    const plan = computeLinkPlan(
      BASE,
      [
        op({
          kind: "rename",
          from: "clinical/condition/derm",
          to: "clinical/condition/dermatology",
          folder: true,
        }),
        op({
          kind: "rename",
          from: "clinical/condition/dermatology/Acne.md",
          to: "clinical/condition/dermatology/Acne vulgaris.md",
          folder: false,
        }),
      ],
      [body("README.md", "[[derm/Acne]] [[Acne]]")],
    );
    expect(afterOf(plan, "README.md")).toBe(
      "[[dermatology/Acne vulgaris]] [[Acne vulgaris]]",
    );
  });
});

describe("entries + overlay", () => {
  test("rewrites join the atomic entries with baseSha guards", () => {
    const ops = [renameAcne()];
    const plan = computeLinkPlan(BASE, ops, [
      body("README.md", "[[Acne]]"),
      body("clinical/condition/derm/Acne.md", "self [[Acne]]"),
    ]);
    const entries = mergeLinkEntries(buildTreeEntries(BASE, ops), plan);
    const byPath = new Map(entries.map((e) => [e.path, e]));
    // Unchanged linking file: guarded overwrite.
    expect(byPath.get("README.md")).toMatchObject({
      sha: null,
      content: "[[Acne vulgaris]]",
      overwrite: true,
      baseSha: "sha-README.md",
    });
    // Renamed + rewritten: content at new path, delete at old.
    expect(byPath.get("clinical/condition/derm/Acne vulgaris.md")).toMatchObject({
      sha: null,
      content: "self [[Acne vulgaris]]",
      fromPath: "clinical/condition/derm/Acne.md",
      baseSha: "sha-clinical/condition/derm/Acne.md",
    });
    expect(byPath.get("clinical/condition/derm/Acne.md")).toEqual({
      path: "clinical/condition/derm/Acne.md",
      sha: null,
    });
  });

  test("overlayBodies follows committed renames and link rewrites", () => {
    const committed: StagedOp[] = [
      renameAcne(),
      op({
        kind: "link-rewrite",
        path: "README.md",
        content: "[[Acne vulgaris]]",
      }),
    ];
    const overlaid = overlayBodies(BASE, committed, [
      body("README.md", "[[Acne]]"),
      body("clinical/condition/derm/Acne.md", "body"),
    ]);
    const byPath = new Map(overlaid.map((b) => [b.path, b.text]));
    expect(byPath.get("README.md")).toBe("[[Acne vulgaris]]");
    expect(byPath.get("clinical/condition/derm/Acne vulgaris.md")).toBe("body");
    expect(byPath.has("clinical/condition/derm/Acne.md")).toBe(false);
  });

  test("coverage counts scanned vs unscanned markdown", () => {
    const plan = computeLinkPlan(BASE, [renameAcne()], [
      body("README.md", "[[Acne]]"),
    ]);
    expect(plan.scannedFiles).toBe(1);
    // Acne, Eczema, Hypothyroidism, Rash have no loaded body.
    expect(plan.unscannedFiles).toBe(4);
    expect(plan.hasLinkOps).toBe(true);
  });
});
