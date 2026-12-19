/* Files Phase 2/3 sheets: create / rename / move / duplicate forms
 * with validation and protected-path confirm; the combined Review
 * preview with the Phase 3 affected-links list and Update-links
 * toggle (off restores the Phase 2 warning + ack); and the
 * staged-note editor. Staging is local — nothing reaches GitHub
 * until Review → Open PR. */
import "./files.css";
import {
  type GithubConnection,
  fetchRepoFile,
} from "../../github";
import { Button, Chip, ConfirmButton, Sheet, TextField } from "../../ui/primitives";
import { MarkdownEditor } from "../editor/markdown-editor";
import {
  type LinkWarning,
  type StagedOp,
  type TreeEntry,
  applyTemplate,
  blankNoteContent,
  duplicateName,
  findTemplateFile,
  folderPaths,
  newOpId,
  opLabel,
  protectedLevel,
  validateName,
} from "./ops";
import { groupOpsByType, netEffect, reviewConflicts } from "./bulk";
import { type LinkPlan, type ScanBody, computeLinkPlan } from "./links";
import { type FilesPrRecord } from "./staged";
import { type RepoFile, displayName, fileKind } from "./tree";
import { useMemo, useState } from "react";

export type OpRequest =
  | { type: "new-note"; folder: string }
  | { type: "new-folder"; folder: string }
  | { type: "rename"; path: string; folder: boolean }
  | { type: "move"; path: string; folder: boolean }
  | { type: "duplicate"; path: string };

const baseOf = (path: string) => path.split("/").pop() ?? path;
const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function siblingsIn(files: RepoFile[], dir: string): string[] {
  const names = new Set<string>();
  for (const f of files) {
    if (dirOf(f.path) === dir) names.add(baseOf(f.path));
    const parts = f.path.split("/");
    if (parts.length > 1) {
      const parent = parts.slice(0, -2).join("/");
      if (parent === dir) names.add(parts[parts.length - 2] ?? "");
    }
  }
  return [...names].filter(Boolean);
}

function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="files-form-warnings">
      {items.map((w) => (
        <li key={w}>{w}</li>
      ))}
    </ul>
  );
}

/** Non-blocking: links are updated in Review (toggle there). */
function LinkInfoBox({
  totalLinks,
  affectedFiles,
  ambiguous,
}: {
  totalLinks: number;
  affectedFiles: number;
  ambiguous: number;
}) {
  return (
    <div className="files-link-info" role="status">
      <p>
        {totalLinks > 0
          ? `Links will be updated in Review: ${totalLinks} link${totalLinks === 1 ? "" : "s"} in ${affectedFiles} file${affectedFiles === 1 ? "" : "s"}.`
          : "No inbound links in loaded notes — links are checked again in Review."}
        {ambiguous > 0
          ? ` ${ambiguous} ambiguous link${ambiguous === 1 ? "" : "s"} (duplicate names) will be listed there and left unchanged.`
          : ""}
      </p>
    </div>
  );
}

