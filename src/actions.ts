import { actionSchemas, type ActionName } from "../shared/actions";
import type { DbLike } from "./db-shim";
import { documentHandlers } from "./actions/documents";
import { corpusHandlers } from "./actions/corpus";
import { evidenceHandlers } from "./actions/evidence";
import { outboxHandlers } from "./actions/outbox";
import { reviewHandlers } from "./actions/review";
import type { Handler } from "./actions/shared";
import { stateHandlers } from "./actions/state";

const handlers: { [N in ActionName]: Handler<N> } = {
  ...stateHandlers,
  ...reviewHandlers,
  ...outboxHandlers,
  ...evidenceHandlers,
  ...documentHandlers,
  ...corpusHandlers,
};

export function isActionName(name: string): name is ActionName {
  return name in actionSchemas;
}

/** Validate args against the shared schema, run the handler, validate out. */
export async function runAction(
  db: DbLike,
  name: ActionName,
  rawArgs: unknown,
): Promise<unknown> {
  const schema = actionSchemas[name];
  const parsed = schema.request.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".");
    throw new Error(
      `Invalid request${path ? ` (${path})` : ""}: ${first?.message ?? "check the fields and try again."}`,
    );
  }
  const result = await handlers[name](db, parsed.data as never);
  return schema.response.parse(result);
}
