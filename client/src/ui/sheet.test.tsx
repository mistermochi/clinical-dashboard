/* Sheet primitive presentation (UX audit P0-3): standard visible
 * head row, modal semantics. Trap/restore/scroll-lock/dirty-confirm
 * behaviour is DOM-effect code, verified in the preview harness
 * (ux2-* screenshots), not SSR.
 * Run: bun test sheet.test.tsx */
import { Sheet } from "./primitives";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

describe("Sheet", () => {
  test("title renders a visible head row with Close", () => {
    const html = renderToString(
      <Sheet label="Trash" title="Trash" onClose={() => {}}>
        <p>Trash is empty.</p>
      </Sheet>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Trash"');
    expect(html).toContain("ui-sheet-head");
    expect(html).toContain(">Trash</h2>");
    expect(html).toContain(">Close</button>");
    expect(html).not.toContain("ui-sheet-discard");
  });

  test("no title, no head row (consumer carries its own heading)", () => {
    const html = renderToString(
      <Sheet label="Combine versions" dirty onClose={() => {}}>
        <h3>Combine versions — Acne</h3>
      </Sheet>,
    );
    expect(html).not.toContain("ui-sheet-head");
    /* Dirty confirm appears only after a close attempt, not upfront. */
    expect(html).not.toContain("Discard");
  });
});
