// Token paste cleanup and format checks (split from github.ts).

/* ---------- token handling ---------- */

/**
 * Clean a pasted token before use. Copying from GitHub, a password manager
 * or a wrapped line can add surrounding quotes, a "Bearer " prefix, line
 * breaks or zero-width characters inside the token — all of which make
 * GitHub reject an otherwise valid token with 401.
 */
export function normalizeToken(raw: string): string {
  let token = raw.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  token = token.replace(/^(?:bearer|token)\s+/i, "");
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'")) ||
    (token.startsWith("`") && token.endsWith("`"))
  ) {
    token = token.slice(1, -1);
  }
  return token.replace(/\s+/g, "");
}

/** Safe description of a token for diagnostics — never the token itself. */
export function describeToken(token: string): string {
  if (token.startsWith("github_pat_"))
    return `fine-grained token (github_pat_…), ${token.length} characters`;
  if (/^gh[pousr]_/.test(token))
    return `classic token (${token.slice(0, 4)}…), ${token.length} characters`;
  if (/^[0-9a-f]{40}$/i.test(token)) return "legacy 40-character hex token";
  return `unrecognised format, ${token.length} characters`;
}

/**
 * Catch a truncated or mangled paste before it reaches GitHub, so the
 * failure reads as "the paste looks incomplete" rather than a generic
 * connection error. Returns null when the format looks usable.
 */
export function tokenFormatProblem(raw: string): string | null {
  const token = normalizeToken(raw);
  if (!token) return "Paste your fine-grained token first.";
  if (token.startsWith("github_pat_")) {
    if (token.length < 40 || !/^[A-Za-z0-9_]+$/.test(token))
      return `That paste looks incomplete — a fine-grained token is about 93 characters starting github_pat_, and this one is ${token.length}. Copy the whole token from GitHub and paste it again.`;
    return null;
  }
  if (/^gh[pousr]_/.test(token)) {
    if (token.length < 30 || !/^[A-Za-z0-9_]+$/.test(token))
      return `That paste looks incomplete — this token is only ${token.length} characters. Copy the whole token and paste it again.`;
    return null;
  }
  if (/^[0-9a-f]{40}$/i.test(token)) return null;
  return `That doesn't look like a GitHub token (expected github_pat_…; got ${describeToken(token)}). Check the paste wasn't truncated or copied from the wrong place.`;
}
