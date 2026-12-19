/* Note sidebar operations: actions in one order for desktop
 * sidebar and phone full-page drawer, no floating bar and no view
 * switch (Evidence is a sidebar section below Properties).
 * Run: bun test note-sidebar.test.tsx */
import { NoteSidebarOps } from "./note-sidebar";
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

const noop = () => {};

function render(study: boolean): string {
  return renderToString(
    <NoteSidebarOps
      study={study}
      busy={false}
      ghBusy={false}
      error={null}
      hasFallback={false}
      onQueueFallback={noop}
      onDismissError={noop}
      onPrimary={noop}
      onUncertain={noop}
      onSecondary={noop}
      onSource={noop}
      onNeedsUpdate={noop}
      onSkip={noop}
      onReveal={noop}
    />,
  );
}

describe("note sidebar operations", () => {
  test("actions first, no Summary/Original/Evidence switching buttons", () => {
    const html = render(false);
    const order = [
      "Actions",
      "Edit",
      "Uncertain",
      "Review",
      "Done",
      "Needs update",
      "Utilities",
      "Capture source",
      "Reveal in Notes",
    ].map((label) => html.indexOf(label));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(html).not.toContain("Capture quote");
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The view switch is gone entirely.
    expect(html).not.toContain("Summary");
    expect(html).not.toContain("Original");
    expect(html).not.toContain("Evidence");
    expect(html).not.toContain("Note view");
    // No floating action bar / overflow menu remnants.
    expect(html).not.toContain("note-actions");
    expect(html).not.toContain("More note actions");
    // Skip is Study-only.
    expect(html).not.toContain("Skip");
  });

  test("study: Done is primary, Edit secondary, Skip present", () => {
    const html = render(true);
    expect(html.indexOf("Done")).toBeLessThan(html.indexOf("Uncertain"));
    expect(html.indexOf("Uncertain")).toBeLessThan(html.indexOf("Edit"));
    expect(html).toContain("Skip");
  });
});
