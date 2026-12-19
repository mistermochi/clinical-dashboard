/* Preload the editor's lazy chunk on intent (hover/focus of Edit)
 * so the download overlaps the tap instead of starting after it.
 * Dynamic import only — keeps the editor out of the main bundle.
 * The service worker then cache-firsts the hashed chunk. */
let preloaded = false;

export function preloadEditorChunk(): void {
  if (preloaded) return;
  preloaded = true;
  const load = () => void import("./mdx-editor");
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(load, { timeout: 2000 });
  } else {
    setTimeout(load, 0);
  }
}
