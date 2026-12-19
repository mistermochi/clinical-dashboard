// HTTP transport: rate-limit budget, timeouts, ETag/raw/blob requests (split from github.ts).

import { bytesToBase64 } from "../base64";
import { GH_API, GH_TIMEOUT_MS } from "./base";
import { fetchFailure, plainError } from "./errors";
import { normalizeToken } from "./token";

/* Rate-limit budget from the most recent GitHub response, so progressive
   vault indexing can pause before it runs the token dry. */
export interface RateLimit {
  remaining: number | null;
  limit: number | null;
  /** Epoch milliseconds when the budget resets. */
  resetAt: number | null;
}
let lastRateLimit: RateLimit = { remaining: null, limit: null, resetAt: null };
export function getRateLimit(): RateLimit {
  return lastRateLimit;
}
export function noteRateLimit(headers: Headers): void {
  // GraphQL has its own rate pool (x-ratelimit-resource: graphql); its
  // remaining must not overwrite the REST core budget indexing pauses on.
  const resource = headers.get("x-ratelimit-resource");
  if (resource && resource !== "core") return;
  const remaining = headers.get("x-ratelimit-remaining");
  const limit = headers.get("x-ratelimit-limit");
  const reset = headers.get("x-ratelimit-reset");
  if (remaining === null && limit === null && reset === null) return;
  lastRateLimit = {
    remaining: remaining === null ? null : Number(remaining),
    limit: limit === null ? null : Number(limit),
    resetAt: reset === null ? null : Number(reset) * 1000,
  };
}

interface GhResult<T> {
  status: number;
  etag: string | null;
  data: T | null;
}

/**
 * One GitHub request. With `etag`, sends If-None-Match: a 304 comes back as
 * `{ status: 304, data: null }` and does not count against the rate limit.
 */
export async function ghRaw<T>(
  token: string,
  path: string,
  init?: { method?: string; body?: unknown; etag?: string | null },
): Promise<GhResult<T>> {
  let res: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS);
  try {
    res = await fetch(`${GH_API}${path}`, {
      method: init?.method ?? "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${normalizeToken(token)}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init?.etag ? { "If-None-Match": init.etag } : {}),
        ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    throw fetchFailure(e, "Nothing was saved to GitHub.");
  } finally {
    clearTimeout(timer);
  }
  noteRateLimit(res.headers);
  if (res.status === 304) {
    return { status: 304, etag: res.headers.get("etag") ?? init?.etag ?? null, data: null };
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep status text
    }
    throw plainError(res.status, message, res.headers);
  }
  return {
    status: res.status,
    etag: res.headers.get("etag"),
    data: (await res.json()) as T,
  };
}

export async function gh<T>(
  token: string,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const result = await ghRaw<T>(token, path, init);
  return result.data as T;
}

/** Binary variant of ghRaw, for raw file content (note images). */
export async function ghBlob(token: string, path: string): Promise<Blob> {
  let res: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS);
  try {
    res = await fetch(`${GH_API}${path}`, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${normalizeToken(token)}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch (e) {
    throw fetchFailure(e, "");
  } finally {
    clearTimeout(timer);
  }
  noteRateLimit(res.headers);
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep status text
    }
    throw plainError(res.status, message, res.headers);
  }
  return res.blob();
}

export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeBase64Utf8(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}
