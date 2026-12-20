/* Local measurement: npx tsx scripts/measure-extraction.ts <guideline.pdf>
 * Parses with pdf.js the same way the browser does, sections, then
 * runs deterministic extraction and prints counts vs expected. */
import { extractRecommendations } from "../client/src/features/evidence/extraction";
import { pageTextFromItems, sectionPages, type PageText } from "../client/src/features/evidence/sectioning";
import * as fs from "node:fs";

const path = process.argv[2];
if (!path) throw new Error("usage: npx tsx scripts/measure-extraction.ts <pdf>");
// pdfjs legacy build runs under Bun/Node without a worker.
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const data = new Uint8Array(await fs.promises.readFile(path));
const doc = await pdfjs.getDocument({ data }).promise;
const pages: PageText[] = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  pages.push({ page: n, text: pageTextFromItems(tc.items.flatMap((item) =>
    "str" in item ? [{ str: item.str, x: item.transform[4] ?? 0, y: item.transform[5] ?? 0 }] : [])) });
}
const sections = sectionPages(pages);
const r = extractRecommendations(sections);
console.log(
  `pages=${doc.numPages} sections=${sections.length} graded=${r.graded} practicePoints=${r.practicePoints} rejected=${r.rejected.length} duplicatesSkipped=${r.duplicatesSkipped}`,
);
for (const rej of r.rejected) console.log("REJECTED", rej.label, rej.reason);
for (const row of r.rows)
  console.log(
    row.kind, row.label, row.grade ?? "-", `p.${row.page}`,
    JSON.stringify(row.thresholds), row.statement.slice(0, 100),
  );

console.log("sections detail:");
for (const s of sections) console.log(s.pageStart, s.pageEnd, JSON.stringify(s.heading));
