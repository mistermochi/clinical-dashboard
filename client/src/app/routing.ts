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

/** Null for "/" and unknown paths (caller redirects to /notes). */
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

export interface InitialNav {
  mode: Mode;
  lastMainMode: Mode;
  slug: string | null;
}

/** Navigation state for the very first render, from the URL the app
 *  was cold-loaded on (refresh / deep link / PWA relaunch). Starting
 *  from a fixed "notes, no note" and letting an effect correct it
 *  made URL<->state sync fight itself: under StrictMode's double
 *  effects the state->URL effect ran with the stale initial state
 *  and navigated away from the deep link, then back, until React
 *  hit Maximum update depth and blanked the root. Unknown paths and
 *  "/" start on Notes; the sync effect replaces the URL. */
export function initialNavFromPath(pathname: string): InitialNav {
  const parsed = parseRoute(pathname);
  if (!parsed) return { mode: "notes", lastMainMode: "notes", slug: null };
  return {
    mode: parsed.mode,
    lastMainMode: parsed.mode === "github" ? "notes" : parsed.mode,
    slug: parsed.slug,
  };
}

/** True when `pathname` already says exactly this mode + open note
 *  (alias spellings like /study count; Settings ignores the retained
 *  note). The state->URL effect no-ops then, which makes sync
 *  idempotent: cold load, StrictMode effect replay and popstate all
 *  leave the URL alone instead of pushing a competing entry. */
export function routeRepresentsState(
  pathname: string,
  mode: Mode,
  slug: string | null,
): boolean {
  const parsed = parseRoute(pathname);
  if (!parsed) return false;
  const effectiveSlug = mode === "github" ? null : slug;
  return parsed.mode === mode && parsed.slug === effectiveSlug;
}

/* History plumbing (replaces react-router, which only ever carried
 * one wildcard route): navigatePath pushes/replaces and notifies;
 * usePathname tracks popstate (back/forward) plus our own pushes. */
import { useEffect, useState } from "react";

const NAV_EVENT = "clinical-notes:navigate";

export function navigatePath(path: string, opts?: { replace?: boolean }): void {
  if (path === window.location.pathname && !opts?.replace) return;
  if (opts?.replace) window.history.replaceState(null, "", path);
  else window.history.pushState(null, "", path);
  window.dispatchEvent(new Event(NAV_EVENT));
}

export function usePathname(): string {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const onChange = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onChange);
    window.addEventListener(NAV_EVENT, onChange);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener(NAV_EVENT, onChange);
    };
  }, []);
  return pathname;
}
