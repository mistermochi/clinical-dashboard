import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";
import { ShellAlerts, type ShellAlertsProps } from "./shell-alerts";

function alertsWith(over: Partial<ShellAlertsProps> = {}): ShellAlertsProps {
  return {
    notice: null,
    setNotice: () => {},
    mode: "notes",
    ghError: null,
    setGhError: () => {},
    statePending: false,
    stateError: false,
    refetchState: async () => {},
    ...over,
  };
}

describe("ShellAlerts", () => {
  test("API failure shows Could not load notes with a Retry button", () => {
    const html = renderToString(<ShellAlerts {...alertsWith({ stateError: true })} />);
    expect(html).toContain("shell-alerts");
    expect(html).toContain("Could not load notes.");
    expect(html).toContain("Retry");
    expect(html).toContain('role="alert"');
  });

  test("loading and notice render at shell level", () => {
    const html = renderToString(
      <ShellAlerts
        {...alertsWith({
          notice: { text: "Saved." },
          statePending: true,
        })}
      />,
    );
    expect(html).toContain("Saved.");
    expect(html).toContain("Loading…");
    expect(html).toContain("Dismiss message");
  });

  test("GitHub error shows outside Settings, hidden inside it", () => {
    expect(
      renderToString(<ShellAlerts {...alertsWith({ ghError: "GitHub unreachable" })} />),
    ).toContain("GitHub unreachable");
    expect(
      renderToString(
        <ShellAlerts {...alertsWith({ ghError: "GitHub unreachable", mode: "github" })} />,
      ),
    ).toBe("");
  });

  test("nothing to report renders nothing (no layout strip)", () => {
    expect(renderToString(<ShellAlerts {...alertsWith()} />)).toBe("");
  });
});
