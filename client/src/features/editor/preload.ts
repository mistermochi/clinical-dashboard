/* Preload the persisted editor engine's lazy chunk on intent
 * (hover/focus of Edit or the engine toggle) so the download
 * overlaps the tap instead of starting after it. Dynamic import
 * only — keeps both editors out of the main bundle. The service
 * worker then cache-firsts the hashed chunk after first load. */
import { storageGet } from "../../storage";

const preloaded = new Set<string>();

export function preloadEditorChunk(engine?: "codemirror" | "mdx"): void {
  const chosen =
    engine ??
    (storageGet("clinical-notes.editor-engine") === "mdx"
      ? "mdx"
      : "codemirror");
  if (preloaded.has(chosen)) return;
  preloaded.add(chosen);
  const load = () => {
    if (chosen === "mdx") void import("./mdx-editor");
    else void import("./codemirror-editor");
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(load, { timeout: 2000 });
  } else {
    setTimeout(load, 0);
  }
}
