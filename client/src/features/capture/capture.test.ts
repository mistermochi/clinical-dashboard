/* Capture-to-note: parse, metadata (mocked fetch), suggest,
 * duplicate, insert block, derived cited-sources scan.
 * Run: bun test capture.test.ts */
import {
  captureBlock,
  crossrefWorkToItem,
  duplicateInNote,
  evidenceSourceLabel,
  fetchCaptureMetadata,
  landmarkForUrl,
  normalizeUrl,
  parseCaptureInput,
  scanCitedSources,
  shareParamsFromSearch,
  sharePrefill,
  shortcutUrlTemplate,
  suggestNotes,
  webCaptureItem,
  type CaptureFetcher,
  type SuggestableNote,
} from "./capture";
import { appendReferencesToNote } from "../../github/frontmatter";

import { describe, expect, test } from "vitest";

describe("parseCaptureInput", () => {
  test("bare DOI, doi: prefix, and doi.org URL", () => {
    expect(parseCaptureInput("10.1093/eurheartj/ehae176").kind).toBe("doi");
    expect(parseCaptureInput("doi:10.1000/XYZ123").doi).toBe("10.1000/xyz123");
    const viaUrl = parseCaptureInput("https://doi.org/10.1000/abc.");
    expect(viaUrl.kind).toBe("doi");
    expect(viaUrl.doi).toBe("10.1000/abc");
  });

  test("PMID bare, labelled, and PubMed URL", () => {
    expect(parseCaptureInput("38123456").pmid).toBe("38123456");
    expect(parseCaptureInput("PMID: 38123456").kind).toBe("pmid");
    expect(
      parseCaptureInput("https://pubmed.ncbi.nlm.nih.gov/38123456/").pmid,
    ).toBe("38123456");
  });

  test("URL with shared prose keeps the prose as quote", () => {
    const parsed = parseCaptureInput(
      "Start anticoagulation when CHA2DS2-VA is 2 or more in most patients https://www.nice.org.uk/guidance/ng196",
    );
    expect(parsed.kind).toBe("url");
    expect(parsed.url).toContain("nice.org.uk");
    expect(parsed.quote).toContain("anticoagulation");
  });

  test("plain selected text is a quote", () => {
    const parsed = parseCaptureInput("  SGLT2 inhibitors reduce HF admission. ");
    expect(parsed.kind).toBe("quote");
    expect(parsed.quote).toContain("SGLT2");
  });

  test("share params prefill, URL inside text not duplicated", () => {
    const share = shareParamsFromSearch(
      "?title=AF%20guideline&text=see%20https%3A%2F%2Fexample.org%2Faf&url=https%3A%2F%2Fexample.org%2Faf",
    );
    expect(share?.title).toBe("AF guideline");
    const prefill = sharePrefill(share as NonNullable<typeof share>);
    expect(prefill.input.match(/example\.org/g)?.length).toBe(1);
    expect(prefill.titleHint).toBe("AF guideline");
    expect(shareParamsFromSearch("")).toBeNull();
    expect(shortcutUrlTemplate("https://panel.example/x?y=1")).toBe(
      "https://panel.example/x?title=[Title]&text=[Text]&url=[URL]",
    );
  });
});

const CROSSREF_MESSAGE = {
  title: ["2024 ESC Guidelines for the management of atrial fibrillation"],
  "container-title": ["European Heart Journal"],
  author: [
    { family: "Van Gelder", given: "Isabelle C" },
    { family: "Rienstra", given: "Michiel" },
  ],
  published: { "date-parts": [[2024, 9, 29]] },
  volume: "45",
  issue: "36",
  page: "3314-3414",
  type: "journal-article",
  abstract: "<jats:p>Atrial fibrillation care.</jats:p>",
  subject: ["Cardiology"],
};

