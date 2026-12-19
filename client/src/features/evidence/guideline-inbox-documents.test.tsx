/* Guideline inbox + Documents (audit P1-11): token-styled
 * sections (no inline styles), loading distinct from empty,
 * humanised dates/status, and the single Extract confirm whose
 * re-extract label names replacing rows + Copilot credit.
 * Load/action error + Retry and double-tap guards are verified in
 * the preview harness (ux5-* screenshots + checks).
 * Run: bun test guideline-inbox-documents.test.tsx */
import {
  DocumentsPanel,
  documentStatusLabel,
  extractConfirmLabel,
  isExtracted,
} from "./documents-panel";
import { EvidenceInbox, formatPublishedDate } from "./evidence-inbox";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

describe("guideline inbox + Documents presentation", () => {
  test("inbox: styled section, loading is not 'Nothing new'", () => {
    const html = renderToString(<EvidenceInbox />);
    expect(html).toContain('class="guideline-section"');
    expect(html).toContain("New guidelines");
    expect(html).toContain("Loading new guidelines…");
    expect(html).not.toContain("Nothing new.");
    expect(html).not.toContain("style=");
  });

  test("documents: styled section, intake, loading is not empty", () => {
    const html = renderToString(<DocumentsPanel />);
    expect(html).toContain('class="guideline-section"');
    expect(html).toContain("Documents");
    expect(html).toContain("Upload PDF");
    expect(html).toContain("Loading documents…");
    expect(html).not.toContain("No documents ingested yet.");
    expect(html).not.toContain("style=");
  });

  test("published dates are humanised, junk passes through", () => {
    expect(formatPublishedDate("2026-12-02")).toBe("2 Dec 2026");
    expect(formatPublishedDate("2026-11-18T00:00:00Z")).toBe("18 Nov 2026");
    expect(formatPublishedDate(null)).toBeNull();
    expect(formatPublishedDate("in press")).toBe("in press");
  });

  test("document status is humanised", () => {
    expect(documentStatusLabel("parsed")).toBe("Ready to extract");
    expect(documentStatusLabel("extracted")).toBe("Extracted");
    expect(documentStatusLabel("extracted-empty")).toBe("Extracted — none found");
    expect(documentStatusLabel("failed")).toBe("Failed");
    expect(isExtracted("extracted")).toBe(true);
    expect(isExtracted("parsed")).toBe(false);
  });

  test("one Extract confirm; re-extract names rows + credit", () => {
    expect(extractConfirmLabel("parsed", true)).toBe(
      "Extract — may use Copilot credit? Tap again",
    );
    expect(extractConfirmLabel("parsed", false)).toBe(
      "Extract recommendations? Tap again",
    );
    expect(extractConfirmLabel("extracted", true)).toBe(
      "Re-extract — replaces rows, may use Copilot credit? Tap again",
    );
    expect(extractConfirmLabel("extracted-empty", false)).toBe(
      "Re-extract — replaces extracted rows? Tap again",
    );
  });
});
