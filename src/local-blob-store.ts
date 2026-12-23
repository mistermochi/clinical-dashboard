/**
 * Disk-based blob store behind the DocumentBlobStore interface.
 * Stores PDFs at data/blobs/pdf/{sha256}.pdf
 * Stores sections at data/blobs/sections/{docId}/all.json
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DocumentBlobStore } from "./server-core";

/** Resolve the base data directory relative to the project root. */
function baseDir(): string {
  // In production, DATABASE_PATH is set and we store blobs alongside it
  // In dev, we use a local data directory
  const dbPath = process.env.DATABASE_PATH?.trim();
  if (dbPath && dbPath !== ":memory:") {
    return dirname(dbPath);
  }
  return join(process.cwd(), "data");
}

/** Ensure a directory exists. */
async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/** Disk-based implementation of DocumentBlobStore. */
export function createLocalBlobStore(): DocumentBlobStore {
  const base = baseDir();
  const pdfDir = join(base, "blobs", "pdf");
  const sectionsDir = join(base, "blobs", "sections");

  return {
    async putPdf(sha256: string, bytes: Uint8Array): Promise<string> {
      await ensureDir(pdfDir);
      const filePath = join(pdfDir, `${sha256}.pdf`);
      await writeFile(filePath, bytes);
      return `local/pdf/${sha256}.pdf`;
    },

    async putSections(docId: number, texts: string[]): Promise<string> {
      await ensureDir(sectionsDir);
      const docDir = join(sectionsDir, String(docId));
      await ensureDir(docDir);
      const filePath = join(docDir, "all.json");
      await writeFile(filePath, JSON.stringify(texts));
      return `local/sections/${docId}/all.json`;
    },

    async getText(key: string): Promise<string | null> {
      try {
        // Keys are of the form "local/pdf/..." or "local/sections/..."
        // We need to map them to the actual file paths
        const relativePath = key.startsWith("local/") ? key.slice(6) : key; // strip "local/"
        const filePath = join(base, relativePath);
        const content = await readFile(filePath, "utf-8");
        return content;
      } catch {
        return null;
      }
    },
  };
}