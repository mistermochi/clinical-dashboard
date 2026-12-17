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
  /^\d{1,2}(\.\d{1,2})?\s+[A-Z][A-Za-z][^.!?]{3,80}$/,
  /^[A-Z][A-Z0-9 ,\-/&()]{8,80}$/,
];

export const WATERMARK_RE = /COPYRIGHT(?:ED)? MATERIAL\s*-\s*DO NOT COPY OR DISTRIBUTE/i;
export function isWatermark(line: string): boolean { return WATERMARK_RE.test(line); }

export function isHeading(line: string): boolean {
  const l = line.trim();
  if (isWatermark(l)) return false;
  if (l.length < 4 || l.length > 90) return false;
  if (/^(recommendation|practice point)\b/i.test(l)) return false;
  // Running heads carry a journal page number; addresses/numbers alone
  // are not headings.
  if (/\s\d{3,4}$/.test(l) && /^[A-Z][A-Z ]+$/.test(l.replace(/\s\d{3,4}$/, ""))) return false;
  if (/^\d+\s+[A-Z][a-z]+\s+(Street|Road|Avenue|Drive)\b/.test(l)) return false;
  if (/^(19|20)\d{2}\b/.test(l)) return false;
  if (/\(\d{3,4}\)/.test(l)) return false;
  if (/^\d{1,2}(\.\d{1,2})?\s/.test(l)) {
    const words = l.replace(/^\d{1,2}(\.\d{1,2})?\s+/, "").split(/\s+/);
    const capped = words.filter((w) => /^[A-Z]/.test(w)).length;
    if (capped < Math.ceil(words.length / 2)) return false;
  }
  return HEADING.some((re) => re.test(l));
}

/** Lines repeated (digits normalised) on many pages are running
 *  heads/footers, not content or headings. */
export function runningHeads(pages: PageText[]): Set<string> {
  const counts = new Map<string, number>();
  for (const p of pages) {
    const seen = new Set<string>();
    for (const line of p.text.split("\n")) {
      const key = line.trim().replace(/\d+/g, "#");
      if (key.length >= 8 && !/^(recommendation|practice point)\b/i.test(key) && !/^(strong|weak) recommendation,/i.test(key) && !seen.has(key)) { seen.add(key); counts.set(key, (counts.get(key) ?? 0) + 1); }
    }
  }
  const threshold = Math.max(4, Math.floor(pages.length / 4));
  return new Set([...counts].filter(([, c]) => c >= threshold).map(([k]) => k));
}

export interface TextItem { str: string; x: number; y: number }
/** Column-aware page text: two-column journals interleave if lines are
 *  grouped by y alone. Detect a gutter, emit left column then right. */
export function pageTextFromItems(items: TextItem[]): string {
  const xs = items.map((i) => i.x).filter((x) => x > 0);
  if (!xs.length) return "";
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const mid = minX + (maxX - minX) / 2;
  const left = items.filter((i) => i.x < mid - 20);
  const right = items.filter((i) => i.x >= mid - 20);
  const twoCol = left.length > 30 && right.length > 30 &&
    right.filter((i) => i.x < mid + 60).length > right.length * 0.5;
  const render = (col: TextItem[]) => {
    const lines = new Map<number, { x: number; str: string }[]>();
    for (const it of col) {
      const y = Math.round(it.y / 2) * 2;
      const arr = lines.get(y) ?? []; arr.push(it); lines.set(y, arr);
    }
    return [...lines.entries()].sort((a, b) => b[0] - a[0])
      .map(([, parts]) => parts.sort((a, b) => a.x - b.x).map((x) => x.str).join(" "))
      .join("\n");
  };
  return twoCol ? `${render(left)}\n${render(right)}` : render(items);
}

export function sectionPages(pages: PageText[]): DocSection[] {
  const sections: DocSection[] = [];
  let cur: DocSection = { heading: "Front matter", pageStart: pages[0]?.page ?? 1, pageEnd: pages[0]?.page ?? 1, text: "" };
  const heads = runningHeads(pages);
  for (const p of pages) {
    cur.text += `[[page:${p.page}]]\n`;
    for (const line of p.text.split("\n")) {
      if (isWatermark(line)) continue;
      if (heads.has(line.trim().replace(/\d+/g, "#"))) continue;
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

/** Title from metadata if meaningful, else first-pages title lines;
 *  never the raw filename when the cover states a title. */
export function titleFromPages(pages: PageText[], metadataTitle: string, filename: string): string {
  const meta = metadataTitle.trim();
  if (meta && !/front cover|\.pdf$|^[\w-]+$/i.test(meta) && meta.length > 12) return meta;
  const lines = pages.slice(0, 3).flatMap((p) => p.text.split("\n"))
    .map((l) => l.trim()).filter((l) => l && !isWatermark(l));
  const joined = lines.join(" ");
  const gold = joined.match(/Global Strategy for the Diagnosis, Management, and Prevention of Chronic Obstructive Pulmonary Disease/i);
  if (gold) { const y = joined.match(/\b(20\d{2})\b/); return `GOLD ${y?.[1] ?? ""} Global Strategy for the Diagnosis, Management, and Prevention of COPD`.replace(/\s+/g, " ").trim(); }
  const gina = joined.match(/Global Strategy for Asthma Management and Prevention/i);
  if (gina) { const y = joined.match(/\b(20\d{2})\b/); return `GINA ${y?.[1] ?? ""} Global Strategy for Asthma Management and Prevention`.replace(/\s+/g, " ").trim(); }
  const cand = lines.filter((l) => l.length >= 25 && l.length <= 140 && !/^(©|copyright|suggested citation)/i.test(l)
    && (l.match(/[A-Za-z]/g)?.length ?? 0) > l.length * 0.6);
  // Prefer a line repeated on cover+title page (dedupe), longest first.
  const seen = new Map<string, number>();
  for (const l of cand) seen.set(l, (seen.get(l) ?? 0) + 1);
  const best = [...seen].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0];
  return best ?? filename.replace(/\.pdf$/i, "");
}
