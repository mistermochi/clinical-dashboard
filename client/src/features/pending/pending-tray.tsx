/* Unified Pending tray (Simplify Phase C): one sheet, opened from
 * the status pill, grouping everything waiting on the user. Each
 * group shares one presentation — title + count, plain summary,
 * items, one primary action into the existing flow, discard only
 * where safe (two-tap confirm). Diff review/submit stay in the
 * flows themselves (Files review, editor, merge review, basket);
 * item details carry the same diff summary those reviews show. */
import { instantLabel } from "../../app/helpers";
import { type State } from "../../app/types";
import { IconExt } from "../../ui/icons";
import { Badge, Button, ConfirmButton, Sheet } from "../../ui/primitives";
import {
  PENDING_DEFINITION,
  type PendingGroup,
  type PendingGroupId,
  type PendingModel,
} from "./pending";
import { useState } from "react";

export interface OpenFilesPr {
  number: number;
  url: string;
  committedCount: number;
}

export function PendingTray({
  model,
  state,
  openFilesPr,
  groupErrors,
  onClose,
  onAction,
  onSecondary,
  onDiscardGroup,
  onOpenDraft,
  onDiscardDraft,
  onOpenStatus,
}: {
  model: PendingModel;
  /** For the queued-actions export + last-synced line. */
  state: State | undefined;
  /** Already-submitted files PR: shown for orientation, not counted. */
  openFilesPr: OpenFilesPr | null;
  groupErrors: Partial<Record<PendingGroupId, string | null>>;
  onClose: () => void;
  onAction: (group: PendingGroup) => void;
  onSecondary: (group: PendingGroup) => void;
  onDiscardGroup: (group: PendingGroup) => void;
  onOpenDraft: (path: string) => void;
  onDiscardDraft: (path: string) => void;
  /** Status sheet (connection / Refresh vault): on phone the
   *  Pending pill replaces the status dot when count > 0, so the
   *  tray carries the way back to it. */
  onOpenStatus?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const exportJson = () =>
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        lastSyncedAt: state?.lastSyncedAt ?? null,
        pending: state?.pending ?? [],
      },
      null,
      2,
    );
  const download = () => {
    const blob = new Blob([exportJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "clinical-notes-pending.json";
    a.click();
    URL.revokeObjectURL(url);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportJson());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      download();
    }
  };

  return (
    <Sheet
      label="Pending changes"
      title="Pending changes"
      onClose={onClose}
      className="ui-sheet--wide"
    >
      <div className="pending-tray">
        <p className="pending-tray-definition">{PENDING_DEFINITION}</p>

        {model.total === 0 ? (
          <p className="pending-tray-empty">
            Nothing pending — you&apos;re all caught up.
          </p>
        ) : (
          model.groups.map((group, groupIndex) => {
            const error = groupErrors[group.id];
            return (
              <section
                key={group.id}
                className="pending-group"
                aria-label={`${group.title}, ${group.count}`}
              >
                <div className="pending-group-head">
                  <h3 className="pending-group-title">{group.title}</h3>
                  <Badge className="pending-group-count">{group.count}</Badge>
                </div>
                <p className="pending-group-summary">{group.summary}</p>
                <ul className="pending-items">
                  {group.items.map((item) => {
                    return (
                      <li key={item.key} className="pending-item">
                        <span className="pending-item-main">
                          <span className="pending-item-label">{item.label}</span>
                          {item.detail && (
                            <span className="pending-item-detail">
                              {item.detail}
                            </span>
                          )}
                        </span>
                        {item.draftPath && (
                          <span className="pending-item-actions">
                            <Button
                              variant="text"
                              type="button"
                              aria-label={`Open draft: ${item.label}`}
                              onClick={() => onOpenDraft(item.draftPath as string)}
                            >
                              Open
                            </Button>
                            <ConfirmButton
                              variant="text"
                              danger
                              type="button"
                              aria-label={`Discard draft: ${item.label}`}
                              confirmLabel="Discard draft? Tap again"
                              confirmAriaLabel={`Confirm discard draft: ${item.label}`}
                              onConfirm={() =>
                                onDiscardDraft(item.draftPath as string)
                              }
                            >
                              Discard
                            </ConfirmButton>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {error && (
                  <p className="pending-group-error" role="alert">
                    {error}
                  </p>
                )}
                {(group.actionLabel || group.secondaryLabel || group.discardLabel) && (
                  <div className="pending-group-actions">
                    {group.actionLabel && (
                      <Button
                        variant={groupIndex === 0 ? "primary" : "quiet"}
                        type="button"
                        aria-label={`${group.actionLabel} — ${group.title}`}
                        onClick={() => onAction(group)}
                      >
                        {group.actionLabel}
                      </Button>
                    )}
                    {group.secondaryLabel && (
                      <Button
                        variant="quiet"
                        type="button"
                        aria-label={`${group.secondaryLabel} — ${group.title}`}
                        onClick={() => onSecondary(group)}
                      >
                        {group.secondaryLabel}
                      </Button>
                    )}
                    {group.discardLabel && (
                      <ConfirmButton
                        variant="text"
                        danger
                        type="button"
                        aria-label={`${group.discardLabel} — ${group.title}`}
                        confirmLabel={`${group.discardLabel}? Tap again`}
                        confirmAriaLabel={`Confirm ${group.discardLabel.toLowerCase()} — ${group.title}`}
                        onConfirm={() => onDiscardGroup(group)}
                      >
                        {group.discardLabel}
                      </ConfirmButton>
                    )}
                  </div>
                )}
              </section>
            );
          })
        )}

        {openFilesPr && (
          <p className="pending-tray-submitted">
            Files PR{" "}
            <a href={openFilesPr.url} target="_blank" rel="noopener">
              #{openFilesPr.number} {IconExt}
            </a>{" "}
            is open on GitHub ({openFilesPr.committedCount} change
            {openFilesPr.committedCount === 1 ? "" : "s"}) — already
            submitted, not counted above.
          </p>
        )}

        <div className="pending-tray-foot">
          {onOpenStatus && (
            <Button variant="text" quiet type="button" onClick={onOpenStatus}>
              Status &amp; refresh
            </Button>
          )}
          <span>
            Last synced:{" "}
            {state?.lastSyncedAt ? instantLabel(state.lastSyncedAt) : "never"}
          </span>
          {(state?.pendingCount ?? 0) > 0 && (
            <span className="pending-tray-export">
              <Button variant="text" quiet type="button" onClick={() => void copy()}>
                {copied ? "Copied" : "Copy queued JSON"}
              </Button>
              <Button variant="text" quiet type="button" onClick={download}>
                Download
              </Button>
            </span>
          )}
        </div>
      </div>
    </Sheet>
  );
}
