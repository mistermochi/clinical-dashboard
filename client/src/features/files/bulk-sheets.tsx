/* Files Phase 5 sheets: bulk Move to… and bulk Move to trash.
 * One preview for the whole selection — counts, collisions and
 * per-item skips named — then the composed ops stage together and
 * land in the same one PR from Review. */
import { todayLocal } from "../../github";
import { Button, Sheet, TextField } from "../../ui/primitives";
import {
  type BulkCompose,
  type SelectionItem,
  composeBulkMove,
  composeBulkTrash,
} from "./bulk";
import { type StagedOp, countInboundLinks, folderPaths, opLabel } from "./ops";
import { type ScanBody, computeLinkPlan } from "./links";
import { AffectedLinks } from "./op-sheets";
import { type OverlayFile } from "./ops";
import { useMemo, useState } from "react";

const baseOf = (path: string) => path.split("/").pop() ?? path;

function ComposePreview({
  compose,
  verb,
}: {
  compose: BulkCompose;
  verb: string;
}) {
  return (
    <>
      <p className="files-delete-summary" role="status">
        {compose.ops.length === 0
          ? `Nothing can ${verb} — every selected item is skipped below.`
          : `${verb === "move" ? "Move" : "Move to trash"} ${compose.moved.length} item${compose.moved.length === 1 ? "" : "s"} (${compose.fileCount} file${compose.fileCount === 1 ? "" : "s"}) as ${compose.ops.length} staged change${compose.ops.length === 1 ? "" : "s"} — one PR from Review.`}
      </p>
      {compose.ops.length > 0 && (
        <ul className="files-entry-list mono files-delete-list">
          {compose.ops.slice(0, 30).map((op) => (
            <li key={op.id}>{opLabel(op)}</li>
          ))}
          {compose.ops.length > 30 && (
            <li>… +{compose.ops.length - 30} more</li>
          )}
        </ul>
      )}
      {compose.skipped.length > 0 && (
        <div className="files-ambiguous" role="alert">
          <p>
            Skipped {compose.skipped.length} item
            {compose.skipped.length === 1 ? "" : "s"} — the rest still{" "}
            {verb === "move" ? "move" : "go to trash"}:
          </p>
          <ul>
            {compose.skipped.slice(0, 30).map((s, i) => (
              <li key={`${s.path}-${i}`} className="mono">
                {s.path}
                {s.folder ? "/" : ""} — {s.reason}
              </li>
            ))}
            {compose.skipped.length > 30 && (
              <li>… +{compose.skipped.length - 30} more</li>
            )}
          </ul>
        </div>
      )}
    </>
  );
}

function ProtectedAck({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className="files-check">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      This touches a protected path (system / Template / assets) — stage
      it anyway
    </label>
  );
}

