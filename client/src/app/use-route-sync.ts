/* URL <-> navigation sync. Deep links and refresh restore mode +
 * open note; browser back/forward drive the same state. Settings
 * keeps the note internally (right panel hidden) so Back returns
 * to it.
 *
 * Cold load starts already in sync (useNoteStack initialises from
 * the URL), and both directions no-op when the URL already
 * represents the state, so effect replay (StrictMode) and popstate
 * cannot ping-pong the address bar. The previous one-shot
 * "skip the first state->URL sync" ref broke under StrictMode's
 * double effects: the replay ran with the stale initial state and
 * navigated away from the deep link, then back, until React hit
 * Maximum update depth and blanked the root. */
import { useEffect } from "react";
import {
  navigatePath,
  parseRoute,
  routePath,
  routeRepresentsState,
  usePathname,
} from "./routing";
import type { useNoteStack } from "./use-note-stack";

type Nav = ReturnType<typeof useNoteStack>;

export function useRouteSync({
  mode, setMode, setLastMainMode, reconcileNote, closeNote, topSlug,
}: Pick<Nav, "mode" | "setMode" | "setLastMainMode" | "reconcileNote" | "closeNote"> & {
  topSlug: string | null | undefined;
}) {
  const pathname = usePathname();
  /* URL -> state: popstate / our own pushes. A push we just made
   * already represents the state, so it no-ops here. */
  useEffect(() => {
    const parsed = parseRoute(pathname);
    if (!parsed) {
      navigatePath("/notes", { replace: true });
      return;
    }
    if (routeRepresentsState(pathname, mode, topSlug ?? null)) return;
    setMode(parsed.mode);
    if (parsed.mode !== "github") setLastMainMode(parsed.mode);
    if (parsed.slug) {
      /* Popstate: pop/push internal history to match the browser,
       * never leave a stale entry for app Back to land on. */
      reconcileNote(parsed.slug, {
        study: parsed.mode === "study" ? true : undefined,
      });
    } else if (parsed.mode !== "github") {
      closeNote();
    }
    // location is the trigger; mode/topSlug read at change time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  /* State -> URL: user-driven mode/note changes only. Deliberately
   * not keyed on pathname — when the URL changes first (popstate),
   * the effect above applies it to state, and this effect then sees
   * the popped URL already representing the new state and leaves
   * history (including Forward) alone. Reads the live pathname so
   * a just-replaced unknown path is not pushed back. */
  useEffect(() => {
    const currentPath = window.location.pathname;
    if (!parseRoute(currentPath)) return;
    if (routeRepresentsState(currentPath, mode, topSlug ?? null)) return;
    navigatePath(routePath(mode, topSlug ?? null));
  }, [mode, topSlug]);
}