export function OpSheet({
  request,
  overlayFiles,
  bodies,
  github,
  onStage,
  onClose,
}: {
  request: OpRequest;
  overlayFiles: RepoFile[];
  bodies: ScanBody[];
  github: GithubConnection | null;
  onStage: (op: StagedOp) => void;
  onClose: () => void;
}) {
  const isNoteRename =
    request.type === "rename" &&
    !request.folder &&
    fileKind(request.path) === "note";
  const initialName =
    request.type === "rename"
      ? isNoteRename
        ? displayName(request.path)
        : baseOf(request.path)
      : request.type === "duplicate"
        ? duplicateName(
            request.path,
            siblingsIn(overlayFiles, dirOf(request.path)),
          ).replace(/\.md$/i, "")
        : "";
  const [name, setName] = useState(initialName);
  const [template, setTemplate] = useState<"blank" | "condition">("blank");
  const [protectedAck, setProtectedAck] = useState(false);
  const [keepEmpty, setKeepEmpty] = useState(true);
  const [moveTarget, setMoveTarget] = useState<string | null>(null);
  const [moveQuery, setMoveQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const templateFile = useMemo(
    () => findTemplateFile(overlayFiles),
    [overlayFiles],
  );

  const targetDir =
    request.type === "new-note" || request.type === "new-folder"
      ? request.folder
      : request.type === "move"
        ? (moveTarget ?? "")
        : dirOf(request.path);
  const extension =
    request.type === "new-note" || isNoteRename
      ? ".md"
      : request.type === "duplicate" && fileKind(request.path) === "note"
        ? ".md"
        : "";
  const check =
    request.type === "move"
      ? null
      : validateName(name, {
          siblings: siblingsIn(overlayFiles, targetDir),
          selfName:
            request.type === "rename" ? baseOf(request.path) : undefined,
          allFiles: overlayFiles,
          targetDir,
          extension,
        });
  const destPath =
    request.type === "move"
      ? moveTarget === null
        ? null
        : join(moveTarget, baseOf(request.path))
      : join(targetDir, (check?.normalized ?? name) + extension);

  const draftOp: StagedOp | null = useMemo(() => {
    if (!destPath) return null;
    switch (request.type) {
      case "new-note":
        return {
          id: "draft",
          kind: "create-note",
          path: destPath,
          content: blankNoteContent(check?.normalized ?? name, request.folder),
        };
      case "new-folder":
        return { id: "draft", kind: "create-folder", path: destPath };
      case "rename":
        return {
          id: "draft",
          kind: "rename",
          from: request.path,
          to: destPath,
          folder: request.folder,
          keepEmptySource: keepEmpty,
        };
      case "move":
        return {
          id: "draft",
          kind: "move",
          from: request.path,
          to: destPath,
          folder: request.folder,
          keepEmptySource: keepEmpty,
        };
      case "duplicate":
        return {
          id: "draft",
          kind: "duplicate",
          from: request.path,
          to: destPath,
        };
    }
  }, [request, destPath, check, name, keepEmpty]);

  const draftLinkPlan =
    draftOp && (draftOp.kind === "rename" || draftOp.kind === "move")
      ? computeLinkPlan(overlayFiles, [draftOp], bodies)
      : null;
  const protectedPaths = [
    request.type === "rename" || request.type === "move" || request.type === "duplicate"
      ? request.path
      : null,
    destPath,
  ].filter((p): p is string => Boolean(p));
  const blocked = protectedPaths.some((p) => protectedLevel(p) === "blocked");
  const needsProtectedAck = protectedPaths.some(
    (p) => protectedLevel(p) === "confirm",
  );

  const sourceDir =
    request.type === "rename" || request.type === "move"
      ? dirOf(request.path)
      : "";
  const leavesEmpty =
    (request.type === "rename" || request.type === "move") &&
    sourceDir !== "" &&
    destPath !== null &&
    dirOf(destPath) !== sourceDir &&
    !overlayFiles.some(
      (f) =>
        f.path.startsWith(`${sourceDir}/`) &&
        f.path !== request.path &&
        !(request.folder && f.path.startsWith(`${request.path}/`)),
    );

  const unchanged =
    (request.type === "rename" && destPath === request.path) ||
    (request.type === "move" && destPath === request.path);
  const canStage =
    !busy &&
    !blocked &&
    !unchanged &&
    (request.type === "move" ? moveTarget !== null : Boolean(check?.ok)) &&
    (!needsProtectedAck || protectedAck);

  const stage = async () => {
    if (!draftOp || !canStage) return;
    setBusy(true);
    setError(null);
    try {
      let op: StagedOp = { ...draftOp, id: newOpId() };
      if (
        request.type === "new-note" &&
        template === "condition" &&
        templateFile
      ) {
        if (!github)
          throw new Error(
            "Connect GitHub to load the condition template, or choose Blank.",
          );
        const raw = await fetchRepoFile(github, templateFile.path);
        op = {
          id: newOpId(),
          kind: "create-note",
          path: destPath as string,
          content: applyTemplate(raw.raw, check?.normalized ?? name),
        };
      }
      onStage(op);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not stage that.");
      setBusy(false);
    }
  };

  const title =
    request.type === "new-note"
      ? "New note"
      : request.type === "new-folder"
        ? "New folder"
        : request.type === "rename"
          ? `Rename ${request.folder ? "folder" : "file"}`
          : request.type === "move"
            ? `Move ${request.folder ? "folder" : "file"}`
            : "Duplicate file";
  const folderLabel = (dir: string) => (dir ? `${dir}/` : "vault root");

  const moveFolders = useMemo(() => {
    if (request.type !== "move") return [];
    const current = dirOf(request.path);
    return ["", ...folderPaths(overlayFiles)].filter((dir) => {
      if (dir === current) return false;
      if (request.folder && (dir === request.path || dir.startsWith(`${request.path}/`)))
        return false;
      const q = moveQuery.trim().toLowerCase();
      return !q || (dir || "vault root").toLowerCase().includes(q);
    });
  }, [request, overlayFiles, moveQuery]);

  const dirty =
    name !== initialName ||
    template !== "blank" ||
    moveTarget !== null ||
    moveQuery.trim() !== "" ||
    protectedAck;
  return (
    <Sheet
      label={title}
      title={title}
      dirty={dirty}
      discardMessage="Discard this file change?"
      onClose={onClose}
    >
      <p className="files-menu-path mono">
        {request.type === "new-note" || request.type === "new-folder"
          ? `In ${folderLabel(request.folder)}`
          : request.path}
      </p>
      {request.type === "move" ? (
        <>
          <div className="search-row files-search">
            <TextField
              type="search"
              value={moveQuery}
              onChange={(e) => setMoveQuery(e.target.value)}
              placeholder="Search folders"
              aria-label="Search folders"
              autoComplete="off"
            />
          </div>
          <div className="files-move-list" role="listbox" aria-label="Destination folder">
            {moveFolders.slice(0, 100).map((dir) => (
              <button
                key={dir || "(root)"}
                type="button"
                role="option"
                aria-selected={moveTarget === dir}
                className={`files-move-item${moveTarget === dir ? " is-selected" : ""}`}
                onClick={() => setMoveTarget(dir)}
              >
                {dir ? `${dir}/` : "Vault root"}
              </button>
            ))}
            {moveFolders.length === 0 && (
              <p className="no-result">No folders match.</p>
            )}
          </div>
          {destPath && <p className="files-dest mono">→ {destPath}</p>}
        </>
      ) : (
        <>
          <label className="files-form-label" htmlFor="files-op-name">
            {request.type === "new-note"
              ? "Note title"
              : request.type === "new-folder"
                ? "Folder name"
                : "New name"}
          </label>
          <TextField
            id="files-op-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            autoFocus
            aria-label={
              request.type === "new-note" ? "Note title" : "Name"
            }
          />
          {destPath && name.trim() && (
            <p className="files-dest mono">{destPath}</p>
          )}
          {check && check.errors.length > 0 && name.length > 0 && (
            <ul className="files-form-errors" role="alert">
              {check.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {check && <Warnings items={check.warnings} />}
          {request.type === "new-note" && templateFile && (
            <div className="files-template-row" role="group" aria-label="Template">
              <Chip
                aria-pressed={template === "blank"}
                onClick={() => setTemplate("blank")}
              >
                Blank
              </Chip>
              <Chip
                aria-pressed={template === "condition"}
                onClick={() => setTemplate("condition")}
              >
                Condition template
              </Chip>
              <span className="files-template-src mono">{templateFile.path}</span>
            </div>
          )}
        </>
      )}

      {blocked && (
        <p className="files-form-errors" role="alert">
          Paths inside .git are blocked.
        </p>
      )}
      {needsProtectedAck && !blocked && (
        <label className="files-check">
          <input
            type="checkbox"
            aria-label="Stage protected-path change anyway"
            checked={protectedAck}
            onChange={(e) => setProtectedAck(e.target.checked)}
          />
          This touches a protected path (system / Template / assets) — stage
          it anyway
        </label>
      )}
      {leavesEmpty && (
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
      {draftLinkPlan && (
        <LinkInfoBox
          totalLinks={draftLinkPlan.totalLinks}
          affectedFiles={draftLinkPlan.affectedFiles}
          ambiguous={draftLinkPlan.ambiguous.length}
        />
      )}
      {error && (
        <p className="files-form-errors" role="alert">
          {error}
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
          onClick={() => void stage()}
        >
          {busy ? "Staging…" : "Stage change"}
        </Button>
      </div>
    </Sheet>
  );
}

/* ---------- Review ---------- */

function OpPreview({ op }: { op: StagedOp }) {
  if (op.kind === "create-note" || op.kind === "edit") {
    const lines = op.content.split("\n");
    return (
      <pre className="files-diff" aria-label={`New content of ${op.path}`}>
        {lines.slice(0, 60).map((line, i) => (
          <span key={i} className="files-diff-add">
            + {line}
            {"\n"}
          </span>
        ))}
        {lines.length > 60 && <span>… {lines.length - 60} more lines</span>}
      </pre>
    );
  }
  return null;
}

export function AffectedLinks({ plan }: { plan: LinkPlan }) {
  if (!plan.hasLinkOps) return null;
  return (
    <div className="files-affected">
      <p className="files-affected-head">
        {plan.totalLinks > 0
          ? plan.strippedLinks === plan.totalLinks
            ? `Strip ${plan.totalLinks} link${plan.totalLinks === 1 ? "" : "s"} in ${plan.affectedFiles} file${plan.affectedFiles === 1 ? "" : "s"} — display text stays`
            : `Update ${plan.totalLinks} link${plan.totalLinks === 1 ? "" : "s"} in ${plan.affectedFiles} file${plan.affectedFiles === 1 ? "" : "s"}${
                plan.strippedLinks > 0
                  ? ` (${plan.strippedLinks} stripped to display text)`
                  : ""
              }`
          : "No links to update in loaded notes"}
      </p>
      {plan.rewrites.map((rewrite) => (
        <div key={rewrite.path} className="files-affected-file">
          <p className="files-affected-path mono">
            {rewrite.path}
            <span className="files-affected-count">
              {rewrite.linkCount} link{rewrite.linkCount === 1 ? "" : "s"}
            </span>
          </p>
          <pre
            className="files-diff"
            aria-label={`Link changes in ${rewrite.path}`}
          >
            {rewrite.changedLines.slice(0, 20).map((line) => (
              <span key={line.line}>
                <span className="files-diff-del">
                  - {line.before}
                  {"\n"}
                </span>
                <span className="files-diff-add">
                  + {line.after}
                  {"\n"}
                </span>
              </span>
            ))}
            {rewrite.changedLines.length > 20 && (
              <span>… {rewrite.changedLines.length - 20} more changed lines</span>
            )}
          </pre>
        </div>
      ))}
      {plan.ambiguous.length > 0 && (
        <div className="files-ambiguous" role="alert">
          <p>
            {plan.ambiguous.length} ambiguous link
            {plan.ambiguous.length === 1 ? "" : "s"} left unchanged — the
            name matches more than one file, so they are never guessed:
          </p>
          <ul>
            {plan.ambiguous.slice(0, 20).map((a, i) => (
              <li key={i} className="mono">
                [[{a.target}]] in {a.sourcePath} — could be{" "}
                {a.candidates.join(" or ")}
              </li>
            ))}
            {plan.ambiguous.length > 20 && (
              <li>… +{plan.ambiguous.length - 20} more</li>
            )}
          </ul>
        </div>
      )}
      {plan.unscannedFiles > 0 && (
        <p className="files-review-note">
          Scanned {plan.scannedFiles} loaded note
          {plan.scannedFiles === 1 ? "" : "s"}; {plan.unscannedFiles} note
          {plan.unscannedFiles === 1 ? " is" : "s are"} not loaded yet, so
          links in {plan.unscannedFiles === 1 ? "it" : "them"} will not be
          updated. Switch to Search to finish indexing, then review again for
          full coverage.
        </p>
      )}
    </div>
  );
}

export function ReviewSheet({
  staged,
  committed,
  pr,
  queuedId,
  entries,
  warnings,
  linkPlan,
  updateLinks,
  onUpdateLinksChange,
  connected,
  ineffective = [],
  onUndo,
  onDiscardStaged,
  onClearCommitted,
  onSubmit,
  onClose,
}: {
  staged: StagedOp[];
  committed: StagedOp[];
  pr: FilesPrRecord | null;
  queuedId: number | null;
  entries: TreeEntry[];
  warnings: (LinkWarning | null)[];
  linkPlan: LinkPlan;
  updateLinks: boolean;
  onUpdateLinksChange: (value: boolean) => void;
  connected: boolean;
  /** Staged ops that no longer apply against the current tree. */
  ineffective?: StagedOp[];
  onUndo: (id: string) => void;
  onDiscardStaged: () => void;
  onClearCommitted: () => void;
  onSubmit: (mode: "pr" | "queue") => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [linkAck, setLinkAck] = useState(false);
  const needsLinkAck =
    !updateLinks && warnings.some((w) => w?.requiresAck);
  const hasRenameOps = staged.some(
    (op) => op.kind === "rename" || op.kind === "move",
  );
  const visibleCommitted = committed.filter(
    (op) => op.kind !== "link-rewrite",
  );
  const committedLinkFiles = committed.filter(
    (op) => op.kind === "link-rewrite",
  ).length;

  const submit = async (mode: "pr" | "queue") => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(mode);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
      setBusy(false);
    }
  };

  return (
    <Sheet label="Review file changes" title="Review file changes" onClose={onClose} className="ui-sheet--wide">
      {committed.length > 0 && (
        <div className="files-review-committed">
          <p>
            {pr ? (
              <>
                {visibleCommitted.length} change
                {visibleCommitted.length === 1 ? "" : "s"}
                {committedLinkFiles > 0
                  ? ` + link updates in ${committedLinkFiles} file${committedLinkFiles === 1 ? "" : "s"}`
                  : ""}{" "}
                in{" "}
                <a href={pr.url} target="_blank" rel="noopener">
                  PR #{pr.number}
                </a>{" "}
                — still overlaying the tree until it merges.
              </>
            ) : queuedId !== null ? (
              <>
                {visibleCommitted.length} change
                {visibleCommitted.length === 1 ? "" : "s"}
                {committedLinkFiles > 0
                  ? ` + link updates in ${committedLinkFiles} file${committedLinkFiles === 1 ? "" : "s"}`
                  : ""}{" "}
                queued — opens as a PR when GitHub connects.
              </>
            ) : (
              <>
                {visibleCommitted.length} committed change(s) overlaying the
                tree.
              </>
            )}
          </p>
          <ul className="files-review-ops">
            {visibleCommitted.map((op) => (
              <li key={op.id}>
                <span className="mono">{opLabel(op)}</span>
              </li>
            ))}
          </ul>
          {!pr && queuedId === null && (
            <ConfirmButton
              variant="text"
              danger
              type="button"
              confirmLabel="Stop overlaying these? Tap again"
              onConfirm={onClearCommitted}
            >
              Stop overlaying these
            </ConfirmButton>
          )}
          {pr && (
            <ConfirmButton
              variant="text"
              danger
              type="button"
              confirmLabel="Stop overlaying? PR unchanged — tap again"
              onConfirm={onClearCommitted}
            >
              Stop overlaying (PR unchanged)
            </ConfirmButton>
          )}
        </div>
      )}

      {staged.length === 0 ? (
        <p className="no-result">No staged changes.</p>
      ) : (
        <>
          <p className="files-review-net" role="status">
            {staged.length} staged change{staged.length === 1 ? "" : "s"} ·{" "}
            {netEffect(entries).summary}
            {linkPlan.totalLinks > 0
              ? ` · ${linkPlan.totalLinks} link${linkPlan.totalLinks === 1 ? "" : "s"} in ${linkPlan.affectedFiles} file${linkPlan.affectedFiles === 1 ? "" : "s"}`
              : ""}
          </p>
          {(() => {
            const conflicts = reviewConflicts({
              ineffective,
              warnings,
              ambiguousCount: linkPlan.ambiguous.length,
              unscannedFiles: linkPlan.unscannedFiles,
              updateLinks,
            });
            return conflicts.length > 0 ? (
              <div className="files-ambiguous" role="alert">
                <p>Check before submitting:</p>
                <ul>
                  {conflicts.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null;
          })()}
          {groupOpsByType(staged).map((group) => (
            <div key={group.id} className="files-review-group">
              <h3 className="files-review-group-head">
                {group.label}
                <span className="files-count">{group.items.length}</span>
              </h3>
              <ul className="files-review-ops">
                {group.items.map(({ op, index: i }) => (
                  <li key={op.id}>
                    <div className="files-review-op-head">
                      <span className="mono">{opLabel(op)}</span>
                      <Button
                        variant="text"
                        quiet
                        type="button"
                        aria-label={`Undo ${opLabel(op)}`}
                        onClick={() => onUndo(op.id)}
                      >
                        Undo
                      </Button>
                    </div>
                    {warnings[i] && (
                      <p className="files-review-warning">
                        {warnings[i]?.message}
                      </p>
                    )}
                    <OpPreview op={op} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {hasRenameOps && (
            <label className="files-check files-update-links">
              <input
                type="checkbox"
                aria-label="Update links in other notes"
                checked={updateLinks}
                onChange={(e) => onUpdateLinksChange(e.target.checked)}
              />
              Update links in other notes
            </label>
          )}
          {(updateLinks || linkPlan.strippedLinks > 0) && (
            <AffectedLinks plan={linkPlan} />
          )}
          {!updateLinks &&
            needsLinkAck && (
              <div className="files-link-warning" role="alert">
                <p>
                  Links will not be updated — inbound links to renamed or
                  moved files will break until fixed by hand.
                </p>
                <label className="files-check">
                  <input
                    type="checkbox"
                    aria-label="Submit anyway — links are not updated"
                    checked={linkAck}
                    onChange={(e) => setLinkAck(e.target.checked)}
                  />
                  Submit anyway — links are not updated
                </label>
              </div>
            )}
          <p className="files-review-entries">
            {entries.length} file change{entries.length === 1 ? "" : "s"} in
            one commit:
          </p>
          <ul className="files-entry-list mono">
            {entries.slice(0, 80).map((e) => (
              <li key={`${e.path}-${e.sha ?? "content"}`}>
                {e.content !== undefined
                  ? `+ ${e.path}`
                  : e.fromPath
                    ? `→ ${e.path}`
                    : e.sha === null
                      ? `− ${e.path}`
                      : `→ ${e.path}`}
              </li>
            ))}
            {entries.length > 80 && <li>… +{entries.length - 80} more</li>}
          </ul>
          {error && (
            <p className="files-form-errors" role="alert">
              {error}
            </p>
          )}
          <div className="files-form-actions">
            {confirmDiscard ? (
              <>
                <span>Discard {staged.length} staged?</span>
                <Button
                  variant="text"
                  quiet
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  className="ui-btn--danger"
                  onClick={() => {
                    onDiscardStaged();
                    onClose();
                  }}
                >
                  Discard
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="text"
                  type="button"
                  className="ui-btn--danger"
                  onClick={() => setConfirmDiscard(true)}
                >
                  Discard staged
                </Button>
                {connected ? (
                  <>
                    <Button
                      variant="text"
                      quiet
                      type="button"
                      disabled={busy || (needsLinkAck && !linkAck)}
                      onClick={() => void submit("queue")}
                    >
                      Queue offline
                    </Button>
                    <Button
                      variant="primary"
                      type="button"
                      disabled={busy || (needsLinkAck && !linkAck)}
                      onClick={() => void submit("pr")}
                    >
                      {busy
                        ? "Opening PR…"
                        : pr
                          ? `Add to PR #${pr.number}`
                          : "Open PR"}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="primary"
                    type="button"
                    disabled={busy || (needsLinkAck && !linkAck)}
                    onClick={() => void submit("queue")}
                  >
                    {busy ? "Queueing…" : "Queue for sync"}
                  </Button>
                )}
              </>
            )}
          </div>
          {!connected && (
            <p className="files-review-note">
              Not connected — this queues in Pending and opens as one
              PR when GitHub connects.
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}

/* ---------- staged-note editor ---------- */

export function StagedNoteEditor({
  path,
  initialContent,
  notes,
  onSave,
  onClose,
}: {
  path: string;
  initialContent: string;
  notes: readonly { title: string; aliases: readonly string[]; body?: string }[];
  onSave: (content: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initialContent);
  return (
    <Sheet
      label={`Edit ${displayName(path)}`}
      title={`Edit ${displayName(path)}`}
      dirty={text !== initialContent}
      discardMessage="Discard your edits to this staged note?"
      onClose={onClose}
      className="ui-sheet--wide"
    >
      <p className="files-menu-path mono">
        {path} · staged — saving updates the staged change, not GitHub yet
      </p>
      <MarkdownEditor
        value={text}
        onChange={setText}
        ariaLabel={`Edit staged note ${displayName(path)}`}
        variant="sheet"
        notes={notes}
        repoPath={path}
      />
      <div className="files-form-actions">
        <Button variant="text" quiet type="button" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          disabled={text === initialContent}
          onClick={() => {
            onSave(text);
            onClose();
          }}
        >
          Save staged note
        </Button>
      </div>
    </Sheet>
  );
}
