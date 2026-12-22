/* Lazy surfaces + per-note Evidence (moved verbatim from App.tsx,
 * tranche B): heavy screens load on first use, not at shell start,
 * and stay mounted after their first visit. */
import { Suspense, lazy, useEffect } from "react";
import type { GithubConnection } from "../github";
import type { CaptureInput, CaptureResult, DisplayNote, Notice } from "./types";
import { useBasket } from "../features/evidence/basket-store";
import { useBasketSessionTracking, type ReviewStateApi } from "../features/review/review-state";

/* Heavy surfaces load on first use, not at shell start: Evidence
 * (engine + landmark registry + cited-source scan), Files (tree/ops/
 * trash UI), the editor, capture and merge review. Each stays mounted
 * after its first visit, so in-progress state survives tab switches
 * exactly as before. */
export const EvidenceHome = lazy(() =>
  import("../features/evidence/evidence-home").then((m) => ({
    default: m.EvidenceHome,
  })),
);
export const Files = lazy(() =>
  import("../features/files/files").then((m) => ({ default: m.Files })),
);
export const UpdateEditor = lazy(() =>
  import("../features/review/update-editor").then((m) => ({
    default: m.UpdateEditor,
  })),
);
export const CaptureSheet = lazy(() =>
  import("../features/capture/capture-sheet").then((m) => ({
    default: m.CaptureSheet,
  })),
);
export const MergeReview = lazy(() =>
  import("../features/editor/merge-review").then((m) => ({
    default: m.MergeReview,
  })),
);
export const InlineStagedEditor = lazy(() =>
  import("../features/files/staged-inline-editor").then((m) => ({
    default: m.InlineStagedEditor,
  })),
);
export const BasketPanel = lazy(() =>
  import("../features/evidence/basket").then((m) => ({
    default: m.BasketPanel,
  })),
);
/* Per-note Evidence: a right-sidebar section below Properties, so
 * the note and its evidence read side by side. Loads on first
 * expand of that section (see the latch in App), keeping the
 * evidence engine out of the shell's initial execution graph. */
export const EvidenceView = lazy(() =>
  import("../features/evidence/evidence-view").then((m) => ({
    default: m.EvidenceView,
  })),
);
export const CopilotPanel = lazy(() =>
  import("../features/copilot/copilot-panel").then((m) => ({
    default: m.CopilotPanel,
  })),
);
export const GithubPanel = lazy(() =>
  import("../features/settings/github-panel").then((m) => ({
    default: m.GithubPanel,
  })),
);
/* Review (+ Study inside it), Inbox and the quick-add CaptureForm
 * are not the default /notes route: lazy like Evidence/Files.
 * They already unmounted on mode switch, so behaviour is unchanged
 * apart from a first-visit Loading… in the list pane. */
export const ReviewHome = lazy(() =>
  import("../features/review/review-home").then((m) => ({
    default: m.ReviewHome,
  })),
);
export const Inbox = lazy(() =>
  import("../features/inbox/inbox").then((m) => ({ default: m.Inbox })),
);
export const InboxDetailPage = lazy(() =>
  import("../features/inbox/inbox").then((m) => ({
    default: m.InboxDetailPage,
  })),
);
export const CaptureForm = lazy(() =>
  import("../features/inbox/capture-form").then((m) => ({
    default: m.CaptureForm,
  })),
);

/** Sidebar Evidence for one note, with the review-session stamps
 *  the old Evidence view carried: evidence-opened time and basket
 *  picks collected while this note's evidence is showing. Keyed by
 *  note slug by the caller, so each note starts a fresh session. */
export function NoteEvidence({
  note,
  allNotes,
  github,
  review,
  onCapture,
  onNotice,
}: {
  note: DisplayNote;
  allNotes: DisplayNote[];
  github: GithubConnection | null;
  review: ReviewStateApi;
  onCapture: (input: CaptureInput) => Promise<CaptureResult>;
  onNotice: (notice: Notice) => void;
}) {
  const basket = useBasket();
  useBasketSessionTracking(
    note.repoPath,
    basket.items.map((i) => i.key),
    review.recordBasketKeys,
  );
  useEffect(() => {
    review.markEvidenceOpened(note.repoPath);
  }, [note.repoPath, review]);
  return (
    <Suspense fallback={<p className="state-msg" role="status">Loading…</p>}>
      <EvidenceView
        note={note}
        allNotes={allNotes}
        github={github}
        onCapture={onCapture}
        onNotice={onNotice}
      />
    </Suspense>
  );
}
