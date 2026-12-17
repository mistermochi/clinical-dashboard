/* Round-trip gate (editor Phase 1): open -> save with no edit must be
 * byte-identical. The corpus mirrors the vault dialect measured in the
 * editor plan (tab-indented lists, wikilinks, tables incl. in lists,
 * Logseq properties/block refs, footnotes, raw HTML, frontmatter,
 * bare-filename images, callouts, highlights, math, code fences).
 * CodeMirror's document is the source text, so this holds by
 * construction; the gate exists to catch any future extension or
 * transform that breaks it. Run: bun test roundtrip.test.ts
 * (Known normalization, same as the old textarea: CRLF -> LF.) */
import { applyFormat } from "./format";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { describe, expect, test } from "bun:test";

const FIXTURES: Record<string, string> = {
  "tab-indented nested list":
    "## Causes\n\n- Primary\n\t- Autoimmune\n\t\t- Hashimoto thyroiditis\n\t- Iodine deficiency\n- Secondary\n\t- Pituitary disease\n",
  "wikilinks with alias and heading":
    "See [[Hypothyroidism]], [[Graves' disease|Graves]] and [[Atrial fibrillation#Rate control]].\n",
  "table with alignment and escaped pipe":
    "| Drug | Dose |\n|:-----|-----:|\n| Levothyroxine | 1.6 mcg/kg \\| adjust |\n| Liothyronine | 5 mcg |\n",
  "table inside a list":
    "- Investigations\n\t| Test | Result |\n\t|---|---|\n\t| TSH | 8.2 |\n- Plan\n",
  "logseq properties and block ref":
    "id:: 63f2a1b2-0000-4000-8000-000000000001\ncollapsed:: true\n- Point ((63f2a1b2-0000-4000-8000-000000000002))\n- {{embed ((63f2a1b2-0000-4000-8000-000000000003))}}\n",
  footnotes:
    "TSH rises first.[^1] Free T4 falls later.[^tsh]\n\n[^1]: Subclinical disease.\n[^tsh]: Assay interference possible.\n",
  "raw html":
    "Before\n\n<div class=\"note\">\n  <strong>Caution</strong><br>\n  Check <em>adrenal</em> function &amp; cortisol.\n</div>\n\nAfter\n",
  frontmatter:
    "---\nid: hypothyroidism\nspecialty: endo\ndepth: core\nvolatility: medium\nstatus: active\naliases:\n  - Underactive thyroid\n  - \"Myxoedema\"\nevidence_sources: []\nreview_due: 2027-01-04\ncustom_field: keep me # comment\n---\n\nBody starts here.\n",
  "bare-filename image embed":
    "![[image_1673934727933_0.png]]\n\n![[scan.png|400]] and ![alt text](assets/diagram.jpg)\n",
  checkboxes:
    "- [ ] Check TSH\n- [x] Start levothyroxine\n\t- [ ] Recheck in 6 weeks\n",
  callout:
    "> [!warning] Pregnancy\n> Increase dose by 30% on confirmation.\n> [!note]- Folded\n> Hidden detail.\n",
  "highlight math and tags":
    "==Key point== $TSH > 10$ #endo #review/2027 %%private comment%%\n",
  "code fence with tabs":
    "```\n\tindented\tcode\n  spaces kept\n```\n\nInline `code_span` here.\n",
  "headings and hr":
    "# Title\n\n## Section\n\n### Sub\n\n---\n\nSetext heading\n==============\n",
  "emphasis soup":
    "**bold** *italic* ***both*** ~~struck~~ __also bold__ _also italic_ **nested *em* inside**\n",
  "links and autolinks":
    "[RACGP](https://www.racgp.org.au) <https://example.com/a?b=1&c=2> www.example.com\n",
  "blockquote nested list":
    "> Quote line\n> - item one\n>\t- nested\n>\n> Second paragraph\n",
  "trailing spaces and blank lines":
    "Line with trailing spaces   \n\n\n\nAfter three blanks\nNo trailing newline at end",
  "unicode and emoji-free clinical text":
    "甲狀腺功能低下 — dose 25 µg, β-blocker, ≥ 10 mIU/L, 37.5 °C, naïve café.\n",
  "numbered list restart":
    "1. First\n2. Second\n\nInterruption.\n\n1. Restarted\n2. Again\n",
  "definition-ish colon lines":
    "dose:: 5 mg daily\nfrequency:: mane\n\nRegular: colon line.\n",
  "empty and whitespace only": "\n\n\t\n",
  "single line no newline": "Just one line",
  "long note mixed":
    "---\nid: mixed\n---\n\n## Presentation\n\n- Fatigue\n\t- Worse in morning\n- Weight gain [[Obesity]]\n\n| Test | Value |\n|---|---|\n| TSH | 12 |\n\n> [!tip] Pearl\n> Check [[Adrenal insufficiency]] first.[^1]\n\n- [ ] Repeat TFTs\n\n![[image_123.png]]\n\n[^1]: Before starting thyroxine.\n",
};

describe("round-trip gate: open -> save, no edit", () => {
  for (const [name, source] of Object.entries(FIXTURES)) {
    test(name, () => {
      const state = EditorState.create({
        doc: source,
        extensions: [markdown({ base: markdownLanguage, completeHTMLTags: false })],
      });
      expect(state.doc.toString()).toBe(source);
    });
  }

  test("corpus size", () => {
    expect(Object.keys(FIXTURES).length).toBeGreaterThanOrEqual(20);
  });
});

describe("toolbar transforms", () => {
  test("bold wraps and unwraps", () => {
    const wrapped = applyFormat("check tsh now", 6, 9, "bold");
    expect(wrapped.text).toBe("check **tsh** now");
    expect(applyFormat(wrapped.text, wrapped.from, wrapped.to, "bold").text).toBe(
      "check tsh now",
    );
  });
  test("italic does not unwrap bold", () => {
    expect(applyFormat("**tsh**", 2, 5, "italic").text).toBe("***tsh***");
  });
  test("wikilink wraps with closing brackets", () => {
    expect(applyFormat("see Obesity", 4, 11, "wikilink").text).toBe(
      "see [[Obesity]]",
    );
    expect(applyFormat("see ", 4, 4, "wikilink").text).toBe("see [[]]");
  });
  test("heading cycles plain -> ## -> ### -> plain", () => {
    const h2 = applyFormat("Plan", 0, 0, "heading");
    expect(h2.text).toBe("## Plan");
    const h3 = applyFormat(h2.text, 0, 0, "heading");
    expect(h3.text).toBe("### Plan");
    expect(applyFormat(h3.text, 0, 0, "heading").text).toBe("Plan");
  });
  test("list toggles preserving tab indent", () => {
    const listed = applyFormat("\tchild", 1, 1, "list");
    expect(listed.text).toBe("\t- child");
    expect(applyFormat(listed.text, 0, listed.text.length, "list").text).toBe(
      "\tchild",
    );
  });
  test("checkbox adds to plain and listed lines, then removes", () => {
    expect(applyFormat("Check TSH", 0, 0, "checkbox").text).toBe(
      "- [ ] Check TSH",
    );
    expect(applyFormat("- Check TSH", 0, 0, "checkbox").text).toBe(
      "- [ ] Check TSH",
    );
    expect(applyFormat("- [x] Done", 0, 10, "checkbox").text).toBe("- Done");
  });
});
