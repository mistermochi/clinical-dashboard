/* Shell-level notice / error / loading strip, rendered between the
 * header and the workspace in every mode and viewport. */
import { memo, type Dispatch, type SetStateAction } from "react";
import { IconExt, IconX } from "../ui/icons";
import { Button, IconButton, Notice as NoticeBanner } from "../ui/primitives";
import type { Notice } from "./types";
import type { Mode } from "./vault-merge";

export interface ShellAlertsProps {
  notice: Notice | null;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  mode: Mode;
  ghError: string | null;
  setGhError: Dispatch<SetStateAction<string | null>>;
  statePending: boolean;
  stateError: boolean;
  refetchState: () => unknown;
}

export const ShellAlerts = memo(function ShellAlerts({
  notice,
  setNotice,
  mode,
  ghError,
  setGhError,
  statePending,
  stateError,
  refetchState,
}: ShellAlertsProps) {
  const showGhError = Boolean(ghError) && mode !== "github";
  if (!notice && !showGhError && !statePending && !stateError)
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
      {statePending && (
        <p className="state-msg" role="status">
          Loading…
        </p>
      )}
      {stateError && (
        <NoticeBanner tone="error" role="alert">
          <span>Could not load notes.</span>
          <Button
            variant="quiet"
            type="button"
            onClick={() => void refetchState()}
          >
            Retry
          </Button>
        </NoticeBanner>
      )}
    </div>
  );
});
