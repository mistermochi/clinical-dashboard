/* Copilot Phase 1: context assembly honours the chips exactly,
 * streaming parses SSE with usage/cost, errors are named, and
 * insert placement never glues or rewrites untouched text.
 * Run: bun test copilot.test.ts */
import {
  type CopilotContext,
  CopilotError,
  buildMessages,
  buildSystemMessage,
  contextSummary,
  formatUsage,
  placeInsert,
  streamChat,
} from "./openrouter";
import { describe, expect, test } from "bun:test";

const context: CopilotContext = {
  noteTitle: "Asthma",
  noteBody: "## Assessment\n\nWheeze.",
  noteSummary: "## Summary\n\nAsthma summary.",
  selection: "Wheeze.",
  basket: [
    {
      title: "GINA 2026",
      journal: "GINA",
      year: "2026",
      url: "https://example.org/gina",
      abstract: "Abstract text.",
    },
  ],
  linked: [{ title: "COPD", body: "COPD body." }],
};

const allOn = { note: true, selection: true, basket: true, linked: true };
const allOff = { note: false, selection: false, basket: false, linked: false };

describe("context chips", () => {
  test("all on: every block present, summary discloses each", () => {
    const system = buildSystemMessage(context, allOn);
    expect(system).toContain("Open note: Asthma");
    expect(system).toContain("Wheeze.");
    expect(system).toContain("Selected text");
    expect(system).toContain("Evidence basket");
    expect(system).toContain("GINA 2026");
    expect(system).toContain("Linked notes");
    expect(system).toContain("COPD body.");
    expect(contextSummary(context, allOn)).toEqual([
      "note “Asthma” (full text)",
      "selection (7 chars)",
      "evidence basket (1 items)",
      "linked notes (1)",
    ]);
  });

  test("all off: no note content leaves, summary empty", () => {
    const system = buildSystemMessage(context, allOff);
    expect(system).not.toContain("Wheeze");
    expect(system).not.toContain("GINA");
    expect(system).not.toContain("COPD body");
    expect(contextSummary(context, allOff)).toEqual([]);
  });

  test("body not loaded: summary sent and labelled as such", () => {
    const noBody = { ...context, noteBody: null };
    const system = buildSystemMessage(noBody, allOn);
    expect(system).toContain("summary only");
    expect(system).toContain("Asthma summary.");
    expect(contextSummary(noBody, allOn)[0]).toContain("summary only");
  });

  test("messages: system, history, question in order", () => {
    const messages = buildMessages(
      context,
      allOff,
      [{ role: "assistant", content: "Earlier reply." }],
      "What next?",
    );
    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "assistant",
      "user",
    ]);
    expect(messages[2]?.content).toBe("What next?");
  });
});

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status });
}

const settings = { apiKey: "sk-or-test", model: "test/model" };
const messages = [{ role: "user" as const, content: "Hi" }];

describe("streamChat", () => {
  test("parses deltas across frames, captures usage and cost", async () => {
    const seen: string[] = [];
    let requestBody = "";
    let auth = "";
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      requestBody = String(init.body);
      auth = String(
        (init.headers as Record<string, string>).Authorization ?? "",
      );
      return sseResponse([
        ": keep-alive\n\n",
        'data: {"model":"test/model-x","choices":[{"delta":{"content":"Hel"}}]}\n',
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n',
        'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":9,"cost":0.0012}}\n',
        "data: [DONE]\n",
      ]);
    }) as unknown as typeof fetch;
    const result = await streamChat({
      settings,
      messages,
      fetchImpl,
      onToken: (text) => seen.push(text),
    });
    expect(result.text).toBe("Hello");
    expect(seen).toEqual(["Hel", "Hello"]);
    expect(result.model).toBe("test/model-x");
    expect(result.usage).toEqual({
      promptTokens: 120,
      completionTokens: 9,
      costUsd: 0.0012,
    });
    expect(auth).toBe("Bearer sk-or-test");
    const parsed = JSON.parse(requestBody) as Record<string, unknown>;
    expect(parsed.stream).toBe(true);
    expect(parsed.usage).toEqual({ include: true });
    expect(formatUsage(result.usage, result.model)).toContain("$0.0012");
  });

  test("no key: named error, fetch never called", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return sseResponse([]);
    }) as unknown as typeof fetch;
    await expect(
      streamChat({ settings: { apiKey: " ", model: "m" }, messages, fetchImpl }),
    ).rejects.toMatchObject({ kind: "no-key" });
    expect(called).toBe(false);
  });

  test("401/402/404/429 map to named errors", async () => {
    for (const [status, kind] of [
      [401, "auth"],
      [402, "credits"],
      [404, "model"],
      [429, "rate-limit"],
    ] as const) {
      const fetchImpl = (async () =>
        new Response(JSON.stringify({ error: { message: "detail" } }), {
          status,
        })) as unknown as typeof fetch;
      const error = await streamChat({ settings, messages, fetchImpl }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(CopilotError);
      expect((error as CopilotError).kind).toBe(kind);
      expect((error as CopilotError).message).toContain("detail");
    }
  });

  test("network failure is named, abort is stopped", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(
      streamChat({ settings, messages, fetchImpl: down }),
    ).rejects.toMatchObject({ kind: "network" });
    const aborted = (async () => {
      throw new DOMException("aborted", "AbortError");
    }) as unknown as typeof fetch;
    await expect(
      streamChat({ settings, messages, fetchImpl: aborted }),
    ).rejects.toMatchObject({ kind: "aborted" });
  });
});

describe("placeInsert", () => {
  test("append joins with a blank line, trims trailing newlines", () => {
    expect(placeInsert("Body.\n\n\n", "New section.", "append", null)).toBe(
      "Body.\n\nNew section.\n",
    );
    expect(placeInsert("", "Only.", "append", null)).toBe("Only.\n");
    expect(placeInsert("Body.", "  ", "append", null)).toBe("Body.");
  });

  test("cursor inserts without gluing, untouched text identical", () => {
    const body = "First para.\n\nSecond para.";
    const at = body.indexOf("Second");
    expect(placeInsert(body, "Inserted.", "cursor", at)).toBe(
      "First para.\n\nInserted.\n\nSecond para.",
    );
    const mid = placeInsert("Hello world.", "brave", "cursor", 6);
    expect(mid).toBe("Hello \n\nbrave\n\nworld.");
    expect(placeInsert(body, "End.", "cursor", 9999)).toBe(
      "First para.\n\nSecond para.\n\nEnd.\n",
    );
  });

  test("cursor unknown falls back to append", () => {
    expect(placeInsert("Body.", "Tail.", "cursor", null)).toBe(
      "Body.\n\nTail.\n",
    );
  });
});
