// GitHub error taxonomy and user-facing failure messages (split from github.ts).

import { GH_REPO, GH_TIMEOUT_MS } from "./base";

/* ---------- errors ---------- */

export type GithubErrorKind =
  | "auth"
  | "rate_limit"
  | "forbidden"
  | "not_found"
  | "unprocessable"
  | "network"
  | "timeout"
  | "http";

export class GithubError extends Error {
  readonly status: number | null;
  readonly kind: GithubErrorKind;
  /**
   * Underlying browser error for network/timeout failures
   * ("TypeError: Failed to fetch"), preserved for diagnostics.
   * Never contains the token — see describeFetchError.
   */
  readonly detail: string | null;
  constructor(
    message: string,
    kind: GithubErrorKind,
    status: number | null = null,
    detail: string | null = null,
  ) {
    super(message);
    this.name = "GithubError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

/**
 * "Name: message" of a rejected fetch, for diagnostics. Browsers give
 * little away here (Firefox: "TypeError: NetworkError when attempting
 * to fetch resource."; Chrome: "TypeError: Failed to fetch"), but the
 * exact wording distinguishes CSP/extension blocks from DNS failures
 * in a screenshot. Token-shaped substrings are redacted defensively —
 * a fetch error should never carry one, and diagnostics get shared.
 */
export function describeFetchError(e: unknown): string {
  const raw =
    e instanceof Error
      ? `${e.name}: ${e.message}`
      : `Unknown error: ${String(e)}`;
  return raw
    .replace(/github_pat_[A-Za-z0-9_]+/g, "github_pat_…")
    .replace(/gh[pousr]_[A-Za-z0-9_]+/g, "gh…_…")
    .slice(0, 300);
}

export function isAbort(e: unknown): boolean {
  return e instanceof Error && e.name === "AbortError";
}

/** Network/timeout GithubError with the browser's own error preserved. */
export function fetchFailure(e: unknown, tail: string): GithubError {
  const detail = describeFetchError(e);
  const suffix = tail ? ` ${tail}` : "";
  if (isAbort(e))
    return new GithubError(
      `GitHub did not answer within ${GH_TIMEOUT_MS / 1000} seconds (timeout; browser said: ${detail}). Check your connection and try again.${suffix}`,
      "timeout",
      null,
      detail,
    );
  return new GithubError(
    `Could not reach api.github.com at all (network error — no HTTP response; browser said: ${detail}). This is the browser failing to connect, not GitHub rejecting the token: check your connection and any VPN/ad-blocker, then try again.${suffix}`,
    "network",
    null,
    detail,
  );
}

export function plainError(
  status: number,
  message: string,
  headers: Headers,
): GithubError {
  const detail = message ? ` GitHub said: “${message}”.` : "";
  if (status === 401)
    return new GithubError(
      `GitHub rejected the token — HTTP 401.${detail} The token is wrong, expired or revoked. Generate a new fine-grained token on GitHub and paste it here.`,
      "auth",
      status,
    );
  if (status === 403 || status === 429) {
    const remaining = headers.get("x-ratelimit-remaining");
    const retryAfter = headers.get("retry-after");
    if (status === 429 || remaining === "0" || /rate limit/i.test(message))
      return new GithubError(
        `GitHub rate limit hit — HTTP ${status}.${detail} Wait a few minutes${retryAfter ? ` (GitHub suggests ${retryAfter}s)` : ""} and try again; the token itself is probably fine.`,
        "rate_limit",
        status,
      );
    return new GithubError(
      `GitHub refused the request — HTTP 403.${detail} Check the token grants Contents, Pull requests and Issues read/write on ${GH_REPO}.`,
      "forbidden",
      status,
    );
  }
  if (status === 404)
    return new GithubError(
      `GitHub could not find it — HTTP 404.${detail} For a private repo this usually means the token has no access to ${GH_REPO}: check “Only select repositories” includes it.`,
      "not_found",
      status,
    );
  if (status === 422)
    return new GithubError(
      `GitHub could not accept that — HTTP 422.${detail}`,
      "unprocessable",
      status,
    );
  return new GithubError(
    `GitHub API error — HTTP ${status}.${detail}`,
    "http",
    status,
  );
}
