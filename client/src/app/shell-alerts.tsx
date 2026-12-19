/* Shell-level notice / error / loading strip, rendered between the
 * header and the workspace in every mode and viewport.
 *
 * These used to live at the top of the main pane, which phone CSS
 * hides in list modes (no note open) — so with /api failing, a
 * phone showed header + empty body and the Retry button was 0x0
 * in a display:none pane. Nothing the user must see or tap to
 * recover may live in a pane another layout can hide. */
import { IconExt, IconX } from "../ui/icons";
import { Button, IconButton, Notice as NoticeBanner } from "../ui/primitives";
import type { ShellState } from "./shell-state";

export function ShellAlerts({ shell }: { shell: ShellState }) {
  const { notice, setNotice, mode, vault, stateQuery } = shell;
  const { ghError, setGhError } = vault;
  const showGhError = Boolean(ghError) && mode !== "github";
  if (!notice && !showGhError && !stateQuery.isPending && !stateQuery.isError)
    return null;
  return (
    <div className="shell-alerts">
      {notice && (
        <NoticeBanner role="status">
          <span>
            {notice.text}{" "}
            {notice.url && (
              <a href={notice.url} target="_blank" rel="noopener">
                {notice.urlLabel ?? "Open"} {IconExt}
              </a>
            )}
          </span>
          <IconButton
            type="button"
            aria-label="Dismiss message"
            onClick={() => setNotice(null)}
          >
            {IconX}
          </IconButton>
        </NoticeBanner>
      )}
      {showGhError && (
        <NoticeBanner tone="error" role="alert">
          <span>{ghError}</span>
          <IconButton
            type="button"
            aria-label="Dismiss error"
            onClick={() => setGhError(null)}
          >
            {IconX}
          </IconButton>
        </NoticeBanner>
      )}
      {stateQuery.isPending && (
        <p className="state-msg" role="status">
          Loading…
        </p>
      )}
      {stateQuery.isError && (
        <NoticeBanner tone="error" role="alert">
          <span>Could not load notes.</span>
          <Button
            variant="quiet"
            type="button"
            onClick={() => void stateQuery.refetch()}
          >
            Retry
          </Button>
        </NoticeBanner>
      )}
    </div>
  );
}
