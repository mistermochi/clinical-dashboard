/**
 * Typed RPC client for the Worker actions API.
 *
 * Same call shape the Muse space SDK provided — `api.getState({})`,
 * `api.recordOutcome({…})` — but POSTs to this origin's
 * `/api/actions/<name>` instead of the space runtime. Types come from
 * `shared/actions.ts` (type-only import; zod stays server-side).
 */
import type {
  ActionName,
  ActionRequest,
  ActionResponse,
  Actions,
} from "../../shared/actions";

export type ApiRequest<N extends ActionName> = ActionRequest<N>;
/** `ApiResponse<typeof api, "getState">` — first arg kept for parity. */
export type ApiResponse<_Api, N extends ActionName> = ActionResponse<N>;

async function call<N extends ActionName>(
  name: N,
  args: ActionRequest<N>,
): Promise<ActionResponse<N>> {
  let res: Response;
  try {
    res = await fetch(`/api/actions/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ args }),
    });
  } catch {
    throw new Error(
      "Could not reach the Clinical Dashboard server. Check your connection and try again.",
    );
  }
  const body = (await res.json().catch(() => null)) as {
    result?: ActionResponse<N>;
    error?: string;
  } | null;
  if (!res.ok || !body || body.error) {
    throw new Error(body?.error ?? `Server error (${res.status}). Try again.`);
  }
  return body.result as ActionResponse<N>;
}

export const api: Actions = new Proxy({} as Actions, {
  get: (_target, prop: string) =>
    (args: unknown) => call(prop as ActionName, args as never),
});
