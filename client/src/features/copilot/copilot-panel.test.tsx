/* Copilot panel (audit P1-12): Retry on the error turn, Send
 * disabled when empty, title-only send labelled prominently, and
 * no aria-live on the turns list (streamed tokens must not flood
 * AT — completion is announced by the sr-only status region).
 * Streaming/announcement transitions are verified in the preview
 * harness (ux5-* screenshots + checks); SSR pins presentation.
 * Run: bun test copilot-panel.test.tsx */
import { CopilotPanel } from "./copilot-panel";
import type { CopilotApi } from "./use-copilot";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

function fakeCopilot(overrides: Record<string, unknown> = {}): CopilotApi {
  return {
    settings: { apiKey: "sk-or-test", model: "test/model" },
    setSettings: () => {},
    toggles: { note: true, selection: true, basket: false, linked: false },
    setToggles: () => {},
    context: {
      noteTitle: "Asthma",
      noteBody: "## Assessment\n\nWheeze.",
      selection: "",
      basket: [],
      linked: [],
    },
    thread: { streaming: false, turns: [] },
    send: async () => {},
    retry: async () => {},
    stop: () => {},
    clearThread: () => {},
    clearSelection: () => {},
    sessionCostUsd: null,
    ...overrides,
  } as unknown as CopilotApi;
}

function render(copilot: CopilotApi): string {
  return renderToString(
    <CopilotPanel copilot={copilot} noteTitle="Asthma" onInsert={() => {}} />,
  );
}

describe("CopilotPanel", () => {
  test("Send is disabled while the draft is empty", () => {
    const html = render(fakeCopilot());
    expect(html).toMatch(/<button[^>]*disabled[^>]*>\s*Send\s*<\/button>/);
  });

  test("error turn offers Retry, no retyping needed", () => {
    const html = render(
      fakeCopilot({
        thread: {
          streaming: false,
          turns: [
            { id: 1, role: "user", text: "What is missing?" },
            { id: 2, role: "assistant", text: "", error: "Rate limit (429)." },
          ],
        },
      }),
    );
    expect(html).toContain("Rate limit (429).");
    expect(html).toContain('aria-label="Retry last Copilot question"');
    expect(html).toContain(">Retry</button>");
  });

  test("turns list is not a live region; completion status exists", () => {
    const html = render(
      fakeCopilot({
        thread: {
          streaming: true,
          turns: [
            { id: 1, role: "user", text: "Hi" },
            { id: 2, role: "assistant", text: "Partial tok" },
          ],
        },
      }),
    );
    expect(html).not.toContain("aria-live");
    expect(html).toContain('class="sr-only" role="status"');
    expect(html).toContain("Partial tok");
  });

  test("body not loaded: title-only chip, warning and Send label", () => {
    const html = render(
      fakeCopilot({
        context: {
          noteTitle: "Asthma",
          noteBody: null,
          selection: "",
          basket: [],
          linked: [],
        },
      }),
    );
    expect(html).toContain("Note title only (body not loaded)");
    expect(html).toContain("copilot-title-only");
    expect(html).toContain("title only");
    expect(html).toContain("Sends: note “Asthma” — title only, body not loaded");
    expect(html).toContain('aria-label="Send (note title only — body not loaded)"');
  });

  test("body loaded: no title-only warning", () => {
    const html = render(fakeCopilot());
    expect(html).toContain("Note (full text)");
    expect(html).not.toContain("copilot-title-only");
  });
});
