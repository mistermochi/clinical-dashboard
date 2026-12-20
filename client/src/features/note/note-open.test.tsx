/* New/staged note open paths must never render a blank screen:
 * empty body says so (not perpetual Loading), and a render crash
 * shows a fallback with a way back. */
import { describe, expect, test } from "vitest";
import { renderToString } from "react-dom/server";
import { OriginalBody } from "./original-body";
import { Markdown } from "../../markdown";
import { ErrorBoundary } from "../../ui/error-boundary";
import type { DisplayNote } from "../../app/types";

const stagedShell = {
  id: 0,
  slug: "files-clinical-condition-endo-new-note",
  title: "New note",
  specialty: "",
  volatility: "",
  depth: "",
  status: "",
  reviewDue: "",
  batchDue: "9999-12-31",
  evidenceLastChecked: null,
  evidenceSources: [],
  keywords: "",
  aliases: [],
  repoPath: "clinical/condition/endo/New note.md",
  outcome: null,
  outcomeAt: null,
  flag: null,
  uncertainties: [],
  live: false,
  noteType: "other",
  folderSpecialty: "",
  body: "",
  bodyLoaded: true,
  vault: true,
} as unknown as DisplayNote;

describe("new note open", () => {
  test("empty loaded body is named, not perpetual Loading", () => {
    const html = renderToString(
      <OriginalBody
        note={stagedShell}
        allNotes={[stagedShell]}
        onOpenNote={() => {}}
        bodyLoading={false}
        bodyError={null}
      />,
    );
    expect(html).toContain("This note is empty.");
    expect(html).not.toContain("Loading");
  });

  test("unloaded body still shows Loading", () => {
    const html = renderToString(
      <OriginalBody
        note={{ ...stagedShell, body: undefined, bodyLoaded: false }}
        allNotes={[stagedShell]}
        onOpenNote={() => {}}
        bodyLoading={false}
        bodyError={null}
      />,
    );
    expect(html).toContain("Loading");
  });

  test("condition-template placeholder lines do not recurse forever", () => {
    // Regression: template guidance lines start with "<…>", hit the
    // HTML-block branch, cleaned to themselves, and parseBlocks
    // recursed until "Maximum call stack size exceeded" on open.
    const body = [
      "### Definition",
      "",
      "<Textbook first: the definition the source uses, its scope, and",
      "any operational criteria. Cite: Surname [edition] Ch.N.>",
      "",
      "<br>",
      "",
      "Real content.",
    ].join("\n");
    const html = renderToString(
      <OriginalBody
        note={{ ...stagedShell, body, bodyLoaded: true }}
        allNotes={[stagedShell]}
        onOpenNote={() => {}}
        bodyLoading={false}
        bodyError={null}
      />,
    );
    expect(html).toContain("Definition");
    expect(html).toContain("Textbook first");
    expect(html).toContain("Real content.");
  });

  test("unstripped HTML block tags render instead of recursing", () => {
    const html = renderToString(
      <Markdown source={"<sup>2</sup> and <foo>bar</foo>"} />,
    );
    expect(html).toContain("bar");
  });

  test("same-line display math interrupts a paragraph and footnotes render", () => {
    const body = [
      "note1",
      "test notes",
      "note 1 [^1]",
      "note 2 [^2]",
      "note line repeated",
      "The area is $A = \\pi r^2$.",
      "$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$",
      "[^1]: Footnote 123",
      "[^2]: Footnote 234",
    ].join("\n");
    const html = renderToString(<Markdown source={body} />);

    expect(html).toContain('class="md-mathblock"');
    expect(html).toContain("</p><div class=\"md-mathblock\">");
    expect(html).toContain('class="md-math"');
    expect(html).toContain('aria-label="Footnote 1"');
    expect(html).toContain("Footnote 123");
    expect(html).toContain("Footnote 234");
  });

  test("error boundary fallback replaces blank screen", () => {
    // renderToString rethrows past boundaries; drive the boundary
    // state machine directly (client rendering uses the same path).
    const boundary = new ErrorBoundary({
      onBack: () => {},
      backLabel: "Back to notes",
      children: null,
    });
    boundary.state = ErrorBoundary.getDerivedStateFromError(
      new Error("boom"),
    );
    const html = renderToString(<>{boundary.render()}</>);
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Back to notes");
  });
});
