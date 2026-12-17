/* URL routing: the address bar mirrors mode + the one open note.
 *   /review            study queue        /review/:slug  note in review
 *   /notes             lookup/folders     /notes/:slug   open note
 *   /evidence[/:slug]  /inbox[/:slug]     /settings      GitHub/Copilot
 * Pure parse/format helpers so the sync logic in App stays testable. */
import type { Mode } from "./vault-merge";

export interface RouteState {
  mode: Mode;
  slug: string | null;
}

const MODE_PATH: Record<Mode, string> = {
  study: "/review",
  notes: "/notes",
  evidence: "/evidence",
  inbox: "/inbox",
  github: "/settings",
};

const PATH_MODE: Record<string, Mode> = {
  review: "study",
  study: "study",
  notes: "notes",
  evidence: "evidence",
  inbox: "inbox",
  settings: "github",
  github: "github",
};

export function routePath(mode: Mode, slug: string | null): string {
  const base = MODE_PATH[mode];
  if (!slug || mode === "github") return base;
  return `${base}/${encodeURIComponent(slug)}`;
}

/** Null for "/" and unknown paths (caller redirects to /review). */
export function parseRoute(pathname: string): RouteState | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return null;
  const mode = PATH_MODE[parts[0]!.toLowerCase()];
  if (!mode) return null;
  let slug: string | null = null;
  if (parts[1]) {
    try {
      slug = decodeURIComponent(parts[1]);
    } catch {
      slug = parts[1];
    }
  }
  if (mode === "github") slug = null;
  return { mode, slug };
}
