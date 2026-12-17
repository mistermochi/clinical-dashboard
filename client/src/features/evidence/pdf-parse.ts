/* Client-side PDF parse (spec Phase 2, option B): pdf.js lazy chunk,
 * text grouped into lines by y-coordinate, page anchors preserved. */
import { classifyParseFailure, sectionPages, type DocSection, type PageText } from "./sectioning";

export interface ParsedPdf {
  title: string; pageCount: number; sections: DocSection[]; totalChars: number;
}

export async function parsePdf(file: File, onProgress?: (page: number, total: number) => void): Promise<ParsedPdf> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await file.arrayBuffer());
  let doc;
  try {
    doc = await pdfjs.getDocument({ data }).promise;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/password/i.test(msg)) throw new Error("PDF is password-protected — unlock it first, then upload.");
    throw new Error("Could not parse this PDF — it may be corrupt or not a PDF.");
  }
  const meta = await doc.getMetadata().catch(() => null);
  const info = (meta?.info ?? {}) as { Title?: string };
  const pages: PageText[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    onProgress?.(n, doc.numPages);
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
    const text = [...lines.entries()].sort((a, b) => b[0] - a[0])
      .map(([, parts]) => parts.join(" ")).join("\n");
    pages.push({ page: n, text });
  }
  const totalChars = pages.reduce((a, p) => a + p.text.length, 0);
  const failure = classifyParseFailure(totalChars, doc.numPages);
  if (failure) throw new Error(failure);
  return {
    title: info.Title?.trim() || file.name.replace(/\.pdf$/i, ""),
    pageCount: doc.numPages,
    sections: sectionPages(pages),
    totalChars,
  };
}

export async function fetchPdfFromUrl(url: string): Promise<File> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/pdf" } });
  } catch {
    throw new Error("Could not fetch that URL from the browser (paywall or CORS). Download the PDF yourself and upload it — the app never bypasses paywalls.");
  }
  if (!res.ok) throw new Error(`Source returned HTTP ${res.status} — likely paywalled. Download the PDF yourself and upload it.`);
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("pdf")) throw new Error("That URL did not return a PDF (landing page or paywall). Upload the PDF file instead.");
  const blob = await res.blob();
  return new File([blob], "guideline.pdf", { type: "application/pdf" });
}
