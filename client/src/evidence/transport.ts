// Fetch transport: per-host throttle, 429-aware JSON, deadlines (split from evidence.ts).

/* ---------- fetching (throttled, 429-aware) ---------- */

export const TOOL = "clinical-notes-panel";
const queues = new Map<string, { chain: Promise<unknown>; lastAt: number }>();

export function throttled<T>(host: string, spacingMs: number, run: () => Promise<T>): Promise<T> {
  const entry = queues.get(host) ?? { chain: Promise.resolve(), lastAt: 0 };
  queues.set(host, entry);
  const task = entry.chain.then(async () => {
    const wait = entry.lastAt + spacingMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    entry.lastAt = Date.now();
    return run();
  });
  entry.chain = task.catch(() => {});
  return task;
}

export async function fetchJson(
  url: string,
  label: string,
  externalSignal?: AbortSignal,
  asText = false,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  let lastError: Error = new Error(`${label} request failed.`);
  // Two attempts at most: a slow source must not hang the whole search
  // behind retries (Europe PMC has taken >60s on some queries).
  for (let attempt = 0; attempt < 2; attempt++) {
    if (externalSignal?.aborted) throw new Error(`${label} timed out.`);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: asText ? "text/xml" : "application/json", ...(extraHeaders ?? {}) },
      }).finally(() => {
        clearTimeout(timer);
        externalSignal?.removeEventListener("abort", onExternalAbort);
      });
      if (response.status === 429 || response.status === 503) {
        const retryAfter = Number(response.headers.get("Retry-After") ?? "");
        const backoff = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 8000)
          : 1000 * 2 ** attempt;
        lastError = new Error(`${label} rate limit — wait a moment and retry.`);
        if (attempt < 1) {
          await new Promise((r) => setTimeout(r, backoff));
          continue;
        }
        throw lastError;
      }
      if (!response.ok) throw new Error(`${label} returned ${response.status}.`);
      return asText ? await response.text() : ((await response.json()) as unknown);
    } catch (e) {
      if (e instanceof Error && e.message.includes("rate limit")) throw e;
      if (externalSignal?.aborted) throw new Error(`${label} timed out.`);
      lastError =
        e instanceof Error && e.name === "AbortError"
          ? new Error(`${label} timed out.`)
          : new Error(`${label} unreachable — check connection.`);
      if (attempt < 1) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastError;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export const MONTH_NUM: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

/**
 * Europe PMC enriches (abstracts, MeSH, cited-by) but has taken >60s on
 * some queries; past the deadline the search returns PubMed-only rather
 * than hanging, and the fetch is aborted so it cannot block the next
 * search behind the per-host throttle queue.
 */
export function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  const controller = new AbortController();
  return Promise.race([
    run(controller.signal),
    new Promise<T>((_, reject) =>
      setTimeout(() => {
        controller.abort();
        reject(new Error(message));
      }, ms),
    ),
  ]);
}
