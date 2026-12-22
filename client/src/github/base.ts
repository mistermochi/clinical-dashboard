// Direct browser-to-GitHub API integration.
//
// The fine-grained personal access token lives only in this device's
// localStorage and is sent only to api.github.com. It is never sent to this
// app's server, never stored in the app database, and Disconnect clears it.
export const GH_REPO = "mistermochi/Obsidian";
export const GH_NOTES_DIR = "clinical/condition/endo";
export const GH_CLINICAL_DIR = "clinical";
export const GH_API = "https://api.github.com";
export const GH_TIMEOUT_MS = 25_000;
export const TOKEN_STORAGE_KEY = "clinical-notes.github-token";

export type GhStatus = "disconnected" | "connecting" | "connected" | "error";

export interface GithubConnection {
  token: string;
  baseBranch: string;
  repoFullName: string;
}

export interface LiveNote {
  title: string;
  slug: string;
  repoPath: string;
  /** Vault folder type: condition, presentation, investigation, treatment, … */
  noteType: string;
  /** Folder specialty (clinical/condition/<specialty>/…), "" when none. */
  folderSpecialty: string;
  specialty: string;
  volatility: string;
  depth: string;
  status: string;
  reviewDue: string;
  evidenceLastChecked: string | null;
  evidenceSources: string[];
  aliases: string[];
  body: string;
  raw: string;
  sha: string;
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function todayLocal(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function addMonths(dateStr: string, months: number): string {
  const [y = 2027, m = 1, d = 1] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

export function reviewMonthsFor(volatility: string): number {
  if (volatility === "high") return 6;
  if (volatility === "low") return 24;
  return 12;
}

/* Link to a created issue or pull request (shared by inbox/PR modules). */
export interface CreatedLink {
  number: number;
  url: string;
}
