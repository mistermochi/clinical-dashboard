/* Copilot Phase 1: OpenRouter BYOK chat client.
 *
 * The key and model live in this browser's localStorage only (same
 * pattern as the Tavily/OpenAlex keys) and are sent only to
 * openrouter.ai, only when the user taps Send. Nothing here logs
 * the key or the note content. Context is assembled from explicit
 * toggles so the panel can show exactly what will be sent; the
 * reply is suggestion-only — inserting it into a note is a separate
 * explicit tap that opens the editor draft, never a silent write. */
import {
  OPENROUTER_KEY_STORAGE,
  OPENROUTER_MODEL_STORAGE,
  storageGet,
  storageRemove,
  storageSet,
} from "../../storage";

export const OPENROUTER_ENDPOINT =
  "https://openrouter.ai/api/v1/chat/completions";

/** Prefilled, editable in settings — any OpenRouter model id works. */
export const DEFAULT_MODEL = "anthropic/claude-sonnet-4.5";

export interface CopilotSettings {
  apiKey: string;
  model: string;
}

export function loadCopilotSettings(): CopilotSettings {
  return {
    apiKey: (storageGet(OPENROUTER_KEY_STORAGE) ?? "").trim(),
    model: (storageGet(OPENROUTER_MODEL_STORAGE) ?? "").trim() || DEFAULT_MODEL,
  };
}

export function saveCopilotSettings(settings: CopilotSettings): void {
  const key = settings.apiKey.trim();
  if (key) storageSet(OPENROUTER_KEY_STORAGE, key);
  else storageRemove(OPENROUTER_KEY_STORAGE);
  const model = settings.model.trim();
  if (model) storageSet(OPENROUTER_MODEL_STORAGE, model);
  else storageRemove(OPENROUTER_MODEL_STORAGE);
}

/* ---------- context assembly ---------- */

export interface CopilotContextToggles {
  note: boolean;
  selection: boolean;
  basket: boolean;
  linked: boolean;
}

export const DEFAULT_TOGGLES: CopilotContextToggles = {
  note: true,
  selection: true,
  basket: false,
  linked: false,
};

export interface BasketContextItem {
  title: string;
  journal: string;
  year: string;
  url: string;
  abstract: string;
}

export interface LinkedContextNote {
  title: string;
  body: string | null;
}

export interface CopilotContext {
  noteTitle: string;
  /** Full body when loaded; null when only the summary is on device. */
  noteBody: string | null;
  noteSummary: string;
  selection: string;
  basket: BasketContextItem[];
  linked: LinkedContextNote[];
}

