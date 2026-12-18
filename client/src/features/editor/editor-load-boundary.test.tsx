import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { EditorLoadBoundary } from "./markdown-editor";

describe("EditorLoadBoundary", () => {
  test("chunk failure offers reload + source editor, not stuck loading", () => {
    const b = new EditorLoadBoundary({ children: null, onUseSource: () => {} });
    b.state = EditorLoadBoundary.getDerivedStateFromError(new Error("chunk"));
    const html = renderToString(b.render() as never);
    expect(html).toContain("Editor failed to load");
    expect(html).toContain("Use source editor");
    expect(html).toContain("Reload");
  });
});
