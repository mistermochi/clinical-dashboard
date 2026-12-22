/* Files Phase 4 sheets: move-to-trash confirm (recursive count,
 * inbound-link preview, leave/strip choice, protected + folder
 * confirms), the Trash view grouped by date/original path, restore
 * with collision rename, permanent delete and empty-trash confirms.
 * Everything stages locally in the same one-PR model — nothing
 * reaches GitHub until Review → Open PR. */
import { todayLocal } from "../../github/base";

import { Button, Sheet, TextField } from "../../ui/primitives";
import {
  type OverlayFile,
  type StagedOp,
  countInboundLinks,
  newOpId,
  validateName,
} from "./ops";
import { type ScanBody, computeLinkPlan } from "./links";
import { AffectedLinks, siblingsIn } from "./op-sheets";
import { type RepoFile, displayName, fileKind, formatSize } from "./tree";
import {
  type TrashItem,
  deleteProtection,
  realFileCount,
  restoreCollision,
  suggestedRestorePath,
  targetsUnder,
  trashDestination,
  trashItemName,
} from "./trash";
import { useMemo, useState } from "react";

const baseOf = (path: string) => path.split("/").pop() ?? path;
const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/* ---------- move to trash ---------- */

export function DeleteSheet({
  path,
  folder,
  overlayFiles,
  bodies,
  onStage,
  onClose,
}: {
  path: string;
  folder: boolean;
  overlayFiles: OverlayFile[];
  bodies: ScanBody[];
  onStage: (op: StagedOp) => void;
  onClose: () => void;
}) {
  const [linkMode, setLinkMode] = useState<"leave" | "strip">("leave");
  const [protectedAck, setProtectedAck] = useState(false);
  const [folderAck, setFolderAck] = useState(false);
  const [keepEmpty, setKeepEmpty] = useState(true);

  const targets = useMemo(
    () => targetsUnder(overlayFiles, path, folder),
    [overlayFiles, path, folder],
  );
  const fileCount = realFileCount(targets);
  const dest = useMemo(
    () => trashDestination(overlayFiles, path, folder, todayLocal()),
    [overlayFiles, path, folder],
  );
  const protection = deleteProtection(path, folder);
  const blocked = protection === "blocked";
  const needsProtectedAck = protection === "confirm";
  /* Everything being deleted was staged in this batch and never
   * reached GitHub: trashing nets out, no trash copy is created. */
  const netsOut =
    targets.length > 0 &&
    targets.every(
      (f) => f.staged === "new" || f.staged === "folder" || f.staged === "copy",
    );

  const inbound = useMemo(() => {
    let bare = 0;
    let pathForm = 0;
    const files = new Set<string>();
    const exclude = (source: string) =>
      folder ? source.startsWith(`${path}/`) : source === path;
    for (const target of targets) {
      if (baseOf(target.path) === ".gitkeep") continue;
      const links = countInboundLinks(bodies, target.path, exclude);
      bare += links.bare;
      pathForm += links.pathForm;
      for (const f of links.files) files.add(f);
    }
    return { total: bare + pathForm, bare, pathForm, files: [...files] };
  }, [targets, bodies, folder, path]);

  const draftOp: StagedOp = {
    id: "draft",
    kind: "trash",
    from: path,
    to: dest,
    folder,
    linkMode,
    keepEmptySource: keepEmpty,
  };
  const stripPlan = useMemo(
    () =>
      linkMode === "strip"
        ? computeLinkPlan(overlayFiles, [draftOp], bodies)
        : null,
    // draftOp identity is derived from these fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linkMode, overlayFiles, bodies, path, dest, folder],
  );

  const sourceDir = dirOf(path);
  const leavesEmpty =
    sourceDir !== "" &&
    !overlayFiles.some(
      (f) =>
        f.path.startsWith(`${sourceDir}/`) &&
        f.path !== path &&
        !(folder && f.path.startsWith(`${path}/`)),
    );

  const canStage =
    !blocked &&
    targets.length > 0 &&
    (!needsProtectedAck || protectedAck) &&
    (!folder || folderAck);

  return (
    <Sheet
      label={folder ? "Move folder to trash" : "Move to trash"}
      title={folder ? "Move folder to trash" : "Move to trash"}
      onClose={onClose}
      className="ui-sheet--wide"
    >
      <p className="files-menu-path mono">
        {path}
        {folder ? "/" : ""}
      </p>
      <p className="files-delete-summary">
        {folder
          ? fileCount === 0
            ? "This empty folder moves to the trash."
            : `${fileCount} file${fileCount === 1 ? "" : "s"} inside move to the trash together.`
          : "This file moves to the trash."}{" "}
        {netsOut
          ? "It was staged in this batch and never reached GitHub, so this just cancels it — nothing will be in the trash."
          : "It stays restorable from Trash until you delete it permanently."}
      </p>
      {!netsOut && (
        <p className="files-dest mono">
          → {dest}
          {folder ? "/" : ""}
        </p>
      )}
      {folder && targets.length > 0 && (
        <ul className="files-entry-list mono files-delete-list">
          {targets.slice(0, 12).map((f) => (
            <li key={f.path}>{f.path}</li>
          ))}
          {targets.length > 12 && <li>… +{targets.length - 12} more</li>}
        </ul>
      )}

      <div className="files-link-info" role="status">
        <p>
          {inbound.total > 0
            ? `${inbound.total} inbound link${inbound.total === 1 ? "" : "s"} in loaded notes (${inbound.bare} bare, ${inbound.pathForm} path-form)${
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
            name="trash-link-mode"
            aria-label="Leave links broken"
            checked={linkMode === "leave"}
            onChange={() => setLinkMode("leave")}
          />
          Leave links broken — they work again if this is restored
        </label>
        <label className="files-check">
          <input
            type="radio"
            name="trash-link-mode"
            aria-label="Strip links, keep display text"
            checked={linkMode === "strip"}
            onChange={() => setLinkMode("strip")}
          />
          Strip links, keep display text — previewed below, same commit
        </label>
      </div>
      {stripPlan && <AffectedLinks plan={stripPlan} />}

      {blocked && (
        <p className="files-form-errors" role="alert">
          This path cannot be deleted from the panel.
        </p>
      )}
      {needsProtectedAck && !blocked && (
        <label className="files-check">
          <input
            type="checkbox"
            aria-label="Move protected path to trash anyway"
            checked={protectedAck}
            onChange={(e) => setProtectedAck(e.target.checked)}
          />
          This is a protected path (system / Template / assets) — move it
          to trash anyway
        </label>
      )}
      {folder && !blocked && (
        <label className="files-check">
          <input
            type="checkbox"
            aria-label={`Move folder and ${fileCount} files to trash`}
            checked={folderAck}
            onChange={(e) => setFolderAck(e.target.checked)}
          />
          Move the whole folder
          {fileCount > 0
            ? ` and its ${fileCount} file${fileCount === 1 ? "" : "s"}`
            : ""}{" "}
          to trash
        </label>
      )}
      {leavesEmpty && !netsOut && (
        <label className="files-check">
          <input
            type="checkbox"
            aria-label="Keep the empty source folder"
            checked={keepEmpty}
            onChange={(e) => setKeepEmpty(e.target.checked)}
          />
          Keep the empty folder {sourceDir}/ (with .gitkeep)
        </label>
      )}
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
            onStage({ ...draftOp, id: newOpId() });
            onClose();
          }}
        >
          Move to trash
        </Button>
      </div>
    </Sheet>
  );
}

/* ---------- trash view ---------- */

export function TrashSheet({
  items,
  overlayFiles,
  onStage,
  onClose,
}: {
  items: TrashItem[];
  overlayFiles: RepoFile[];
  onStage: (op: StagedOp) => void;
  onClose: () => void;
}) {
  const [restoring, setRestoring] = useState<TrashItem | null>(null);
  const [deleting, setDeleting] = useState<TrashItem | null>(null);
  const [emptying, setEmptying] = useState(false);
  const totalFiles = items.reduce((sum, i) => sum + i.fileCount, 0);
  const groups = useMemo(() => {
    const byDate = new Map<string, TrashItem[]>();
    for (const item of items) {
      const list = byDate.get(item.date) ?? [];
      list.push(item);
      byDate.set(item.date, list);
    }
    return [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [items]);

  return (
    <Sheet label="Trash" title="Trash" onClose={onClose} className="ui-sheet--wide">
      <p className="files-trash-note">
        Trashed files live in .trash/ — hidden from the tree and search,
        restorable until deleted permanently. Restore and
        permanent delete stage like other file changes and land in the
        same one PR from Review. Nothing is purged automatically.
      </p>
      {items.length === 0 ? (
        <p className="no-result">Trash is empty.</p>
      ) : (
        <>
          {groups.map(([date, group]) => (
            <div key={date || "earlier"} className="files-trash-group">
              <h3 className="files-trash-date">{date || "Earlier"}</h3>
              <ul className="files-trash-list">
                {group.map((item) => (
                  <li key={item.trashPath} className="files-trash-item">
                    <div className="files-trash-item-main">
                      <span className="files-trash-item-name">
                        {trashItemName(item)}
                        {item.folder ? "/" : ""}
                        {item.staged && (
                          <span className="files-staged-badge">staged</span>
                        )}
                      </span>
                      <span className="files-row-path mono">
                        {item.originalPath}
                        {item.folder ? "/" : ""}
                        {item.folder
                          ? item.fileCount === 0
                            ? " · empty folder"
                            : ` · ${item.fileCount} file${item.fileCount === 1 ? "" : "s"}`
                          : ` · ${formatSize(item.size)}`}
                      </span>
                    </div>
                    <div className="files-trash-item-actions">
                      <Button
                        variant="text"
                        type="button"
                        aria-label={`Restore ${trashItemName(item)}`}
                        onClick={() => setRestoring(item)}
                      >
                        Restore
                      </Button>
                      <Button
                        variant="text"
                        type="button"
                        className="files-danger-text"
                        aria-label={`Delete ${trashItemName(item)} permanently`}
                        onClick={() => setDeleting(item)}
                      >
                        Delete permanently
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="files-form-actions files-trash-empty-row">
            <Button
              variant="text"
              type="button"
              className="files-danger-text"
              onClick={() => setEmptying(true)}
            >
              Empty trash ({totalFiles} file{totalFiles === 1 ? "" : "s"})
            </Button>
          </div>
        </>
      )}
      {restoring && (
        <RestoreSheet
          item={restoring}
          overlayFiles={overlayFiles}
          onStage={(op) => {
            onStage(op);
            setRestoring(null);
          }}
          onClose={() => setRestoring(null)}
        />
      )}
      {deleting && (
        <PermanentSheet
          item={deleting}
          onStage={(op) => {
            onStage(op);
            setDeleting(null);
          }}
          onClose={() => setDeleting(null)}
        />
      )}
      {emptying && (
        <EmptyTrashSheet
          itemCount={items.length}
          fileCount={totalFiles}
          rawCount={items.reduce((sum, i) => sum + i.files.length, 0)}
          onStage={(op) => {
            onStage(op);
            setEmptying(false);
          }}
          onClose={() => setEmptying(false)}
        />
      )}
    </Sheet>
  );
}

function RestoreSheet({
  item,
  overlayFiles,
  onStage,
  onClose,
}: {
  item: TrashItem;
  overlayFiles: RepoFile[];
  onStage: (op: StagedOp) => void;
  onClose: () => void;
}) {
  const collision = restoreCollision(
    overlayFiles,
    item.originalPath,
    item.folder,
  );
  const suggested = useMemo(
    () =>
      suggestedRestorePath(overlayFiles, item.originalPath, item.folder),
    [overlayFiles, item],
  );
  const isNote = !item.folder && fileKind(item.originalPath) === "note";
  const extension = isNote ? ".md" : "";
  const initialName = isNote ? displayName(suggested) : baseOf(suggested);
  const [name, setName] = useState(initialName);
  const destDir = dirOf(item.originalPath);
  const check = validateName(name, {
    siblings: siblingsIn(overlayFiles, destDir),
    allFiles: overlayFiles,
    targetDir: destDir,
    extension,
  });
  const dest = join(destDir, check.normalized + extension);
  const destCollision = restoreCollision(overlayFiles, dest, item.folder);
  const canStage = check.ok && !destCollision;

  return (
    <Sheet
      label={`Restore ${trashItemName(item)}`}
      title={`Restore ${trashItemName(item)}`}
      dirty={name !== initialName}
      discardMessage="Discard this restore?"
      onClose={onClose}
    >
      <p className="files-menu-path mono">
        {item.trashPath}
        {item.folder ? "/" : ""}
      </p>
      {collision ? (
        <p className="files-delete-summary" role="alert">
          Something already exists at {item.originalPath}
          {item.folder ? "/" : ""} — restore under a different name, or
          cancel and move the existing {item.folder ? "folder" : "file"}{" "}
          first.
        </p>
      ) : (
        <p className="files-delete-summary">
          Restores to {item.originalPath}
          {item.folder ? "/" : ""}
          {item.folder && item.fileCount > 0
            ? ` with its ${item.fileCount} file${item.fileCount === 1 ? "" : "s"}`
            : ""}
          . Links left pointing there work again.
        </p>
      )}
      <label className="files-form-label" htmlFor="files-restore-name">
        {item.folder ? "Folder name" : isNote ? "Note title" : "File name"}
      </label>
      <TextField
        id="files-restore-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoComplete="off"
        aria-label="Restore name"
      />
      {name.trim() && <p className="files-dest mono">→ {dest}{item.folder ? "/" : ""}</p>}
      {check.errors.length > 0 && name.length > 0 && (
        <ul className="files-form-errors" role="alert">
          {check.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {destCollision && check.ok && (
        <p className="files-form-errors" role="alert">
          {dest} already exists — choose another name.
        </p>
      )}
      <div className="files-form-actions">
        <Button variant="text" quiet type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          disabled={!canStage}
          onClick={() =>
            onStage({
              id: newOpId(),
              kind: "restore",
              from: item.trashPath,
              to: dest,
              folder: item.folder,
            })
          }
        >
          Stage restore
        </Button>
      </div>
    </Sheet>
  );
}

function PermanentSheet({
  item,
  onStage,
  onClose,
}: {
  item: TrashItem;
  onStage: (op: StagedOp) => void;
  onClose: () => void;
}) {
  const [ack, setAck] = useState(false);
  const [typed, setTyped] = useState("");
  const name = trashItemName(item);
  const canStage = item.folder ? typed === name : ack;

  return (
    <Sheet label={`Delete ${name} permanently`} title={`Delete ${name} permanently`} onClose={onClose}>
      <p className="files-menu-path mono">
        {item.trashPath}
        {item.folder ? "/" : ""}
      </p>
      <p className="files-delete-summary">
        {item.folder
          ? `Permanently deletes this folder${item.fileCount > 0 ? ` and its ${item.fileCount} file${item.fileCount === 1 ? "" : "s"}` : ""} from the trash.`
          : "Permanently deletes this file from the trash."}{" "}
        Once the PR merges this cannot be undone or restored.
      </p>
      {item.folder ? (
        <>
          <label className="files-form-label" htmlFor="files-permanent-name">
            Type the folder name to confirm
          </label>
          <TextField
            id="files-permanent-name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            aria-label="Type the folder name to confirm"
            placeholder={name}
          />
        </>
      ) : (
        <label className="files-check">
          <input
            type="checkbox"
            aria-label={`Permanently delete ${name}`}
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
          />
          Permanently delete {name} — no restore after merge
        </label>
      )}
      <div className="files-form-actions">
        <Button variant="text" quiet type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          className="files-danger-btn"
          disabled={!canStage}
          onClick={() =>
            onStage({
              id: newOpId(),
              kind: "permanent-delete",
              path: item.trashPath,
              folder: item.folder,
            })
          }
        >
          Delete permanently
        </Button>
      </div>
    </Sheet>
  );
}

function EmptyTrashSheet({
  itemCount,
  fileCount,
  rawCount,
  onStage,
  onClose,
}: {
  itemCount: number;
  fileCount: number;
  rawCount: number;
  onStage: (op: StagedOp) => void;
  onClose: () => void;
}) {
  const [ack, setAck] = useState(false);
  return (
    <Sheet label="Empty trash" title="Empty trash" onClose={onClose}>
      <p className="files-delete-summary">
        Permanently deletes everything in the trash: {itemCount} item
        {itemCount === 1 ? "" : "s"}, {fileCount} file
        {fileCount === 1 ? "" : "s"}. Once the PR merges none of it can
        be restored.
      </p>
      <label className="files-check">
        <input
          type="checkbox"
          aria-label="Empty the trash permanently"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
        />
        Empty the trash permanently
      </label>
      <div className="files-form-actions">
        <Button variant="text" quiet type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          className="files-danger-btn"
          disabled={!ack}
          onClick={() =>
            onStage({ id: newOpId(), kind: "empty-trash", count: rawCount })
          }
        >
          Empty trash
        </Button>
      </div>
    </Sheet>
  );
}
