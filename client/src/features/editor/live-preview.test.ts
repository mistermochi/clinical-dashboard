/* Live-preview scanner + completion + image pipeline (Phase 5).
 * The scanner must never alter source text: specs only describe
 * hiding/styling/widgets over exact ranges, and the round-trip gate
 * (roundtrip.test.ts) still passes with the extension mounted. */
import {
  applyCompletion,
  collectTags,
  completionItems,
  detectCompletion,
} from "./completion";
import {
  chooseFormat,
  hash8,
  imageFilename,
  processImageFile,
  referencedPending,
  removeEmbedReference,
  scaledDimensions,
  type CanvasLike,
} from "./image-pipeline";
import {
  parseCellInline,
  scanLivePreview,
  type LpSpec,
  type LpTable,
} from "./live-preview-model";
import { describe, expect, test } from "bun:test";

const resolved = new Set(["hypothyroidism", "graves' disease", "graves"]);
const scan = (text: string, cursorLines: number[] = []) =>
  scanLivePreview(text, {
    cursorLines: new Set(cursorLines),
    resolvedNames: resolved,
  });
const specEnd = (s: LpSpec) => (s.kind === "line" ? s.from : s.to);
const hiddenText = (text: string, specs: LpSpec[]) =>
  specs
    .filter((s) => s.kind === "hide")
    .map((s) => text.slice(s.from, specEnd(s)));