describe("metadata", () => {
  test("Crossref work maps to citation fields", () => {
    const item = crossrefWorkToItem(CROSSREF_MESSAGE, "10.1093/eurheartj/ehae176");
    expect(item.title).toContain("atrial fibrillation");
    expect(item.journal).toBe("European Heart Journal");
    expect(item.authorList).toEqual(["Van Gelder IC", "Rienstra M"]);
    expect(item.year).toBe("2024");
    expect(item.abstract).toBe("Atrial fibrillation care.");
  });

  test("DOI capture fetches Crossref and passes the retraction gate", async () => {
    const fetcher: CaptureFetcher = async () => ({
      message: CROSSREF_MESSAGE,
    });
    const meta = await fetchCaptureMetadata(
      parseCaptureInput("10.1093/eurheartj/ehae176"),
      { fetcher },
    );
    expect(meta.item.journal).toBe("European Heart Journal");
    expect(meta.gate).toEqual({ flagged: false, label: null });
    expect(meta.warning).toBeNull();
  });

  test("retraction notice flags the gate", async () => {
    const fetcher: CaptureFetcher = async () => ({
      message: {
        ...CROSSREF_MESSAGE,
        "updated-by": [{ type: "retraction", label: "Retraction" }],
      },
    });
    const meta = await fetchCaptureMetadata(
      parseCaptureInput("10.1000/retracted"),
      { fetcher },
    );
    expect(meta.gate?.flagged).toBe(true);
    expect(meta.gate?.label).toContain("Retraction");
  });

  test("Crossref failure degrades to manual item with warning", async () => {
    const fetcher: CaptureFetcher = async () => {
      throw new Error("offline");
    };
    const meta = await fetchCaptureMetadata(
      parseCaptureInput("10.1000/abc", "Shared title"),
      { fetcher },
    );
    expect(meta.item.title).toBe("Shared title");
    expect(meta.warning).toContain("Crossref");
    expect(meta.gate?.flagged).toBe(true);
  });

  test("PMID capture parses PubMed efetch XML", async () => {
    const xml = `<PubmedArticle><PMID Version="1">38123456</PMID>
      <ArticleTitle>Metformin and contrast: a review.</ArticleTitle>
      <Title>Diabetes Care</Title><Year>2024</Year><Month>Jan</Month>
      <Author><LastName>Smith</LastName><Initials>J</Initials></Author>
      <ELocationID EIdType="doi">10.2337/dc24-0001</ELocationID>
      <PublicationType>Review</PublicationType></PubmedArticle>`;
    const fetcher: CaptureFetcher = async (url) =>
      url.includes("efetch") ? xml : { message: {} };
    const meta = await fetchCaptureMetadata(parseCaptureInput("38123456"), {
      fetcher,
    });
    expect(meta.item.title).toBe("Metformin and contrast: a review");
    expect(meta.item.doi).toBe("10.2337/dc24-0001");
    expect(meta.gate?.flagged).toBe(false);
  });

  test("guideline URL resolves through the landmark registry", () => {
    const entry = landmarkForUrl(
      "https://professional.diabetes.org/standards-of-care/",
    );
    expect(entry?.issuer).toBe("American Diabetes Association");
    const item = webCaptureItem(
      "https://professional.diabetes.org/standards-of-care",
      "",
    );
    expect(item.registry).toBe(true);
    expect(item.title).toContain("Standards of Care");
  });

  test("unknown webpage keeps domain as issuer, title editable", async () => {
    const meta = await fetchCaptureMetadata(
      parseCaptureInput("https://example.org/some-page"),
    );
    expect(meta.item.issuer).toBe("example.org");
    expect(meta.warning).toContain("name it");
  });
});

const NOTES: SuggestableNote[] = [
  {
    slug: "atrial-fibrillation",
    title: "Atrial fibrillation",
    repoPath: "clinical/condition/cardio/Atrial fibrillation.md",
    aliases: ["AF"],
    keywords: "anticoagulation stroke",
  },
  {
    slug: "hypertension",
    title: "Hypertension",
    repoPath: "clinical/condition/cardio/Hypertension.md",
    aliases: ["HTN"],
    keywords: "blood pressure",
  },
  {
    slug: "type-2-diabetes",
    title: "Type 2 diabetes",
    repoPath: "clinical/condition/endo/Type 2 diabetes.md",
    aliases: ["T2DM"],
    keywords: "metformin",
  },
];

describe("suggestNotes", () => {
  test("title match outranks shared words, reasons shown", () => {
    const item = crossrefWorkToItem(CROSSREF_MESSAGE, "10.1/x");
    const suggestions = suggestNotes(item, "", NOTES);
    expect(suggestions[0]?.note.slug).toBe("atrial-fibrillation");
    expect(suggestions[0]?.reasons.join(" ")).toContain("Title match");
  });

  test("MeSH descriptor equal to a note title suggests it", () => {
    const item = {
      ...crossrefWorkToItem({ title: ["Rate control strategies"] }, "10.1/y"),
      meshMajor: ["Atrial Fibrillation"],
    };
    const suggestions = suggestNotes(item, "", NOTES);
    expect(suggestions[0]?.note.slug).toBe("atrial-fibrillation");
    expect(suggestions[0]?.reasons.join(" ")).toContain("MeSH");
  });

  test("no match, no suggestions", () => {
    const item = crossrefWorkToItem(
      { title: ["Quantum tunnelling in semiconductors"] },
      "10.1/z",
    );
    expect(suggestNotes(item, "", NOTES)).toEqual([]);
  });
});