export function BulkMoveSheet({
  selection,
  overlayFiles,
  bodies,
  initialDest,
  onStageMany,
  onClose,
}: {
  selection: SelectionItem[];
  overlayFiles: OverlayFile[];
  bodies: ScanBody[];
  /** Preset destination (drag-drop with skips/protected items). */
  initialDest?: string | null;
  onStageMany: (ops: StagedOp[], notice: string) => void;
  onClose: () => void;
}) {
  const [dest, setDest] = useState<string | null>(initialDest ?? null);
  const [query, setQuery] = useState("");
  const [protectedAck, setProtectedAck] = useState(false);
  const [keepEmpty, setKeepEmpty] = useState(true);

  const folders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ["", ...folderPaths(overlayFiles)].filter(
      (dir) => !q || (dir || "vault root").toLowerCase().includes(q),
    );
  }, [overlayFiles, query]);

  const compose = useMemo(
    () =>
      dest === null
        ? null
        : composeBulkMove(overlayFiles, selection, dest, {
            keepEmptySource: keepEmpty,
          }),
    [overlayFiles, selection, dest, keepEmpty],
  );
  const linkPlan = useMemo(
    () =>
      compose && compose.ops.length
        ? computeLinkPlan(overlayFiles, compose.ops, bodies)
        : null,
    [overlayFiles, compose, bodies],
  );
  const canStage =
    compose !== null &&
    compose.ops.length > 0 &&
    (!compose.needsProtectedAck || protectedAck);

  return (
    <Sheet
      label={`Move ${selection.length} item${selection.length === 1 ? "" : "s"} to…`}
      title={`Move ${selection.length} item${selection.length === 1 ? "" : "s"} to…`}
      dirty={dest !== null || query.trim() !== "" || protectedAck}
      discardMessage="Discard this bulk move?"
      onClose={onClose}
      className="ui-sheet--wide"
    >
      <div className="search-row files-search">
        <TextField
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search folders"
          aria-label="Search folders"
          autoComplete="off"
        />
      </div>
      <div
        className="files-move-list"
        role="listbox"
        aria-label="Destination folder"
      >
        {folders.slice(0, 100).map((dir) => (
          <button
            key={dir || "(root)"}
            type="button"
            role="option"
            aria-selected={dest === dir}
            className={`files-move-item${dest === dir ? " is-selected" : ""}`}
            onClick={() => setDest(dir)}
          >
            {dir ? `${dir}/` : "Vault root"}
          </button>
        ))}
        {folders.length === 0 && <p className="no-result">No folders match.</p>}
      </div>
      {compose && dest !== null && (
        <>
          <p className="files-dest mono">
            → {dest ? `${dest}/` : "vault root"}
          </p>
          <ComposePreview compose={compose} verb="move" />
          {linkPlan && linkPlan.hasLinkOps && (
            <div className="files-link-info" role="status">
              <p>
                {linkPlan.totalLinks > 0
                  ? `Links will be updated in Review: ${linkPlan.totalLinks} link${linkPlan.totalLinks === 1 ? "" : "s"} in ${linkPlan.affectedFiles} file${linkPlan.affectedFiles === 1 ? "" : "s"}.`
                  : "No inbound links in loaded notes — links are checked again in Review."}
                {linkPlan.ambiguous.length > 0
                  ? ` ${linkPlan.ambiguous.length} ambiguous link${linkPlan.ambiguous.length === 1 ? "" : "s"} will be listed there and left unchanged.`
                  : ""}
              </p>
            </div>
          )}
          {compose.needsProtectedAck && (
            <ProtectedAck
              checked={protectedAck}
              onChange={setProtectedAck}
              label="Stage protected-path bulk move anyway"
            />
          )}
          <label className="files-check">
            <input
              type="checkbox"
              aria-label="Keep empty source folders"
              checked={keepEmpty}
              onChange={(e) => setKeepEmpty(e.target.checked)}
            />
            Keep source folders that become empty (with .gitkeep)
          </label>
        </>
      )}
      <div className="files-form-actions">
        <Button variant="text" quiet type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          disabled={!canStage}
          onClick={() => {
            if (!compose) return;
            onStageMany(
              compose.ops,
              `Staged ${compose.ops.length} move${compose.ops.length === 1 ? "" : "s"}${compose.skipped.length ? ` (${compose.skipped.length} skipped)` : ""} — review in Pending when ready.`,
            );
            onClose();
          }}
        >
          Stage {compose?.ops.length ?? 0} move
          {compose?.ops.length === 1 ? "" : "s"}
        </Button>
      </div>
    </Sheet>
  );
}