describe("live-preview scanner", () => {
  test("heading marker hidden off cursor line, revealed on it", () => {
    const text = "## Causes\n\n- Primary\n";
    expect(hiddenText(text, scan(text))).toContain("## ");
    expect(hiddenText(text, scan(text, [0]))).not.toContain("## ");
    const line = scan(text).find((s) => s.kind === "line");
    expect(line?.kind === "line" && line.className).toContain("lp-h2");
  });

  test("bold/italic/highlight markers hidden, inners styled", () => {
    const text = "A **bold** and *em* and ==key== and ~~old~~\n";
    const specs = scan(text);
    expect(hiddenText(text, specs)).toEqual(
      expect.arrayContaining(["**", "*", "==", "~~"]),
    );
    const marks = specs
      .filter((s) => s.kind === "mark")
      .map((s) => (s.kind === "mark" ? s.className : ""));
    expect(marks).toEqual(
      expect.arrayContaining(["lp-strong", "lp-em", "lp-highlight", "lp-strike"]),
    );
  });

  test("snake_case is not italic; nested emphasis scans inside", () => {
    const text = "dose_mg daily **bold *em* inside**\n";
    const specs = scan(text);
    expect(
      specs.some(
        (s) => s.kind === "mark" && text.slice(s.from, specEnd(s)) === "mg daily **bold ",
      ),
    ).toBe(false);
    expect(
      specs.some(
        (s) =>
          s.kind === "mark" &&
          s.className === "lp-em" &&
          text.slice(s.from, specEnd(s)) === "em",
      ),
    ).toBe(true);
  });

  test("wikilink chips: resolved, alias display, broken muted", () => {
    const text = "See [[Hypothyroidism]], [[Graves' disease|Graves]] and [[Nope]].\n";
    const specs = scan(text);
    const chips = specs.filter(
      (s) => s.kind === "mark" && s.className.includes("lp-wiki"),
    );
    expect(chips.map((s) => text.slice(s.from, specEnd(s)))).toEqual([
      "Hypothyroidism",
      "Graves",
      "Nope",
    ]);
    expect(chips[2]?.kind === "mark" && chips[2].className).toContain(
      "lp-wiki-broken",
    );
    expect(hiddenText(text, specs)).toContain("[[Graves' disease|");
  });

  test("image embeds and markdown images become widgets; cursor line reveals", () => {
    const text = "![[scan.png|400]]\n\n![alt](assets/diagram.jpg)\n";
    const images = scan(text).filter((s) => s.kind === "image");
    expect(images).toHaveLength(2);
    expect(images[0]?.kind === "image" && images[0].width).toBe(400);
    expect(images[1]?.kind === "image" && images[1].src).toBe(
      "assets/diagram.jpg",
    );
    expect(scan(text, [0]).filter((s) => s.kind === "image")).toHaveLength(1);
  });

  test("checkbox widget carries the one char a toggle rewrites", () => {
    const text = "- [ ] Check TSH\n\t- [x] Done\n";
    const boxes = scan(text).filter((s) => s.kind === "checkbox");
    expect(boxes).toHaveLength(2);
    const first = boxes[0];
    if (first?.kind !== "checkbox") throw new Error("no checkbox");
    expect(first.checked).toBe(false);
    expect(text[first.charPos]).toBe(" ");
    // Toggling changes exactly one character.
    const toggled =
      text.slice(0, first.charPos) + "x" + text.slice(first.charPos + 1);
    expect(toggled).toBe("- [x] Check TSH\n\t- [x] Done\n");
    // Widget stays on the cursor line (it is the control).
    expect(scan(text, [0]).filter((s) => s.kind === "checkbox")).toHaveLength(2);
  });

  test("tags chip, years and heading hashes do not", () => {
    const text = "#endo review #review/2027 since #2027\n";
    const tags = scan(text).filter(
      (s) => s.kind === "mark" && s.className === "lp-tag",
    );
    expect(tags.map((s) => text.slice(s.from, specEnd(s)))).toEqual([
      "#endo",
      "#review/2027",
    ]);
  });

  test("callout and blockquote lines styled, prefixes hidden", () => {
    const text = "> [!warning] Pregnancy\n> Increase dose.\n\n> Plain quote\n";
    const specs = scan(text);
    const lines = specs
      .filter((s) => s.kind === "line")
      .map((s) => (s.kind === "line" ? s.className : ""));
    expect(lines[0]).toContain("lp-callout-warning");
    expect(lines[1]).toContain("lp-callout-warning");
    expect(lines[2]).toContain("lp-quote");
    expect(hiddenText(text, specs)).toContain("> [!warning] ");
  });

  test("table renders as widget off-cursor; code fence untouched inside", () => {
    const text =
      "| Drug | **Dose** |\n|---|---|\n| LT4 | 1.6 |\n\n```\n**not bold** [[Nope]]\n```\n";
    const specs = scan(text);
    expect(specs.filter((s) => s.kind === "hide")).toHaveLength(0);
    expect(specs.filter((s) => s.kind === "table")).toHaveLength(1);
    expect(
      specs.filter(
        (s) => s.kind === "line" && s.className === "lp-code-line",
      ),
    ).toHaveLength(3);
    // Cursor inside the table: source lines revealed, no widget.
    const revealed = scan(text, [1]);
    expect(revealed.filter((s) => s.kind === "table")).toHaveLength(0);
    expect(
      revealed.filter(
        (s) => s.kind === "line" && s.className === "lp-table-line",
      ),
    ).toHaveLength(3);
  });

  test("logseq props quiet, block refs chipped, comments hidden", () => {
    const text =
      "id:: 63f2a1b2-0000-4000-8000-000000000001\n- Point ((63f2a1b2-0000-4000-8000-000000000002)) %%secret%%\n";
    const specs = scan(text);
    expect(
      specs.some((s) => s.kind === "mark" && s.className === "lp-prop"),
    ).toBe(true);
    expect(specs.some((s) => s.kind === "blockref")).toBe(true);
    expect(hiddenText(text, specs)).toContain("%%secret%%");
  });

  test("viewport ranges limit emitted specs; source never mutated", () => {
    const text = Array.from({ length: 60 }, (_, i) => `**line ${i}**`).join("\n");
    const before = text;
    const specs = scanLivePreview(text, {
      cursorLines: new Set(),
      resolvedNames: resolved,
      ranges: [{ from: 0, to: 30 }],
    });
    expect(specs.length).toBeGreaterThan(0);
    expect(Math.max(...specs.map(specEnd))).toBeLessThanOrEqual(40);
    expect(text).toBe(before);
  });

  test("244-line note scans fast", () => {
    const text = Array.from(
      { length: 244 },
      (_, i) => `- Item ${i} [[Hypothyroidism]] **bold** #endo`,
    ).join("\n");
    const start = performance.now();
    const specs = scan(text);
    expect(specs.length).toBeGreaterThan(244);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe("live-preview tables", () => {
  const tableOf = (text: string, cursorLines: number[] = []): LpTable => {
    const spec = scan(text, cursorLines).find((s) => s.kind === "table");
    if (spec?.kind !== "table") throw new Error("no table spec");
    return spec.table;
  };
  const texts = (cells: { text: string }[]) => cells.map((c) => c.text);

  test("parse: header, alignment, rows, cell source positions", () => {
    const text =
      "Intro\n\n| Drug | Dose | Note |\n|:---|:---:|---:|\n| LT4 | 1.6 | daily |\n\nAfter\n";
    const table = tableOf(text);
    expect(texts(table.header)).toEqual(["Drug", "Dose", "Note"]);
    expect(table.aligns).toEqual(["left", "center", "right"]);
    expect(table.rows.map(texts)).toEqual([["LT4", "1.6", "daily"]]);
    for (const cell of [...table.header, ...table.rows.flat()])
      expect(text.slice(cell.from, cell.to)).toBe(cell.text);
    expect(table.listMarker).toBe(false);
  });

  test("no outer pipes, table at note start and end without newline", () => {
    const text = "Drug | Dose\n--- | ---\nLT4 | 1.6";
    const table = tableOf(text);
    expect(texts(table.header)).toEqual(["Drug", "Dose"]);
    expect(table.aligns).toEqual([null, null]);
    expect(table.rows.map(texts)).toEqual([["LT4", "1.6"]]);
  });

  test("escaped pipes and code-span pipes are not delimiters", () => {
    const text =
      "| Sign | Meaning |\n|---|---|\n| a \\| b | `x|y` |\n";
    const table = tableOf(text);
    expect(table.rows.map(texts)).toEqual([["a \\| b", "`x|y`"]]);
    expect(parseCellInline("a \\| b", resolved)).toEqual([
      { type: "text", text: "a | b" },
    ]);
    expect(parseCellInline("`x|y`", resolved)).toEqual([
      { type: "code", text: "x|y" },
    ]);
  });

  test("ragged rows pad and truncate visually only", () => {
    const text =
      "| A | B | C |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 |\n";
    const before = text;
    const table = tableOf(text);
    expect(table.rows.map(texts)).toEqual([
      ["1", "", ""],
      ["1", "2", "3"],
    ]);
    // Padded cells point at the end of their source row.
    const padded = table.rows[0]?.[1];
    expect(padded && text.slice(padded.from, padded.to)).toBe("");
    expect(text).toBe(before);
  });

  test("table inside a list item (Nitrates shape)", () => {
    const text =
      "- Nitrates\n\t- | Dinitrate | Mononitrate |\n\t  |---|---|\n\t  | BD | OD |\n- Next\n";
    const table = tableOf(text);
    expect(texts(table.header)).toEqual(["Dinitrate", "Mononitrate"]);
    expect(table.rows.map(texts)).toEqual([["BD", "OD"]]);
    expect(table.listMarker).toBe(true);
    expect(table.indentCols).toBeGreaterThan(0);
    for (const cell of table.header)
      expect(text.slice(cell.from, cell.to)).toBe(cell.text);
  });

  test("indented table without a list marker", () => {
    const text = "- Point\n\t| A | B |\n\t|---|---|\n\t| 1 | 2 |\n";
    const table = tableOf(text);
    expect(texts(table.header)).toEqual(["A", "B"]);
    expect(table.listMarker).toBe(false);
    expect(table.indentCols).toBe(4);
  });

  test("malformed separator stays source, no widget", () => {
    for (const text of [
      "| A | B | C |\n|---|---|\n| 1 | 2 | 3 |\n", // count mismatch
      "| A | B |\n|===|===|\n| 1 | 2 |\n", // not dashes
      "| A | B |\n| - x | --- |\n| 1 | 2 |\n", // junk in delimiter
      "Just | a pipe\nnot a separator\n",
    ]) {
      expect(scan(text).filter((s) => s.kind === "table")).toHaveLength(0);
    }
  });

  test("cursor on any table line, or selection spanning it, reveals source", () => {
    const text = "Before\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nAfter\n";
    for (const lines of [[2], [3], [4], [0, 1, 2, 3, 4, 5, 6]]) {
      const specs = scan(text, lines);
      expect(specs.filter((s) => s.kind === "table")).toHaveLength(0);
      expect(
        specs.filter(
          (s) => s.kind === "line" && s.className === "lp-table-line",
        ),
      ).toHaveLength(3);
    }
    expect(scan(text, [0]).filter((s) => s.kind === "table")).toHaveLength(1);
    expect(scan(text, [6]).filter((s) => s.kind === "table")).toHaveLength(1);
  });

  test("body rows stop at blank line, heading and list item", () => {
    const text =
      "| A | B |\n|---|---|\n| 1 | 2 |\n- item | not a row\n\n| C | D |\n|---|---|\n| 3 | 4 |\n## Head | x\n";
    const tables = scan(text).filter((s) => s.kind === "table");
    expect(tables).toHaveLength(2);
    const first = tables[0];
    expect(first?.kind === "table" && first.table.rows).toHaveLength(1);
  });

  test("viewport edge: table above viewport emits nothing inside it", () => {
    const text =
      "| A | **B** |\n|---|---|\n| **1** | 2 |\n\n" +
      Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const bodyFrom = text.indexOf("| **1**");
    const specs = scanLivePreview(text, {
      cursorLines: new Set(),
      resolvedNames: resolved,
      ranges: [{ from: bodyFrom, to: bodyFrom + 10 }],
    });
    // The table intersects the range, so its widget spec is emitted;
    // no inline hide/mark specs leak into the replaced range.
    expect(specs.filter((s) => s.kind === "table")).toHaveLength(1);
    expect(specs.filter((s) => s.kind === "hide")).toHaveLength(0);
    const far = scanLivePreview(text, {
      cursorLines: new Set(),
      resolvedNames: resolved,
      ranges: [{ from: text.length - 10, to: text.length }],
    });
    expect(far.filter((s) => s.kind === "table")).toHaveLength(0);
  });

  test("wide table parses all columns", () => {
    const cols = Array.from({ length: 12 }, (_, i) => `C${i}`);
    const text = `| ${cols.join(" | ")} |\n|${cols.map(() => "---").join("|")}|\n| ${cols.map(() => "x").join(" | ")} |\n`;
    const table = tableOf(text);
    expect(table.header).toHaveLength(12);
    expect(table.rows[0]).toHaveLength(12);
  });

  test("cell inline: emphasis, code, highlight, links, tags, br", () => {
    const nodes = parseCellInline(
      "**bold *em*** `code` ==key== ~~old~~ [guide](https://example.com) #endo<br>next",
      resolved,
    );
    expect(nodes.map((n) => n.type)).toEqual([
      "strong",
      "text",
      "code",
      "text",
      "highlight",
      "text",
      "strike",
      "text",
      "link",
      "text",
      "tag",
      "br",
      "text",
    ]);
    const strong = nodes[0];
    expect(
      strong?.type === "strong" && strong.children.map((c) => c.type),
    ).toEqual(["text", "em"]);
    const link = nodes.find((n) => n.type === "link");
    expect(link?.type === "link" && link.href).toBe("https://example.com");
  });

  test("cell inline: wikilink chips, escaped alias pipe, broken muted", () => {
    expect(parseCellInline("[[Hypothyroidism]]", resolved)).toEqual([
      { type: "wiki", label: "Hypothyroidism", resolved: true },
    ]);
    expect(
      parseCellInline("[[Graves' disease\\|Graves]]", resolved),
    ).toEqual([{ type: "wiki", label: "Graves", resolved: true }]);
    expect(parseCellInline("[[Nope]]", resolved)).toEqual([
      { type: "wiki", label: "Nope", resolved: false },
    ]);
  });

  test("cell inline: raw HTML is inert text, never markup", () => {
    const nodes = parseCellInline(
      '<script>alert(1)</script> <b>bold</b> [x](javascript:alert(1))',
      resolved,
    );
    expect(JSON.stringify(nodes)).not.toContain("script");
    expect(nodes.some((n) => n.type === "link")).toBe(false);
    expect(
      nodes.some(
        (n) => n.type === "element" && n.tag === "b",
      ),
    ).toBe(true);
  });
});

describe("completion", () => {
  const sources = {
    notes: [
      { title: "Hypothyroidism", aliases: ["Underactive thyroid"] },
      { title: "Hyperthyroidism", aliases: [] },
      { title: "Gestational diabetes", aliases: ["GDM"] },
    ],
    assets: [
      { path: "assets/scan.png" },
      { path: "clinical/scan.png" },
      { path: "assets/diagram.jpg" },
    ],
    tags: [
      { tag: "endo", count: 12 },
      { tag: "review/2027", count: 3 },
    ],
  };

  test("context detection: wikilink, asset, tag, closed", () => {
    expect(detectCompletion("see [[hypo")).toEqual({
      kind: "wikilink",
      query: "hypo",
      fromInLine: 4,
    });
    expect(detectCompletion("![[sc")?.kind).toBe("asset");
    expect(detectCompletion("plan #en")).toEqual({
      kind: "tag",
      query: "en",
      fromInLine: 5,
    });
    expect(detectCompletion("see [[Hypothyroidism]] and")).toBeNull();
    expect(detectCompletion("see [[Hypothyroidism|hyp")).toBeNull();
    expect(detectCompletion("## Heading")).toBeNull();
  });

  test("wikilink items rank prefix first, alias inserts alias form", () => {
    const items = completionItems(
      { kind: "wikilink", query: "hyp", fromInLine: 0 },
      sources,
    );
    expect(items[0]?.label).toBe("Hypothyroidism");
    const alias = completionItems(
      { kind: "wikilink", query: "gdm", fromInLine: 0 },
      sources,
    );
    expect(alias[0]?.insert).toBe("[[Gestational diabetes|GDM]]");
  });

  test("asset items use full path only when basename is ambiguous", () => {
    const items = completionItems(
      { kind: "asset", query: "scan", fromInLine: 0 },
      sources,
    );
    expect(items.map((i) => i.insert)).toContain("![[assets/scan.png]]");
    const unique = completionItems(
      { kind: "asset", query: "diagram", fromInLine: 0 },
      sources,
    );
    expect(unique[0]?.insert).toBe("![[diagram.jpg]]");
  });

  test("tag items and applyCompletion", () => {
    const items = completionItems(
      { kind: "tag", query: "en", fromInLine: 5 },
      sources,
    );
    expect(items[0]?.insert).toBe("#endo ");
    const applied = applyCompletion("plan #en", 5, 8, items[0]!);
    expect(applied.text).toBe("plan #endo ");
    expect(applied.cursor).toBe(11);
  });

  test("collectTags counts across bodies", () => {
    expect(collectTags(["#endo #review/2027", "again #endo", undefined])).toEqual([
      { tag: "endo", count: 2 },
      { tag: "review/2027", count: 1 },
    ]);
  });
});

describe("image pipeline", () => {
  test("scaling and format choice", () => {
    expect(scaledDimensions(4800, 2400)).toEqual({ width: 2400, height: 1200 });
    expect(scaledDimensions(800, 600)).toEqual({ width: 800, height: 600 });
    expect(chooseFormat({ sourceType: "image/jpeg", hasAlpha: false })).toBe("jpeg");
    expect(chooseFormat({ sourceType: "image/png", hasAlpha: false })).toBe("png");
    expect(chooseFormat({ sourceType: "image/webp", hasAlpha: true })).toBe("png");
    expect(chooseFormat({ sourceType: "image/gif", hasAlpha: false })).toBe("passthrough");
  });

  test("filename shape and hash stability", async () => {
    const name = imageFilename(
      "hypothyroidism",
      new Date(2026, 11, 16, 17, 30, 5),
      "abcd1234",
      "jpg",
    );
    expect(name).toBe("hypothyroidism-20261216-173005-abcd1234.jpg");
    expect(await hash8(new Uint8Array([1, 2, 3]))).toBe(
      await hash8(new Uint8Array([1, 2, 3])),
    );
    expect(await hash8(new Uint8Array([1, 2, 3]))).toHaveLength(8);
  });

  function fakeCanvas(alpha: boolean): (w: number, h: number) => CanvasLike {
    return (width, height) => ({
      width,
      height,
      getContext: () => ({
        fillStyle: "",
        fillRect: () => {},
        drawImage: () => {},
        getImageData: () => {
          const data = new Uint8ClampedArray(width * height * 4).fill(255);
          if (alpha && data.length > 3) data[3] = 0;
          return { data };
        },
      }),
      toBlob: (cb, type) => cb(new Blob([new Uint8Array(64)], { type })),
    });
  }

  test("photo becomes downscaled JPEG in assets/", async () => {
    const file = new File([new Uint8Array(10)], "IMG_1.jpg", {
      type: "image/jpeg",
    });
    const processed = await processImageFile(file, "hypothyroidism", {
      decode: async () => ({ width: 4032, height: 3024 }),
      createCanvas: fakeCanvas(false),
      now: () => new Date(2026, 11, 16, 17, 30, 5),
    });
    expect(processed.mime).toBe("image/jpeg");
    expect(processed.width).toBe(2400);
    expect(processed.path).toMatch(
      /^assets\/hypothyroidism-20261216-173005-[0-9a-f]{8}\.jpg$/,
    );
  });

  test("transparent webp stays PNG; opaque webp becomes JPEG", async () => {
    const file = new File([new Uint8Array(10)], "diagram.webp", {
      type: "image/webp",
    });
    const deps = (alpha: boolean) => ({
      decode: async () => ({ width: 1000, height: 800 }),
      createCanvas: fakeCanvas(alpha),
    });
    expect((await processImageFile(file, "note", deps(true))).mime).toBe(
      "image/png",
    );
    expect((await processImageFile(file, "note", deps(false))).mime).toBe(
      "image/jpeg",
    );
  });

  test("HEIC decode failure is named, nothing inserted", async () => {
    const file = new File([new Uint8Array(10)], "IMG_2.HEIC", {
      type: "image/heic",
    });
    await expect(
      processImageFile(file, "note", {
        decode: async () => {
          throw new Error("decode failed");
        },
        createCanvas: fakeCanvas(false),
      }),
    ).rejects.toThrow(/HEIC photo this browser cannot read/);
  });

  test("referenced pending filter and embed removal", () => {
    const pending = [{ filename: "a-1.jpg" }, { filename: "b-2.png" }];
    expect(referencedPending("x ![[a-1.jpg]] y", pending)).toEqual([
      { filename: "a-1.jpg" },
    ]);
    expect(
      removeEmbedReference("Before\n\n![[a-1.jpg]]\n\nAfter\n", "a-1.jpg"),
    ).toBe("Before\n\nAfter\n");
    expect(removeEmbedReference("keep ![[b-2.png]]\n", "a-1.jpg")).toBe(
      "keep ![[b-2.png]]\n",
    );
  });
});
