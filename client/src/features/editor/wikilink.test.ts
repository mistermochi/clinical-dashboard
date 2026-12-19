import { describe, expect, test } from "bun:test";
import {
  countWikiLinks,
  formatWikiLink,
  parseWikiInner,
  resolveWikiNote,
  splitWikiLinks,
  unescapeWikiLinks,
  wikiLabel,
} from "./wikilink";
import { reconcileMarkdown } from "./reconcile";
import { markdownOffsetForPlainPrefix, vaultEmbedsToWiki } from "./mdx-editor";

describe("wikilink model", () => {
  test("split: plain, alias, embed, heading; escaped/incomplete stay text", () => {
    const segments = splitWikiLinks(
      "See [[GERD]], [[GERD|reflux]], ![[scan.png|400]], [[#Plan]], \\[[literal]], [[typing",
    );
    const wiki = segments.filter((s) => s.kind === "wiki");
    expect(wiki).toHaveLength(4);
    expect(wiki[1]?.kind === "wiki" && wiki[1].parts.alias).toBe("reflux");
    expect(wiki[2]?.kind === "wiki" && wiki[2].parts.embed).toBe(true);
    expect(wiki[3]?.kind === "wiki" && wikiLabel(wiki[3].parts)).toBe("Plan");
  });

  test("raw preserved exactly, canonical format on edit", () => {
    const parts = parseWikiInner(" GERD | reflux ", false, "[[ GERD | reflux ]]");
    expect(parts?.raw).toBe("[[ GERD | reflux ]]");
    expect(formatWikiLink({ embed: false, target: "GERD", alias: "reflux" })).toBe(
      "[[GERD|reflux]]",
    );
    expect(formatWikiLink({ embed: true, target: "scan.png", alias: null })).toBe(
      "![[scan.png]]",
    );
  });

  test("resolve by title, slug, alias, path and .md suffix", () => {
    const notes = [
      { slug: "gerd", title: "GERD", aliases: ["Reflux"] },
      { slug: "rosacea", title: "Rosacea", aliases: [] },
    ];
    expect(resolveWikiNote("clinical/gi/GERD.md", notes)?.slug).toBe("gerd");
    expect(resolveWikiNote("reflux", notes)?.slug).toBe("gerd");
    expect(resolveWikiNote("GERD#Management", notes)?.slug).toBe("gerd");
    expect(resolveWikiNote("Nope", notes)).toBeUndefined();
  });

  test("unescape table-cell wikilinks, code stays literal", () => {
    const serialised =
      "| a | \\[\\[Rosacea]] | \\[\\[Topical\\|steroid]] |\n\n`\\[\\[code]]`\n\n```\n\\[\\[fenced]]\n```\n";
    const out = unescapeWikiLinks(serialised);
    expect(out).toContain("| [[Rosacea]] | [[Topical\\|steroid]] |");
    expect(out).toContain("`\\[\\[code]]`");
    expect(out).toContain("\\[\\[fenced]]");
    expect(countWikiLinks(out)).toBe(2);
  });
});

describe("wikilinks through reconcile", () => {
  const orig =
    "# GERD\n\nSee [[GERD]] and [[Topical Corticosteroid|steroid]] dose <5 mg.\n\n- parent\n\t- tab item [[Rosacea]]\n";

  test("edited block keeps wikilinks unescaped, rest verbatim", () => {
    const ser = orig.replace("dose", "dosage");
    const out = reconcileMarkdown(orig, ser);
    expect(out).toContain("dosage <5 mg");
    expect(out).toContain("[[Topical Corticosteroid|steroid]]");
    expect(out).toContain("\t- tab item [[Rosacea]]");
    expect(out).not.toContain("\\[\\[");
  });

  test("uploaded image serialisation becomes vault embed", () => {
    expect(vaultEmbedsToWiki("![acne-1](vault-embed:acne-1.jpg)")).toBe(
      "![[acne-1.jpg]]",
    );
    expect(vaultEmbedsToWiki("![wound photo](vault-embed:acne-1.jpg)")).toBe(
      "![[acne-1.jpg|wound photo]]",
    );
  });

  test("cursor plain-prefix maps into markdown source", () => {
    const md = "# GERD\n\nSee [[GERD|reflux]] now.\n";
    const offset = markdownOffsetForPlainPrefix(md, "GERD\nSee reflux");
    expect(md.slice(offset)).toContain("]] now");
  });
});
