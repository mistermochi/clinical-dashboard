/* Local measurement: bun scripts/measure-extraction.ts <guideline.pdf>
 * Parses with pdf.js the same way the browser does, sections, then
 * runs deterministic extraction and prints counts vs expected. */
import { extractRecommendations } from "../client/src/features/evidence/extraction";
import { sectionPages, type PageText } from "../client/src/features/evidence/sectioning";

const path = process.argv[2];
if (!path) throw new Error("usage: bun scripts/measure-extraction.ts <pdf>");
// pdfjs legacy build runs under Bun/Node without a worker.
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const data = new Uint8Array(await Bun.file(path).arrayBuffer());
const doc = await pdfjs.getDocument({ data }).promise;
const pages: PageText[] = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const lines = new Map<number, string[]>();
  for (const item of tc.items) {
    if (!("str" in item)) continue;
    const y = Math.round(item.transform[5] ?? 0);
    const arr = lines.get(y) ?? [];
    arr.push(item.str);
    lines.set(y, arr);
  }
  pages.push({
    page: n,
    text: [...lines.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, parts]) => parts.join(" "))
      .join("\n"),
  });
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
