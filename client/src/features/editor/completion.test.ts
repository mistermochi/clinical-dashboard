/* Completion ranking + image pipeline (kept from the old
 * live-preview test suite when CodeMirror was removed). */
import {
  applyCompletion,
  collectTags,
  completionItems,
  completionPopupPosition,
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
import { describe, expect, test } from "bun:test";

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

describe("completionPopupPosition (audit P0-5)", () => {
  const phone = { width: 412, height: 915 };

  test("below the caret when it fits", () => {
    const pos = completionPopupPosition(
      { left: 40, top: 200, bottom: 224 },
      { width: 360, height: 180 },
      phone,
    );
    expect(pos).toEqual({
      left: 40, top: 230, width: 360, maxHeight: 180, placement: "below",
    });
  });

  test("flips above at the note end instead of running off-screen", () => {
    // Audit repro: caret near the bottom of a 915px viewport.
    const pos = completionPopupPosition(
      { left: 26, top: 860, bottom: 886 },
      { width: 360, height: 180 },
      phone,
    );
    expect(pos.placement).toBe("above");
    expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(915 - 8);
    expect(pos.top).toBeGreaterThanOrEqual(8);
  });

  test("clamps horizontally and caps width to the viewport", () => {
    const pos = completionPopupPosition(
      { left: 390, top: 200, bottom: 224 },
      { width: 520, height: 120 },
      phone,
    );
    expect(pos.width).toBe(412 - 16);
    expect(pos.left).toBe(8);
    expect(pos.left + pos.width).toBeLessThanOrEqual(412 - 8);
  });

  test("keyboard-shrunk visual viewport: capped, internally scrollable", () => {
    const pos = completionPopupPosition(
      { left: 20, top: 430, bottom: 454 },
      { width: 360, height: 360 },
      { width: 412, height: 500, offsetTop: 0 },
    );
    expect(pos.placement).toBe("above");
    expect(pos.top).toBeGreaterThanOrEqual(8);
    expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(500 - 8);
  });

  test("visualViewport offset is honoured", () => {
    const pos = completionPopupPosition(
      { left: 20, top: 320, bottom: 344 },
      { width: 300, height: 100 },
      { width: 412, height: 500, offsetLeft: 0, offsetTop: 120 },
    );
    expect(pos.top).toBeGreaterThanOrEqual(128);
    expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(620 - 8);
  });
});