const MAX_NOTE_CHARS = 60_000;
const MAX_SELECTION_CHARS = 8_000;
const MAX_BASKET_ITEMS = 12;
const MAX_ABSTRACT_CHARS = 1_200;
const MAX_LINKED_NOTES = 8;
const MAX_LINKED_CHARS = 2_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n[…truncated]` : text;
}

/** Human-readable list of what a send will include, for the chips row. */
export function contextSummary(
  context: CopilotContext,
  toggles: CopilotContextToggles,
): string[] {
  const parts: string[] = [];
  if (toggles.note)
    parts.push(
      context.noteBody
        ? `note “${context.noteTitle}” (full text)`
        : `note “${context.noteTitle}” (summary only — full text not loaded)`,
    );
  if (toggles.selection && context.selection.trim())
    parts.push(`selection (${context.selection.trim().length} chars)`);
  if (toggles.basket && context.basket.length)
    parts.push(
      `evidence basket (${Math.min(context.basket.length, MAX_BASKET_ITEMS)} items)`,
    );
  if (toggles.linked && context.linked.length)
    parts.push(
      `linked notes (${Math.min(context.linked.length, MAX_LINKED_NOTES)})`,
    );
  return parts;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

const SYSTEM_PROMPT = [
  "You are Copilot inside a personal clinical notes panel (an Obsidian vault of GP clinical notes).",
  "Help the clinician think, check and draft. Answer in concise markdown.",
  "Clinical claims need a citation: cite the evidence basket items or guidelines you rely on by name; if you have no source, say so rather than inventing one.",
  "Never invent doses, thresholds or guideline statements. Flag uncertainty plainly.",
  "The context blocks below are the user's own notes, sent only for this conversation. There is no patient data in this panel; if a question seems to include identifiable patient details, remind the user not to paste them.",
  "When asked to draft note text, output clean markdown ready to paste into the note, without preamble.",
].join("\n");

/** System message carrying exactly the toggled context blocks. */
export function buildSystemMessage(
  context: CopilotContext,
  toggles: CopilotContextToggles,
): string {
  const blocks: string[] = [SYSTEM_PROMPT];
  if (toggles.note) {
    blocks.push(
      context.noteBody
        ? `## Open note: ${context.noteTitle}\n\n${clip(context.noteBody, MAX_NOTE_CHARS)}`
        : `## Open note: ${context.noteTitle} (summary only — full text not loaded)\n\n${clip(context.noteSummary, MAX_NOTE_CHARS)}`,
    );
  }
  if (toggles.selection && context.selection.trim()) {
    blocks.push(
      `## Selected text from the note\n\n${clip(context.selection.trim(), MAX_SELECTION_CHARS)}`,
    );
  }
  if (toggles.basket && context.basket.length) {
    const items = context.basket
      .slice(0, MAX_BASKET_ITEMS)
      .map((item, i) => {
        const head = [item.title, item.journal, item.year]
          .filter(Boolean)
          .join(" · ");
        const abstract = item.abstract
          ? `\n${clip(item.abstract, MAX_ABSTRACT_CHARS)}`
          : "";
        return `${i + 1}. ${head}${item.url ? `\n${item.url}` : ""}${abstract}`;
      })
      .join("\n\n");
    blocks.push(`## Evidence basket\n\n${items}`);
  }
  if (toggles.linked && context.linked.length) {
    const items = context.linked
      .slice(0, MAX_LINKED_NOTES)
      .map((linked) =>
        linked.body
          ? `### ${linked.title}\n\n${clip(linked.body, MAX_LINKED_CHARS)}`
          : `### ${linked.title}\n\n(body not loaded)`,
      )
      .join("\n\n");
    blocks.push(`## Linked notes\n\n${items}`);
  }
  return blocks.join("\n\n---\n\n");
}

export function buildMessages(
  context: CopilotContext,
  toggles: CopilotContextToggles,
  history: ChatMessage[],
  question: string,
): ChatMessage[] {
  return [
    { role: "system", content: buildSystemMessage(context, toggles) },
    ...history,
    { role: "user", content: question },
  ];
}

/* ---------- streaming ---------- */

export interface CopilotUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  /** USD, when OpenRouter reports it (usage accounting requested). */
  costUsd: number | null;
}

export interface StreamResult {
  text: string;
  usage: CopilotUsage;
  model: string;
}

