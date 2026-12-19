import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { ErrorBoundary } from "./error-boundary";

/* renderToString rethrows past boundaries; drive the boundary
 * instance directly, as editor-load-boundary.test.tsx does. */
function crashedHtml(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
  const b = new ErrorBoundary(props);
  b.state = ErrorBoundary.getDerivedStateFromError(new Error("boom"));
  return renderToString(b.render() as never);
}

describe("ErrorBoundary", () => {
  test("shell variant offers Reload and Go to Notes, never blank", () => {
    const html = crashedHtml({ variant: "shell", children: null });
    expect(html).toContain("Something went wrong.");
    expect(html).toContain("boom");
    expect(html).toContain("Reload");
    expect(html).toContain("Go to Notes");
    expect(html).toContain('role="alert"');
  });

  test("pane variant keeps Back / Try again", () => {
    const html = crashedHtml({
      children: null,
      onBack: () => {},
      backLabel: "Back to notes",
    });
    expect(html).toContain("Something went wrong showing this.");
    expect(html).toContain("Back to notes");
    expect(html).toContain("Try again");
    expect(html).not.toContain("Go to Notes");
  });

  test("no error renders children", () => {
    const b = new ErrorBoundary({ variant: "shell", children: "ok" });
    expect(renderToString(b.render() as never)).toBe("ok");
  });
});
