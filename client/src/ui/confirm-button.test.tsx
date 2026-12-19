/* Two-tap confirm primitive (UX audit P1-10): the shared pattern
 * behind Discard / Clear / Disconnect / Done / Refresh confirms.
 * Arming behaviour (first tap arms, second runs, 4s/blur/resetKey
 * disarm) is DOM-effect code verified in the preview harness
 * (ux4-* screenshots); SSR pins the initial presentation: the
 * action label, danger styling from the first render, and no
 * armed state leaking into first paint.
 * Run: bun test confirm-button.test.tsx */
import { ConfirmButton } from "./primitives";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

describe("ConfirmButton", () => {
  test("renders the action label, unarmed", () => {
    const html = renderToString(
      <ConfirmButton
        variant="text"
        confirmLabel="Clear chat? Tap again"
        onConfirm={() => {}}
      >
        Clear chat
      </ConfirmButton>,
    );
    expect(html).toContain(">Clear chat</button>");
    expect(html).not.toContain("Tap again");
    expect(html).not.toContain("data-confirming");
    expect(html).not.toContain("ui-btn--confirming");
  });

  test("danger is styled before arming, so Discard != Restore", () => {
    const html = renderToString(
      <ConfirmButton
        variant="text"
        danger
        confirmLabel="Discard draft? Tap again"
        onConfirm={() => {}}
      >
        Discard
      </ConfirmButton>,
    );
    expect(html).toContain("ui-btn--danger");
    expect(html).toContain(">Discard</button>");
  });

  test("aria-label passes through for icon-adjacent actions", () => {
    const html = renderToString(
      <ConfirmButton
        variant="text"
        danger
        aria-label="Discard draft: Graves"
        confirmLabel="Discard draft? Tap again"
        confirmAriaLabel="Confirm discard draft: Graves"
        onConfirm={() => {}}
      >
        Discard
      </ConfirmButton>,
    );
    expect(html).toContain('aria-label="Discard draft: Graves"');
  });
});
