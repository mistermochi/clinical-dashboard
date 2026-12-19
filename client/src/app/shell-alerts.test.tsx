import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { ShellAlerts } from "./shell-alerts";
import type { ShellState } from "./shell-state";

/* Minimal shell slice ShellAlerts reads; cast past the full
 * ShellState wiring object. */
function shellWith(over: Record<string, unknown>): ShellState {
  return {
    notice: null,
    setNotice: () => {},
    mode: "notes",
    vault: { ghError: null, setGhError: () => {} },
    stateQuery: { isPending: false, isError: false, refetch: async () => {} },
    ...over,
  } as unknown as ShellState;
}

describe("ShellAlerts", () => {
  test("API failure shows Could not load notes with a Retry button", () => {
    const html = renderToString(
      <ShellAlerts
        shell={shellWith({
          stateQuery: {
            isPending: false,
            isError: true,
            refetch: async () => {},
          },
        })}
      />,
    );
    expect(html).toContain("shell-alerts");
    expect(html).toContain("Could not load notes.");
    expect(html).toContain("Retry");
    expect(html).toContain('role="alert"');
  });

  test("loading and notice render at shell level", () => {
    const html = renderToString(
      <ShellAlerts
        shell={shellWith({
          notice: { text: "Saved." },
          stateQuery: {
            isPending: true,
            isError: false,
            refetch: async () => {},
          },
        })}
      />,
    );
    expect(html).toContain("Saved.");
    expect(html).toContain("Loading…");
    expect(html).toContain("Dismiss message");
  });

  test("GitHub error shows outside Settings, hidden inside it", () => {
    const vault = { ghError: "GitHub unreachable", setGhError: () => {} };
    expect(
      renderToString(<ShellAlerts shell={shellWith({ vault })} />),
    ).toContain("GitHub unreachable");
    expect(
      renderToString(
        <ShellAlerts shell={shellWith({ vault, mode: "github" })} />,
      ),
    ).toBe("");
  });

  test("nothing to report renders nothing (no layout strip)", () => {
    expect(renderToString(<ShellAlerts shell={shellWith({})} />)).toBe("");
  });
});