export function BulkTrashSheet({
  selection,
  overlayFiles,
  bodies,
  onStageMany,
  onClose,
}: {
  selection: SelectionItem[];
  overlayFiles: OverlayFile[];
  bodies: ScanBody[];
  onStageMany: (ops: StagedOp[], notice: string) => void;
  onClose: () => void;
}) {
  const [linkMode, setLinkMode] = useState<"leave" | "strip">("leave");
  const [protectedAck, setProtectedAck] = useState(false);
  const [folderAck, setFolderAck] = useState(false);
  const [keepEmpty, setKeepEmpty] = useState(true);
  const hasFolder = selection.some((i) => i.folder);

  const compose = useMemo(
    () =>
      composeBulkTrash(overlayFiles, selection, todayLocal(), linkMode, {
        keepEmptySource: keepEmpty,
      }),
    [overlayFiles, selection, linkMode, keepEmpty],
  );

  const inbound = useMemo(() => {
    const movedPaths = new Set<string>();
    for (const item of compose.moved)
      for (const f of overlayFiles)
        if (
          item.folder ? f.path.startsWith(`${item.path}/`) : f.path === item.path
        )
          movedPaths.add(f.path);
    let total = 0;
    const files = new Set<string>();
    for (const target of movedPaths) {
      if (baseOf(target) === ".gitkeep") continue;
      const links = countInboundLinks(bodies, target, (source) =>
        movedPaths.has(source),
      );
      total += links.bare + links.pathForm;
      for (const f of links.files) files.add(f);
    }
    return { total, files: [...files] };
  }, [compose.moved, overlayFiles, bodies]);

  const stripPlan = useMemo(
    () =>
      linkMode === "strip" && compose.ops.length
        ? computeLinkPlan(overlayFiles, compose.ops, bodies)
        : null,
    [linkMode, overlayFiles, compose, bodies],
  );

  const canStage =
    compose.ops.length > 0 &&
    (!compose.needsProtectedAck || protectedAck) &&
    (!hasFolder || folderAck);

  return (
    <Sheet
      label={`Move ${selection.length} item${selection.length === 1 ? "" : "s"} to trash`}
      title={`Move ${selection.length} item${selection.length === 1 ? "" : "s"} to trash`}
      onClose={onClose}
      className="ui-sheet--wide"
    >
      <ComposePreview compose={compose} verb="trash" />
      <p className="files-delete-summary">
        Everything stays restorable from Trash until deleted permanently.
      </p>
      <div className="files-link-info" role="status">
        <p>
          {inbound.total > 0
            ? `${inbound.total} inbound link${inbound.total === 1 ? "" : "s"} in loaded notes${
                inbound.files.length
                  ? ` — in ${inbound.files.slice(0, 6).join(", ")}${inbound.files.length > 6 ? ` +${inbound.files.length - 6} more` : ""}`
                  : ""
              }.`
            : "No inbound links in loaded notes. Links in notes not loaded yet are not counted."}
        </p>
      </div>
      <div
        className="files-link-mode"
        role="radiogroup"
        aria-label="Inbound links"
      >
        <label className="files-check">
          <input
            type="radio"
            name="bulk-trash-link-mode"
            aria-label="Leave links broken"
            checked={linkMode === "leave"}
            onChange={() => setLinkMode("leave")}
          />
          Leave links broken — they work again if restored
        </label>
        <label className="files-check">
          <input
            type="radio"
            name="bulk-trash-link-mode"
            aria-label="Strip links, keep display text"
            checked={linkMode === "strip"}
            onChange={() => setLinkMode("strip")}
          />
          Strip links, keep display text — previewed below, same commit
        </label>
      </div>
      {stripPlan && <AffectedLinks plan={stripPlan} />}
      {compose.needsProtectedAck && (
        <ProtectedAck
          checked={protectedAck}
          onChange={setProtectedAck}
          label="Move protected paths to trash anyway"
        />
      )}
      {hasFolder && (
        <label className="files-check">
          <input
            type="checkbox"
            aria-label={`Move selected folders and ${compose.fileCount} files to trash`}
            checked={folderAck}
            onChange={(e) => setFolderAck(e.target.checked)}
          />
          Move the selected folders and their files to trash
        </label>
      )}
      <label className="files-check">
        <input
          type="checkbox"
          aria-label="Keep empty source folders"
          checked={keepEmpty}
          onChange={(e) => setKeepEmpty(e.target.checked)}
        />
        Keep source folders that become empty (with .gitkeep)
      </label>
      <div className="files-form-actions">
        <Button variant="text" quiet type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          className="files-danger-btn"
          disabled={!canStage}
          onClick={() => {
            onStageMany(
              compose.ops,
              `Staged ${compose.ops.length} move${compose.ops.length === 1 ? "" : "s"} to trash${compose.skipped.length ? ` (${compose.skipped.length} skipped)` : ""} — undo via Pending review, restore from Trash.`,
            );
            onClose();
          }}
        >
          Move {compose.moved.length} to trash
        </Button>
      </div>
    </Sheet>
  );
}