export class CopilotError extends Error {
  readonly kind:
    | "no-key"
    | "auth"
    | "credits"
    | "model"
    | "rate-limit"
    | "network"
    | "aborted"
    | "http";
  constructor(kind: CopilotError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

function httpError(status: number, detail: string, model: string): CopilotError {
  const suffix = detail ? ` (${detail})` : "";
  if (status === 401 || status === 403)
    return new CopilotError(
      "auth",
      `OpenRouter rejected the API key${suffix}. Check the key in Copilot settings.`,
    );
  if (status === 402)
    return new CopilotError(
      "credits",
      `OpenRouter account is out of credits${suffix}. Top up at openrouter.ai, then send again.`,
    );
  if (status === 404)
    return new CopilotError(
      "model",
      `Model “${model}” was not found on OpenRouter${suffix}. Check the model id in Copilot settings.`,
    );
  if (status === 429)
    return new CopilotError(
      "rate-limit",
      `OpenRouter rate limit hit${suffix}. Wait a moment and send again.`,
    );
  return new CopilotError(
    "http",
    `OpenRouter returned HTTP ${status}${suffix}. Nothing was inserted; send again to retry.`,
  );
}

interface StreamChunk {
  model?: string;
  choices?: { delta?: { content?: string } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
  };
  error?: { message?: string; code?: number };
}

/**
 * Stream one chat completion. `fetchImpl` is injectable for tests.
 * Calls onToken with the accumulated text as chunks arrive.
 */
export async function streamChat({
  settings,
  messages,
  signal,
  onToken,
  fetchImpl,
}: {
  settings: CopilotSettings;
  messages: ChatMessage[];
  signal?: AbortSignal;
  onToken?: (accumulated: string) => void;
  fetchImpl?: typeof fetch;
}): Promise<StreamResult> {
  const apiKey = settings.apiKey.trim();
  if (!apiKey)
    throw new CopilotError(
      "no-key",
      "No OpenRouter API key yet. Add one in Copilot settings below — it stays in this browser only.",
    );
  const model = settings.model.trim() || DEFAULT_MODEL;
  const doFetch = fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await doFetch(OPENROUTER_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Clinical Notes",
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        usage: { include: true },
      }),
      signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError")
      throw new CopilotError("aborted", "Stopped.");
    throw new CopilotError(
      "network",
      "Could not reach OpenRouter (network error). Copilot needs a connection — check it and send again.",
    );
  }
  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      detail = body.error?.message ?? "";
    } catch {
      /* non-JSON error body: status alone names it */
    }
    throw httpError(response.status, detail, model);
  }
  if (!response.body)
    throw new CopilotError(
      "network",
      "OpenRouter sent an empty response. Send again to retry.",
    );

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let resolvedModel = model;
  const usage: CopilotUsage = {
    promptTokens: null,
    completionTokens: null,
    costUsd: null,
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let chunk: StreamChunk;
        try {
          chunk = JSON.parse(payload) as StreamChunk;
        } catch {
          continue; // keep-alive comment or partial frame
        }
        if (chunk.error?.message)
          throw httpError(chunk.error.code ?? 502, chunk.error.message, model);
        if (chunk.model) resolvedModel = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          onToken?.(text);
        }
        if (chunk.usage) {
          usage.promptTokens = chunk.usage.prompt_tokens ?? usage.promptTokens;
          usage.completionTokens =
            chunk.usage.completion_tokens ?? usage.completionTokens;
          usage.costUsd = chunk.usage.cost ?? usage.costUsd;
        }
      }
    }
  } catch (e) {
    if (e instanceof CopilotError) throw e;
    if (e instanceof DOMException && e.name === "AbortError")
      throw new CopilotError("aborted", "Stopped.");
    throw new CopilotError(
      "network",
      "The OpenRouter stream broke mid-reply. The partial reply is kept; send again to retry.",
    );
  } finally {
    reader.releaseLock();
  }
  return { text, usage, model: resolvedModel };
}

export function formatUsage(usage: CopilotUsage, model: string): string {
  const parts = [model];
  if (usage.promptTokens !== null || usage.completionTokens !== null)
    parts.push(
      `${usage.promptTokens ?? "?"} in / ${usage.completionTokens ?? "?"} out tokens`,
    );
  if (usage.costUsd !== null)
    parts.push(
      usage.costUsd < 0.01
        ? `$${usage.costUsd.toFixed(4)}`
        : `$${usage.costUsd.toFixed(3)}`,
    );
  return parts.join(" · ");
}

/* ---------- insert placement + cursor memory ---------- */

export type InsertMode = "cursor" | "append";

/**
 * Place reply text into a note body. Append joins at the end with a
 * blank line; cursor inserts at the remembered offset (clamped),
 * padding with newlines only where needed so surrounding text is
 * never glued together. Untouched regions stay byte-identical.
 */
export function placeInsert(
  body: string,
  insert: string,
  mode: InsertMode,
  cursor: number | null,
): string {
  const text = insert.trim();
  if (!text) return body;
  if (mode === "append" || cursor === null) {
    if (!body.trim()) return `${text}\n`;
    return `${body.replace(/\n+$/, "")}\n\n${text}\n`;
  }
  const at = Math.max(0, Math.min(cursor, body.length));
  const before = body.slice(0, at);
  const after = body.slice(at);
  const lead = before && !before.endsWith("\n") ? "\n\n" : before.endsWith("\n\n") || !before ? "" : "\n";
  const trail = after && !after.startsWith("\n") ? "\n\n" : after.startsWith("\n\n") || !after ? "\n" : "\n";
  return `${before}${lead}${text}${trail}${after}`;
}

/* Last editor cursor offset per note path, this session only, so
 * "Insert at cursor" lands where editing last stopped. */
const cursorByPath = new Map<string, number>();

export function rememberCursor(path: string, offset: number): void {
  if (path && Number.isFinite(offset) && offset >= 0)
    cursorByPath.set(path, offset);
}

export function recallCursor(path: string): number | null {
  return cursorByPath.get(path) ?? null;
}