describe("duplicate + insert", () => {
  const item = crossrefWorkToItem(CROSSREF_MESSAGE, "10.1093/eurheartj/ehae176");

  test("duplicate DOI named; fresh note passes", () => {
    expect(
      duplicateInNote("- [x](https://doi.org/10.1093/eurheartj/ehae176)", item),
    ).toContain("Already cited");
    expect(duplicateInNote("# Note\n\nNothing here.", item)).toBeNull();
  });

  test("duplicate URL ignores tracking params and trailing slash", () => {
    const web = webCaptureItem("https://example.org/guide", "Guide");
    expect(
      duplicateInNote("- [Guide](https://example.org/guide/?utm_source=x)", web),
    ).toContain("same URL");
    expect(normalizeUrl("https://EXAMPLE.org/guide/")).toBe(
      "https://example.org/guide",
    );
  });

  test("block carries reference, quote, why; lands in References", () => {
    const block = captureBlock(item, {
      quote: "Anticoagulate at CHA2DS2-VA ≥ 2.",
      why: "Changes my threshold",
    });
    expect(block).toContain("doi.org/10.1093/eurheartj/ehae176");
    expect(block).toContain("> Anticoagulate");
    expect(block).toContain("Why saved: Changes my threshold");
    const raw = "# Atrial fibrillation\n\n## Management\n\nRate control.\n";
    const inserted = appendReferencesToNote(raw, [block]);
    expect(inserted.added).toBe(1);
    expect(inserted.text).toContain("## References");
    expect(inserted.text.indexOf("## References")).toBeGreaterThan(
      inserted.text.indexOf("Rate control."),
    );
    // Second insert of the same source is a no-op duplicate.
    expect(appendReferencesToNote(inserted.text, [block]).added).toBe(0);
  });

  test("quote-only block is a dated bold title", () => {
    const block = captureBlock(
      { ...item, url: "", doi: null, pmid: null, title: "Ward round pearl" },
      { quote: "Check orthostatics.", today: "2026-12-16" },
    );
    expect(block).toContain("**Ward round pearl** (captured 2026-12-16)");
    expect(block).toContain("> Check orthostatics.");
  });

  test("evidence source label carries the DOI", () => {
    expect(evidenceSourceLabel(item)).toContain("(doi:10.1093/eurheartj/ehae176)");
  });
});

describe("scanCitedSources", () => {
  test("groups by DOI/URL with backlinks, skips unloaded bodies", () => {
    const sources = scanCitedSources([
      {
        slug: "af",
        title: "Atrial fibrillation",
        repoPath: "clinical/AF.md",
        text: [
          "## References",
          "- Van Gelder IC. [2024 ESC AF guideline](https://doi.org/10.1093/eurheartj/ehae176). *EHJ* 2024.",
          "  - DOI: [10.1093/eurheartj/ehae176](https://doi.org/10.1093/eurheartj/ehae176)",
          "- NICE. [AF guideline](https://www.nice.org.uk/guidance/ng196).",
        ].join("\n"),
      },
      {
        slug: "stroke",
        title: "Stroke",
        repoPath: "clinical/Stroke.md",
        text: "- [ESC AF](https://doi.org/10.1093/eurheartj/ehae176)",
      },
      { slug: "x", title: "Unloaded", repoPath: "clinical/X.md", text: null },
    ]);
    const doi = sources.find((s) => s.doi === "10.1093/eurheartj/ehae176");
    expect(doi?.citing.map((c) => c.title)).toEqual([
      "Atrial fibrillation",
      "Stroke",
    ]);
    expect(doi?.label).toContain("2024 ESC AF guideline");
    const nice = sources.find((s) => s.url.includes("nice.org.uk"));
    expect(nice?.citing).toHaveLength(1);
    expect(sources).toHaveLength(2);
  });
  test("re-scans a note whose body text changed, caches unchanged ones", () => {
    const base = {
      slug: "cache-note",
      title: "Cache note",
      repoPath: "clinical/CacheNote.md",
    };
    const first = scanCitedSources([
      { ...base, text: "- A. Paper. doi:10.1000/first.1" },
    ]);
    expect(first.map((s) => s.doi)).toEqual(["10.1000/first.1"]);
    const second = scanCitedSources([
      { ...base, text: "- B. Paper. doi:10.1000/second.2" },
    ]);
    expect(second.map((s) => s.doi)).toEqual(["10.1000/second.2"]);
    const again = scanCitedSources([
      { ...base, text: "- B. Paper. doi:10.1000/second.2" },
    ]);
    expect(again).toEqual(second);
  });

});
