/* URL <-> navigation sync (moved verbatim from App.tsx, tranche B). */
import { useEffect, useRef } from "react";
import { navigatePath, parseRoute, routePath, usePathname } from "./routing";
import type { useNoteStack } from "./use-note-stack";

type Nav = ReturnType<typeof useNoteStack>;

export function useRouteSync({
  mode, setMode, setLastMainMode, setNoteStack, closeNote, stackIdRef, topSlug,
}: Pick<Nav, "mode" | "setMode" | "setLastMainMode" | "setNoteStack" | "closeNote" | "stackIdRef"> & {
  topSlug: string | null | undefined;
}) {
/* URL <-> navigation sync (app/routing.ts history): deep links and refresh
 * restore mode + open note; browser back/forward drive the same
 * state. Settings keeps the note internally (right panel hidden)
 * so Back returns to it. */
const pathname = usePathname();
const navigate = navigatePath;
const routeInitRef = useRef(true);
useEffect(() => {
  const parsed = parseRoute(pathname);
  if (!parsed) {
    navigate("/notes", { replace: true });
    return;
  }
  const currentSlug = mode === "github" ? null : (topSlug ?? null);
  if (parsed.mode === mode && parsed.slug === currentSlug) return;
  setMode(parsed.mode);
  if (parsed.mode !== "github") setLastMainMode(parsed.mode);
  if (parsed.slug) {
    setNoteStack([
      {
        id: ++stackIdRef.current,
        slug: parsed.slug,
        study: parsed.mode === "study" ? true : undefined,
        scrollY: 0,
      },
    ]);
  } else if (parsed.mode !== "github") {
    closeNote();
  }
  // location is the trigger; mode/topEntry read at change time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [pathname]);
useEffect(() => {
  if (routeInitRef.current) {
    routeInitRef.current = false;
    return;
  }
  const path = routePath(mode, topSlug ?? null);
  if (path !== pathname) navigate(path);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [mode, topSlug]);
}
