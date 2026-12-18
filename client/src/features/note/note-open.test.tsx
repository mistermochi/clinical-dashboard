/* New/staged note open paths must never render a blank screen:
 * empty body says so (not perpetual Loading), and a render crash
 * shows a fallback with a way back. */
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { OriginalBody } from "./original-body";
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
