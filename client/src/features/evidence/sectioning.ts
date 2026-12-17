/* Pure sectioning of extracted PDF page text (Phase 2 ingestion).
 * Headings: numbered chapters/sections, ALL-CAPS lines, and
 * Recommendation/Practice Point labels (kept inside their section
 * text for Phase 3 extraction, but a chapter break starts a section). */
export interface PageText { page: number; text: string }
export interface DocSection {
  heading: string; pageStart: number; pageEnd: number; text: string;
}

const HEADING = [
  /^chapter\s+\d+[:.\s]/i,
  /^\d+(\.\d+)?\s+[A-Z][A-Za-z][^.!?]{3,80}$/,
  /^[A-Z][A-Z0-9 ,\-/&()]{8,80}$/,
];

export function isHeading(line: string): boolean {
  const l = line.trim();
  if (l.length < 4 || l.length > 90) return false;
  if (/^(recommendation|practice point)\b/i.test(l)) return false;
  return HEADING.some((re) => re.test(l));
}

export function sectionPages(pages: PageText[]): DocSection[] {
  const sections: DocSection[] = [];
  let cur: DocSection = { heading: "Front matter", pageStart: pages[0]?.page ?? 1, pageEnd: pages[0]?.page ?? 1, text: "" };
  for (const p of pages) {
    cur.text += `[[page:${p.page}]]\n`;
    for (const line of p.text.split("\n")) {
      if (isHeading(line) && cur.text.trim().length > 200) {
        cur.pageEnd = p.page;
        sections.push(cur);
        cur = { heading: line.trim(), pageStart: p.page, pageEnd: p.page, text: `[[page:${p.page}]]\n` };
      } else {
        cur.text += line + "\n";
        cur.pageEnd = p.page;
      }
    }
  }
  if (cur.text.trim()) sections.push(cur);
  return sections.filter((s) => s.text.trim().length > 0);
}

export function classifyParseFailure(totalChars: number, pageCount: number): string | null {
  if (pageCount === 0) return "No pages could be read — the file may be corrupt or not a PDF.";
  if (totalChars < pageCount * 50)
    return "Almost no extractable text — this looks like a scanned/image PDF. OCR is not supported yet; try the publisher text PDF.";
  return null;
}
