/* Share-target / Shortcut param parsing, split from capture.ts so
 * the shell can read ?title=&text=&url= on load without pulling the
 * capture engine (evidence + landmarks) into the initial execution
 * graph. capture.ts re-exports these for its existing callers. */

/** Share-target / Shortcut params (?title=&text=&url=) on load. */
export function shareParamsFromSearch(search: string): {
  title: string;
  text: string;
  url: string;
} | null {
  const params = new URLSearchParams(search);
  const title = params.get("title")?.trim() ?? "";
  const text = params.get("text")?.trim() ?? "";
  const url = params.get("url")?.trim() ?? "";
  if (!title && !text && !url) return null;
  return { title, text, url };
}

/** Prefill text for the capture sheet from share params. */
export function sharePrefill(share: {
  title: string;
  text: string;
  url: string;
}): { input: string; titleHint: string } {
  const parts = [share.url, share.text].filter(Boolean);
  // Android often puts the URL inside text already.
  const input =
    share.url && share.text.includes(share.url)
      ? share.text
      : parts.join("\n");
  return { input, titleHint: share.title };
}

/**
 * iOS Shortcut recipe: the panel URL with placeholders the Shortcut
 * fills from the share sheet. The base is this page's own address —
 * shown to the user to copy into their Shortcut, never sent anywhere.
 */
export function shortcutUrlTemplate(baseUrl: string): string {
  const base = baseUrl.split(/[?#]/)[0] ?? baseUrl;
  return `${base}?title=[Title]&text=[Text]&url=[URL]`;
}

