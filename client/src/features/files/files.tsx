/* Files tab — vault navigation Phase 1 (tree) + Phase 2 (staged ops)
 * + Phase 3 (link rewriting preview) + Phase 4 (trash) + Phase 5
 * (multi-select bulk ops, desktop drag-drop, keyboard navigation).
 *
 * Whole-repo folder tree from the recursive Git Trees fetch the panel
 * already makes. Collapse state, pins, recent and sort persist on the
 * device. Tapping a note opens the existing note view (non-clinical
 * notes included); images preview in a sheet; other files show info +
 * Open in GitHub.
 *
 * Phase 2: create note/folder, rename, move, duplicate — staged
 * locally, overlaying the tree immediately (badged), reviewed as one
 * combined preview, then ONE atomic commit -> PR on panel/files-<date>
 * (reused for follow-ups) or queued offline in the outbox. Phase 3:
 * Review previews every link a rename/move would update (toggle on
 * by default); with the toggle off, the Phase 2 warning + ack apply.
 */
import "./files.css";
import { ArrowUpDown, FolderClosed, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ShadcnBadge } from "@/components/ui/badge";
import { ShadcnButton as TreeButton } from "@/components/ui/button";
import { FileTree, FileTreeFolder, FileTreeFile } from "@/components/ui/file-tree";
import { REPO } from "../../app/helpers";
import type { DisplayNote, Notice } from "../../app/types";
import {
  type GithubConnection,
  fetchVaultImage,
  liveNoteFromRaw,
  parseFrontmatter,
  slugify,
} from "../../github";
import { storageGet, storageSet } from "../../storage";
import {
  Ic,
  IconChev,
  IconDots,
  IconExt,
  IconFilePlus,
  IconFolder,
  IconFolderPlus,
  IconImage,
  IconPin,
  IconX,
} from "../../ui/icons";
import { Button, IconButton, Sheet, TextField } from "../../ui/primitives";
import { getCachedImage, saveCachedImage } from "../../vault-cache";
import {
  type RepoFile,
  type TreeNode,
  ancestorPaths,
  buildTree,
  displayName,
  fileKind,
  flattenVisible,
  formatSize,
  pushRecent,
  searchFiles,
  togglePin,
} from "./tree";
import {
  type OverlayFile,
  type StagedOp,
  applyStagedOps,
  buildTreeEntries,
  effectiveOps,
  linkWarningForOp,
  remapPath,
} from "./ops";
import {
  type DropVerdict,
  type SelectionItem,
  composeBulkPin,
  keyboardMove,
  selectRange,
  validateDrop,
} from "./bulk";
import { BulkMoveSheet, BulkTrashSheet } from "./bulk-sheets";
import {
  type ScanBody,
  computeLinkPlan,
  mergeLinkEntries,
  overlayBodies,
} from "./links";
import { OpSheet, ReviewSheet, type OpRequest } from "./op-sheets";
import { DeleteSheet, TrashSheet } from "./trash-sheets";
import { groupTrashItems, isTrashPath, parseTrashPath } from "./trash";
import { type StagedFilesApi } from "./staged";
import {
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const KEY = {
  expanded: "clinical-notes.files.expanded",
  pins: "clinical-notes.files.pins",
  recent: "clinical-notes.files.recent",
  sort: "clinical-notes.files.sort",
  foldersFirst: "clinical-notes.files.folders-first",
  sections: "clinical-notes.files.sections",
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = storageGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

interface MenuTarget {
  path: string;
  name: string;
  kind: TreeNode["kind"];
  sha?: string;
  size?: number;
  staged?: RepoFile["staged"];
}

export function Files({
  files,
  notes,
  connected,
  loadFailed,
  github,
  activePath,
  revealPath,
  onRevealDone,
  onOpenNote,
  onEditNote,
  onNotice,
  goGithub,
  staged,
  bodies,
  onSubmitStaged,
  onRemapLocal,
  intent = null,
  onIntentConsumed,
  hideSearch = false,
}: {
  /** Whole-repo file list; null until the tree loads / when disconnected. */
  files: RepoFile[] | null;
  notes: DisplayNote[];
  connected: boolean;
  loadFailed: boolean;
  github: GithubConnection | null;
  /** Repo path of the note currently open beside/under the tree. */
  activePath: string | null;
  revealPath: string | null;
  onRevealDone: () => void;
  onOpenNote: (note: DisplayNote) => void;
  onEditNote?: (note: DisplayNote) => void;
  onNotice: (notice: Notice) => void;
  goGithub: () => void;
  staged: StagedFilesApi;
  /** Cached note bodies (raw) for the link scan. */
  bodies: ScanBody[];
  onSubmitStaged: (mode: "pr" | "queue", updateLinks: boolean) => Promise<void>;
  /** Remap review/drafts/outbox paths after a rename/move (or reverse). */
  onRemapLocal: (from: string, to: string, folder: boolean) => void;
  /** One-shot intent from the shell (header + / status sheet):
   * open staged Review, or the new-note sheet. Consumed on use. */
  intent?: "review" | null;
  onIntentConsumed?: () => void;
  /** Hide internal search input when wrapped by NotesBrowser. */
  hideSearch?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(loadJson<string[]>(KEY.expanded, ["clinical"])),
  );
  const [pins, setPins] = useState<string[]>(() => loadJson(KEY.pins, []));
  const [recent, setRecent] = useState<string[]>(() => loadJson(KEY.recent, []));
  const [ascending, setAscending] = useState(
    () => storageGet(KEY.sort) !== "desc",
  );
  const [foldersFirst, setFoldersFirst] = useState(
    () => storageGet(KEY.foldersFirst) !== "0",
  );
  const [sections, setSections] = useState<{ pinned: boolean; recent: boolean }>(
    () => loadJson(KEY.sections, { pinned: true, recent: true }),
  );
  const [highlight, setHighlight] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [preview, setPreview] = useState<RepoFile | null>(null);
  const [opRequest, setOpRequest] = useState<OpRequest | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [updateLinks, setUpdateLinks] = useState(true);
  const [trashOpen, setTrashOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    path: string;
    folder: boolean;
  } | null>(null);
  /* Pins/recent removed by a staged permanent delete, keyed by op
   * id, so Undo/Discard can put them back. */
  const removedLocalRef = useRef(
    new Map<string, { pins: string[]; recent: string[] }>(),
  );
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const pressTimer = useRef<number | null>(null);
  const suppressClick = useRef(0);
  /* Phase 5: multi-select + desktop drag-drop + keyboard focus. */
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const anchorRef = useRef<string | null>(null);
  const [bulkMove, setBulkMove] = useState<{
    selection: SelectionItem[];
    initialDest: string | null;
  } | null>(null);
  const [bulkTrash, setBulkTrash] = useState<SelectionItem[] | null>(null);
  const [dragItems, setDragItems] = useState<SelectionItem[] | null>(null);
  const dragItemsRef = useRef<SelectionItem[] | null>(null);
  const verdictCache = useRef(new Map<string, DropVerdict>());
  const [dropTarget, setDropTarget] = useState<{
    dir: string;
    ok: boolean;
    reason: string | null;
  } | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const [focusedPath, setFocusedPathState] = useState<string | null>(null);
  /* Synchronous mirror: sheet onClose refocus runs in the same tick
   * as staging, before state commits, so it must read the post-op
   * path from the ref, not the stale state closure. */
  const focusedPathRef = useRef<string | null>(null);
  const setFocusedPath = (path: string | null) => {
    focusedPathRef.current = path;
    setFocusedPathState(path);
  };
  const [finePointer] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches,
  );

  useEffect(() => storageSet(KEY.expanded, JSON.stringify([...expanded])), [expanded]);
  useEffect(() => storageSet(KEY.pins, JSON.stringify(pins)), [pins]);
  useEffect(() => storageSet(KEY.recent, JSON.stringify(recent)), [recent]);
  useEffect(() => storageSet(KEY.sort, ascending ? "asc" : "desc"), [ascending]);
  useEffect(
    () => storageSet(KEY.foldersFirst, foldersFirst ? "1" : "0"),
    [foldersFirst],
  );
  useEffect(() => storageSet(KEY.sections, JSON.stringify(sections)), [sections]);

  /* Disconnected / tree unavailable: the saved pilot notes as a tree. */
  const baseFiles = useMemo<RepoFile[]>(
    () =>
      files ??
      notes.map((n) => ({ path: n.repoPath, sha: n.sha ?? "", size: 0 })),
    [files, notes],
  );
  const allOps = useMemo(
    () => [...staged.state.committed, ...staged.state.staged],
    [staged.state],
  );
  const effectiveFiles = useMemo<OverlayFile[]>(
    () => applyStagedOps(baseFiles, allOps),
    [baseFiles, allOps],
  );
  const committedOverlay = useMemo(
    () => applyStagedOps(baseFiles, staged.state.committed),
    [baseFiles, staged.state.committed],
  );
  /* Link plan for the staged batch: scan cached bodies overlaid with
     the committed batch, plus staged contents (inside the engine). */
  const committedBodies = useMemo(
    () => overlayBodies(baseFiles, staged.state.committed, bodies),
    [baseFiles, staged.state.committed, bodies],
  );
  const linkPlan = useMemo(
    () =>
      computeLinkPlan(committedOverlay, staged.state.staged, committedBodies, {
        updateLinks,
      }),
    [committedOverlay, staged.state.staged, committedBodies, updateLinks],
  );
  const reviewEntries = useMemo(() => {
    const base = buildTreeEntries(committedOverlay, staged.state.staged);
    return mergeLinkEntries(base, linkPlan);
  }, [committedOverlay, staged.state.staged, linkPlan]);
  const reviewWarnings = useMemo(
    () =>
      staged.state.staged.map((op) =>
        updateLinks && (op.kind === "rename" || op.kind === "move")
          ? null
          : linkWarningForOp(op, committedOverlay, committedBodies),
      ),
    [updateLinks, staged.state.staged, committedOverlay, committedBodies],
  );
  /* Staged ops that no longer apply against the committed overlay
   * (source gone / destination taken since staging) — named at the
   * top of Review instead of silently netting out. */
  const ineffectiveOps = useMemo(() => {
    const effective = new Set(
      effectiveOps(committedOverlay, staged.state.staged).map((op) => op.id),
    );
    return staged.state.staged.filter((op) => !effective.has(op.id));
  }, [committedOverlay, staged.state.staged]);
  const trashItems = useMemo(
    () => groupTrashItems(effectiveFiles, allOps),
    [effectiveFiles, allOps],
  );
  /* Bodies as the tree currently stands, for the op-sheet link info. */
  const scanBodies = useMemo(
    () => overlayBodies(baseFiles, allOps, bodies),
    [baseFiles, allOps, bodies],
  );
  const fileByPath = useMemo(
    () => new Map(effectiveFiles.map((f) => [f.path, f])),
    [effectiveFiles],
  );
  const noteByPath = useMemo(
    () => new Map(notes.map((n) => [n.repoPath.toLowerCase(), n])),
    [notes],
  );
  const aliasesByPath = useMemo(
    () => new Map(notes.map((n) => [n.repoPath, n.aliases])),
    [notes],
  );
  const tree = useMemo(
    () => buildTree(effectiveFiles, { ascending, foldersFirst }),
    [effectiveFiles, ascending, foldersFirst],
  );
  const rows = useMemo(
    () => flattenVisible(tree, expanded),
    [tree, expanded],
  );
  const renderTreeNode = (node: TreeNode, index: number, isRoot = false): ReactNode => {
    const isFolder = node.kind === "folder";
    const isOpen = expanded.has(node.path);
    const active = activePath === node.path;
    const item: SelectionItem = { path: node.path, folder: isFolder };
    const selected = selectMode && selectedKeys.has(selectionKey(item));
    const pinned = pins.includes(node.path);
    const isDropHere = isFolder && dropTarget?.dir === node.path;
    const isDragging =
      dragItems?.some((i) => i.path === node.path && i.folder === isFolder) ?? false;
    const stagedBadge = node.staged ? (
      <ShadcnBadge
        variant="outline"
        className="h-4 rounded-sm px-1 text-[10px] font-medium uppercase text-muted-foreground"
      >
        {node.staged === "folder" ? "staged" : node.staged}
      </ShadcnBadge>
    ) : null;
    const pinBadge = pinned ? <span className="files-pin-dot">{IconPin}</span> : null;
    const target: MenuTarget = {
      path: node.path,
      name: node.name,
      kind: node.kind,
      sha: node.sha,
      size: node.size,
      staged: node.staged,
    };
    const rowTabIndex =
      focusedPath === node.path || (!focusedPath && isRoot && index === 0) ? 0 : -1;
    const rowStateClass = [
      highlight === node.path ? "is-highlight" : "",
      isDropHere ? (dropTarget?.ok ? "is-drop-ok" : "is-drop-bad") : "",
      isDragging ? "is-dragging" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const selectCheckbox = selectMode ? (
      <TreeButton
        type="button"
        variant="ghost"
        size="icon"
        className="files-row-check h-7 w-7 rounded-sm p-0"
        aria-label={`${selected ? "Deselect" : "Select"} ${node.name}`}
        aria-pressed={selected}
        onClick={(e) => toggleSelect(item, e.shiftKey)}
      >
        <span className={`files-check-box${selected ? " is-on" : ""}`}>
          {selected ? "✓" : ""}
        </span>
      </TreeButton>
    ) : null;

    if (isFolder) {
      const showEmptyAdd = !selectMode && isOpen && node.children.length === 0;
      return (
        <FileTreeFolder
          key={`tree:${node.path}`}
          name={node.name}
          path={node.path}
          expanded={isOpen}
          active={active}
          selected={selected}
          className={rowStateClass}
          tabIndex={rowTabIndex}
          rowRef={(el) => {
            if (el) rowRefs.current.set(node.path, el);
            else rowRefs.current.delete(node.path);
          }}
          leading={selectCheckbox}
          onToggle={() => toggleFolder(node.path)}
          onRowClick={(e) => {
            if (clickSuppressed()) return;
            if (selectMode) {
              toggleSelect(item, e.shiftKey);
              return;
            }
            if (e.metaKey || e.ctrlKey) {
              enterSelect(item);
              return;
            }
            toggleFolder(node.path);
          }}
          onFocus={() => {
            setFocusedPath(node.path);
            setHighlight(node.path);
          }}
          onPointerDown={(e) => pressStart(target, e)}
          onPointerUp={pressEnd}
          onPointerLeave={pressEnd}
          onPointerMove={pressEnd}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(target);
          }}
          draggable={finePointer}
          onDragStart={(e) => dragStart(e, item)}
          onDragEnd={clearDrag}
          onDragOver={(e) => dragOverFolder(e, node.path)}
          onDragLeave={() =>
            setDropTarget((prev) =>
              prev?.dir === node.path ? null : prev,
            )
          }
          onDrop={(e) => dropOnFolder(e, node.path)}
          badge={
            <span className="flex items-center space-x-1">
              {stagedBadge}
              {pinBadge}
              <span className="files-count">{node.fileCount}</span>
            </span>
          }
          actions={
            !selectMode ? (
              <>
                <div className="files-row-actions">
                  <TreeButton
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="files-row-action h-7 w-7 rounded-sm p-0"
                    aria-label={`New note in ${node.name}`}
                    title={`New note in ${node.name}`}
                    onClick={() => setOpRequest({ type: "new-note", folder: node.path })}
                  >
                    {IconFilePlus}
                  </TreeButton>
                  <TreeButton
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="files-row-action h-7 w-7 rounded-sm p-0"
                    aria-label={`New folder in ${node.name}`}
                    title={`New folder in ${node.name}`}
                    onClick={() => setOpRequest({ type: "new-folder", folder: node.path })}
                  >
                    {IconFolderPlus}
                  </TreeButton>
                </div>
                <TreeButton
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="files-row-menu h-7 w-7 rounded-sm p-0"
                  aria-label={`Actions for ${node.name}`}
                  onClick={() => setMenu(target)}
                >
                  {IconDots}
                </TreeButton>
              </>
            ) : null
          }
        >
          {isOpen && node.children.map((child, childIdx) => renderTreeNode(child, childIdx))}
          {showEmptyAdd && (
            <div className="files-tree-add-row py-1">
              <TreeButton
                type="button"
                variant="ghost"
                size="sm"
                className="files-tree-add-btn"
                aria-label={`New note in ${node.name}`}
                onClick={() => setOpRequest({ type: "new-note", folder: node.path })}
              >
                {IconFilePlus}
                <span>New note</span>
              </TreeButton>
              <TreeButton
                type="button"
                variant="ghost"
                size="sm"
                className="files-tree-add-btn"
                aria-label={`New folder in ${node.name}`}
                onClick={() => setOpRequest({ type: "new-folder", folder: node.path })}
              >
                {IconFolderPlus}
                <span>New folder</span>
              </TreeButton>
            </div>
          )}
        </FileTreeFolder>
      );
    }

    return (
      <FileTreeFile
        key={`tree:${node.path}`}
        name={node.name}
        path={node.path}
        active={active}
        selected={selected}
        className={rowStateClass}
        tabIndex={rowTabIndex}
        data-note-row={!selectMode ? node.path : undefined}
        rowRef={(el) => {
          if (el) rowRefs.current.set(node.path, el);
          else rowRefs.current.delete(node.path);
        }}
        leading={selectCheckbox}
        draggable={finePointer}
        onDragStart={(e) => dragStart(e, item)}
        onDragEnd={clearDrag}
        icon={node.kind === "note" ? undefined : kindIcon(node.kind)}
        badge={
          <span className="flex items-center space-x-1">
            {stagedBadge}
            {pinBadge}
          </span>
        }
        actions={
          !selectMode ? (
            <TreeButton
              type="button"
              variant="ghost"
              size="icon"
              className="files-row-menu h-7 w-7 rounded-sm p-0"
              aria-label={`Actions for ${node.name}`}
              onClick={() => setMenu(target)}
            >
              {IconDots}
            </TreeButton>
          ) : null
        }
        onFocus={() => {
          setFocusedPath(node.path);
          setHighlight(node.path);
        }}
        onPointerDown={(e) => pressStart(target, e)}
        onPointerUp={pressEnd}
        onPointerLeave={pressEnd}
        onPointerMove={pressEnd}
        onClick={(e) => {
          if (clickSuppressed()) return;
          if (selectMode) {
            toggleSelect(item, e.shiftKey);
            return;
          }
          if (e.metaKey || e.ctrlKey) {
            enterSelect(item);
            return;
          }
          const file = fileByPath.get(node.path);
          if (file) openFile(file);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(target);
        }}
      />
    );
  };
  const searching = query.trim().length > 0;
  const results = useMemo(
    () => (searching ? searchFiles(effectiveFiles, query, aliasesByPath) : []),
    [searching, effectiveFiles, query, aliasesByPath],
  );

  const scrollToRow = (path: string) => {
    window.setTimeout(() => {
      rowRefs.current
        .get(path)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 60);
  };

  const reveal = (path: string) => {
    setQuery("");
    setExpanded((prev) => new Set([...prev, ...ancestorPaths(path)]));
    setHighlight(path);
    scrollToRow(path);
  };

  useEffect(() => {
    if (!revealPath) return;
    reveal(revealPath);
    onRevealDone();
    // reveal is stable enough; the prop is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealPath]);

  const toDisplayNote = (file: RepoFile): DisplayNote => {
    const overlay = file as OverlayFile;
    const existing = noteByPath.get(file.path.toLowerCase());
    if (existing) {
      if (overlay.content === undefined && !overlay.staged) return existing;
      if (overlay.content !== undefined) {
        const live = liveNoteFromRaw(
          file.path,
          file.sha || existing.sha || "",
          overlay.content,
        );
        return {
          ...existing,
          repoPath: file.path,
          title: live.title || displayName(file.path),
          specialty: live.specialty || existing.specialty,
          volatility: live.volatility || existing.volatility,
          depth: live.depth || existing.depth,
          status: live.status || existing.status,
          reviewDue: live.reviewDue || existing.reviewDue,
          evidenceLastChecked:
            live.evidenceLastChecked ?? existing.evidenceLastChecked,
          evidenceSources: live.evidenceSources.length
            ? live.evidenceSources
            : existing.evidenceSources,
          aliases: live.aliases,
          body: live.body,
          sha: file.sha || existing.sha,
          bodyLoaded: true,
          live: true,
        };
      }
      // Renamed/moved: same blob, new path — body lazy-loads by SHA.
      return {
        ...existing,
        repoPath: file.path,
        title: displayName(file.path),
        sha: file.sha || existing.sha,
        bodyLoaded: existing.bodyLoaded,
      };
    }
    // A note outside clinical/ is not in the notes index; hand the
    // note view a shell carrying the blob SHA so its body lazy-loads.
    const taken = new Set(notes.map((n) => n.slug));
    let slug = `files-${slugify(file.path.replace(/\.md$/i, "")) || "note"}`;
    let i = 2;
    while (taken.has(slug)) slug = `${slug}-${i++}`;
    return {
      id: 0,
      slug,
      title: displayName(file.path),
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
      repoPath: file.path,
      outcome: null,
      outcomeAt: null,
      flag: null,
      uncertainties: [],
      live: false,
      noteType: "other",
      folderSpecialty: "",
      sha: file.sha || undefined,
      body:
        overlay.content !== undefined
          ? parseFrontmatter(overlay.content).body.trim()
          : undefined,
      bodyLoaded: overlay.content !== undefined,
      vault: true,
    };
  };

  const openFile = (file: RepoFile) => {
    setRecent((prev) => pushRecent(prev, file.path));
    setHighlight(file.path);
    const kind = fileKind(file.path);
    if (kind === "image" || kind === "other") {
      setPreview(file);
      return;
    }
    onOpenNote(toDisplayNote(file));
  };

  const toggleFolder = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const copyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      onNotice({ text: "Path copied." });
    } catch {
      onNotice({ text: path });
    }
  };

  const remapPinsRecent = (from: string, to: string, folder: boolean) => {
    setPins((prev) => prev.map((p) => remapPath(p, from, to, folder)));
    setRecent((prev) => prev.map((p) => remapPath(p, from, to, folder)));
    setExpanded((prev) =>
      new Set([...prev].map((p) => remapPath(p, from, to, folder))),
    );
  };

  /* Local-state side effects of staging one op (pins/recent/review/
   * drafts follow the file). Shared by single and bulk staging. */
  const stageSideEffects = (op: StagedOp) => {
    if (op.kind === "rename" || op.kind === "move") {
      remapPinsRecent(op.from, op.to, op.folder);
      onRemapLocal(op.from, op.to, op.folder);
      setHighlight((prev) =>
        prev ? remapPath(prev, op.from, op.to, op.folder) : prev,
      );
      if (focusedPathRef.current)
        setFocusedPath(
          remapPath(focusedPathRef.current, op.from, op.to, op.folder),
        );
    }
    if (op.kind === "trash") {
      /* Pins/recent keep pointing at the original path: hidden while
       * trashed (no overlay file there), back on undo/restore.
       * Review/drafts/outbox follow the file into the trash, where
       * the review queue flags .trash/ paths out of the week count. */
      onRemapLocal(op.from, op.to, op.folder);
      if (
        highlight &&
        (highlight === op.from ||
          (op.folder && highlight.startsWith(`${op.from}/`)))
      )
        setHighlight(null);
      const focused = focusedPathRef.current;
      if (
        focused &&
        (focused === op.from ||
          (op.folder && focused.startsWith(`${op.from}/`)))
      ) {
        const parent = op.from.includes("/")
          ? op.from.slice(0, op.from.lastIndexOf("/"))
          : null;
        setFocusedPath(parent);
        if (parent) {
          setHighlight(parent);
          setExpanded(
            (prev) =>
              new Set([...prev, ...ancestorPaths(`${parent}/x`), parent]),
          );
        }
      }
    }
    if (op.kind === "restore") {
      onRemapLocal(op.from, op.to, op.folder);
      /* Restored under a new name (collision): pins/recent follow. */
      const original = parseTrashPath(op.from)?.originalPath;
      if (original && original !== op.to)
        remapPinsRecent(original, op.to, op.folder);
      const dir = op.to.includes("/")
        ? op.to.slice(0, op.to.lastIndexOf("/"))
        : "";
      if (dir)
        setExpanded(
          (prev) => new Set([...prev, ...ancestorPaths(`${dir}/x`), dir]),
        );
      setHighlight(op.to);
      setFocusedPath(op.to);
    }
    if (op.kind === "permanent-delete" || op.kind === "empty-trash") {
      /* Pins/recent for permanently deleted originals are removed;
       * snapshot first so Undo/Discard can put them back. */
      const originals =
        op.kind === "empty-trash"
          ? trashItems.map((i) => i.originalPath)
          : [parseTrashPath(op.path)?.originalPath].filter(
              (p): p is string => Boolean(p),
            );
      const folderOf = (original: string) =>
        op.kind === "empty-trash"
          ? (trashItems.find((i) => i.originalPath === original)?.folder ??
            false)
          : op.folder;
      const gone = (p: string) =>
        originals.some(
          (original) =>
            p === original ||
            (folderOf(original) && p.startsWith(`${original}/`)),
        );
      removedLocalRef.current.set(op.id, { pins, recent });
      setPins((prev) => prev.filter((p) => !gone(p)));
      setRecent((prev) => prev.filter((p) => !gone(p)));
    }
    if (op.kind === "create-note" || op.kind === "create-folder") {
      const dir = op.path.includes("/")
        ? op.path.slice(0, op.path.lastIndexOf("/"))
        : "";
      if (dir)
        setExpanded((prev) => new Set([...prev, ...ancestorPaths(`${dir}/x`), dir]));
      setHighlight(op.path);
      setFocusedPath(op.path);
    }
  };

  const stageOp = (op: StagedOp) => {
    staged.stage(op);
    stageSideEffects(op);
    onNotice({
      text:
        op.kind === "trash"
          ? "Moved to trash (staged) — undo via Pending review, restore from Trash."
          : op.kind === "restore"
            ? "Restore staged — review in Pending when ready."
            : op.kind === "permanent-delete" || op.kind === "empty-trash"
              ? "Permanent delete staged — undo via Pending review before it merges."
              : `Staged: ${op.kind.replace("-", " ")} — review in Pending when ready.`,
    });
  };

  /** Bulk staging: composed ops land together, one notice. */
  const stageOps = (ops: StagedOp[], notice: string) => {
    staged.stageMany(ops);
    for (const op of ops) stageSideEffects(op);
    onNotice({ text: notice });
  };

  const reverseRemaps = (ops: StagedOp[]) => {
    for (const op of [...ops].reverse()) {
      if (op.kind === "rename" || op.kind === "move") {
        remapPinsRecent(op.to, op.from, op.folder);
        onRemapLocal(op.to, op.from, op.folder);
      }
      if (op.kind === "trash") onRemapLocal(op.to, op.from, op.folder);
      if (op.kind === "restore") {
        onRemapLocal(op.to, op.from, op.folder);
        const original = parseTrashPath(op.from)?.originalPath;
        if (original && original !== op.to)
          remapPinsRecent(op.to, original, op.folder);
      }
      if (op.kind === "permanent-delete" || op.kind === "empty-trash") {
        const snapshot = removedLocalRef.current.get(op.id);
        if (snapshot) {
          setPins(snapshot.pins);
          setRecent(snapshot.recent);
          removedLocalRef.current.delete(op.id);
        }
      }
    }
  };

  const undoOp = (id: string) => {
    const removed = staged.undo(id, baseFiles);
    reverseRemaps(removed);
  };

  const discardStaged = () => {
    const removed = staged.discardStaged();
    reverseRemaps(removed);
    onNotice({ text: "Staged changes discarded." });
  };

  /* Shell intent (status-sheet / pending staged review):
   * act once, then clear it in the shell so a later visit to Files
   * does not reopen the sheet. */
  useEffect(() => {
    if (intent !== "review") return;
    setReviewOpen(true);
    onIntentConsumed?.();
    // onIntentConsumed is read at intent time only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  /* ---------- Phase 5: selection, drag-drop, keyboard ---------- */

  const selectionKey = (item: SelectionItem) =>
    `${item.folder ? "d" : "f"}:${item.path}`;
  const selectionItems = useMemo<SelectionItem[]>(
    () =>
      [...selectedKeys].map((key) => ({
        folder: key.startsWith("d:"),
        path: key.slice(2),
      })),
    [selectedKeys],
  );
  /* Visible order for shift-click ranges. */
  const visibleItems = useMemo<SelectionItem[]>(
    () =>
      searching
        ? results.slice(0, 200).map((f) => ({ path: f.path, folder: false }))
        : rows.map(({ node }) => ({
            path: node.path,
            folder: node.kind === "folder",
          })),
    [searching, results, rows],
  );

  const enterSelect = (item?: SelectionItem) => {
    setSelectMode(true);
    if (item) {
      setSelectedKeys((prev) => new Set(prev).add(selectionKey(item)));
      anchorRef.current = item.path;
    }
  };
  const exitSelect = () => {
    setSelectMode(false);
    setSelectedKeys(new Set());
    anchorRef.current = null;
  };
  const toggleSelect = (item: SelectionItem, shift = false) => {
    if (shift && anchorRef.current) {
      const orderedPaths = visibleItems.map((i) => i.path);
      const ranged = selectRange(
        orderedPaths,
        anchorRef.current,
        item.path,
        new Set(
          [...selectedKeys]
            .map((k) => k.slice(2))
            .filter((p) => orderedPaths.includes(p)),
        ),
      );
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const visible of visibleItems)
          if (ranged.has(visible.path)) next.add(selectionKey(visible));
        return next;
      });
      return;
    }
    anchorRef.current = item.path;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      const key = selectionKey(item);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const bulkPin = () => {
    const { add, skipped } = composeBulkPin(pins, selectionItems);
    if (add.length)
      setPins((prev) => [...add.filter((p) => !prev.includes(p)), ...prev]);
    onNotice({
      text: add.length
        ? `Pinned ${add.length} item${add.length === 1 ? "" : "s"}${skipped.length ? ` (${skipped.length} already pinned)` : ""}.`
        : "Everything selected is already pinned.",
    });
    exitSelect();
  };
  const allPinned =
    selectionItems.length > 0 &&
    selectionItems.every((i) => pins.includes(i.path));
  const bulkUnpin = () => {
    const paths = new Set(selectionItems.map((i) => i.path));
    setPins((prev) => prev.filter((p) => !paths.has(p)));
    onNotice({
      text: `Unpinned ${paths.size} item${paths.size === 1 ? "" : "s"}.`,
    });
    exitSelect();
  };

  const verdictFor = (dir: string): DropVerdict | null => {
    const items = dragItemsRef.current;
    if (!items) return null;
    const cached = verdictCache.current.get(dir);
    if (cached) return cached;
    const verdict = validateDrop(effectiveFiles, items, dir);
    verdictCache.current.set(dir, verdict);
    return verdict;
  };
  const clearDrag = () => {
    dragItemsRef.current = null;
    setDragItems(null);
    setDropTarget(null);
    verdictCache.current.clear();
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  const dragStart = (e: React.DragEvent<any>, item: SelectionItem) => {
    const items =
      selectedKeys.has(selectionKey(item)) && selectionItems.length > 0
        ? selectionItems
        : [item];
    dragItemsRef.current = items;
    setDragItems(items);
    verdictCache.current.clear();
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(
        "text/plain",
        items.map((i) => i.path).join("\n"),
      );
    }
  };
  const dragOverFolder = (e: React.DragEvent<any>, dir: string) => {
    if (!dragItemsRef.current) return;
    e.preventDefault();
    const verdict = verdictFor(dir);
    if (!verdict) return;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = verdict.ok ? "move" : "none";
    }
    setDropTarget((prev) =>
      prev?.dir === dir && prev.ok === verdict.ok
        ? prev
        : { dir, ok: verdict.ok, reason: verdict.reason },
    );
    /* Hovering a collapsed folder expands it after a delay. */
    if (dir && verdict.ok && !expanded.has(dir)) {
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
      hoverTimer.current = window.setTimeout(() => {
        setExpanded((prev) => new Set(prev).add(dir));
      }, 650);
    }
  };
  const dropOnFolder = (e: React.DragEvent<any>, dir: string) => {
    e.preventDefault();
    const items = dragItemsRef.current;
    const verdict = verdictFor(dir);
    clearDrag();
    if (!items || !verdict) return;
    if (!verdict.ok) {
      onNotice({
        text: `Can't drop here — ${verdict.reason ?? "nothing to move"}.`,
      });
      return;
    }
    const { compose } = verdict;
    if (compose.skipped.length > 0 || compose.needsProtectedAck) {
      /* Preview first: collisions/protected items are named there. */
      setBulkMove({ selection: items, initialDest: dir });
      return;
    }
    stageOps(
      compose.ops,
      `Staged ${compose.ops.length} move${compose.ops.length === 1 ? "" : "s"} to ${dir ? `${dir}/` : "the vault root"} — review in Pending when ready.`,
    );
    exitSelect();
  };

  const itemForPath = (path: string): SelectionItem => ({
    path,
    folder: !fileByPath.has(path),
  });
  const focusRow = (path: string) => {
    window.setTimeout(() => {
      const el = rowRefs.current.get(path);
      const target = el?.querySelector<HTMLElement>(".files-row-main") ?? el;
      target?.focus();
    }, 30);
  };
  /* Sheets steal focus; give it back to the row so F2/Delete/arrows
   * keep working after Cancel. */
  const refocusRow = () => {
    const path = focusedPathRef.current ?? highlight;
    if (path) focusRow(path);
  };
  const sheetOpen = Boolean(
    menu ||
      opRequest ||
      deleteTarget ||
      trashOpen ||
      reviewOpen ||
      bulkMove ||
      bulkTrash ||
      preview,
  );
  const onTreeKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (
      target.closest("input, textarea, select, [contenteditable]") ||
      sheetOpen
    )
      return;
    if (e.key === "Escape" && selectMode) {
      exitSelect();
      return;
    }
    const current = focusedPath ?? highlight;
    if (e.key === "F2" && current) {
      e.preventDefault();
      const item = itemForPath(current);
      setOpRequest({ type: "rename", path: item.path, folder: item.folder });
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && current) {
      /* Backspace only when a row has focus — never hijack typing. */
      if (e.key === "Backspace" && !target.closest(".files-row")) return;
      e.preventDefault();
      if (selectMode && selectionItems.length > 0)
        setBulkTrash(selectionItems);
      else {
        const item = itemForPath(current);
        setDeleteTarget({ path: item.path, folder: item.folder });
      }
      return;
    }
    if (
      !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(
        e.key,
      ) ||
      !target.closest(".files-row")
    )
      return;
    e.preventDefault();
    const keyRows = searching
      ? visibleItems.map((i) => ({
          path: i.path,
          folder: false,
          depth: 0,
          expanded: false,
        }))
      : rows.map(({ node, depth }) => ({
          path: node.path,
          folder: node.kind === "folder",
          depth,
          expanded: expanded.has(node.path),
        }));
    const move = keyboardMove(keyRows, current, e.key);
    if (move.expand)
      setExpanded((prev) => new Set(prev).add(move.expand as string));
    if (move.collapse)
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(move.collapse as string);
        return next;
      });
    if (move.focus) {
      setFocusedPath(move.focus);
      setHighlight(move.focus);
      focusRow(move.focus);
    }
  };

  /* Long-press (touch/pen) enters select mode with that item;
   * right-click and … still open the menu. */
  const pressStart = (target: MenuTarget, e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse") return;
    pressTimer.current = window.setTimeout(() => {
      suppressClick.current = Date.now();
      enterSelect({
        path: target.path,
        folder: target.kind === "folder",
      });
    }, 500);
  };
  const pressEnd = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const clickSuppressed = () => Date.now() - suppressClick.current < 400;

  const kindIcon = (kind: TreeNode["kind"]) =>
    kind === "folder" ? (
      IconFolder
    ) : kind === "image" ? (
      IconImage
    ) : (
      <Ic size={16}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
        <path d="M14 2v6h6" />
      </Ic>
    );

  const renderRow = (
    target: MenuTarget,
    opts: { depth?: number; showPath?: boolean; count?: number; tree?: boolean; treeFirst?: boolean } = {},
  ) => {
    const isFolder = target.kind === "folder";
    const isOpen = isFolder && expanded.has(target.path);
    const pinned = pins.includes(target.path);
    const item: SelectionItem = { path: target.path, folder: isFolder };
    const selected = selectedKeys.has(selectionKey(item));
    const isDropHere = isFolder && dropTarget?.dir === target.path;
    const isDragging =
      dragItems?.some(
        (i) => i.path === target.path && i.folder === isFolder,
      ) ?? false;
    return (
      <div
        key={`${opts.showPath ? "flat" : "tree"}:${target.path}`}
        ref={(el) => {
          if (el) rowRefs.current.set(target.path, el);
          else rowRefs.current.delete(target.path);
        }}
        className={`files-row${
          highlight === target.path ? " is-highlight" : ""
        }${activePath === target.path ? " is-active" : ""}${
          selected ? " is-selected" : ""
        }${isDropHere ? (dropTarget?.ok ? " is-drop-ok" : " is-drop-bad") : ""}${
          isDragging ? " is-dragging" : ""
        }`}
        style={{
          paddingLeft: 6 + Math.min(opts.depth ?? 0, 6) * 18,
        }}
        draggable={finePointer}
        onDragStart={(e) => dragStart(e, item)}
        onDragEnd={clearDrag}
        onDragOver={isFolder ? (e) => dragOverFolder(e, target.path) : undefined}
        onDragLeave={
          isFolder
            ? () =>
                setDropTarget((prev) =>
                  prev?.dir === target.path ? null : prev,
                )
            : undefined
        }
        onDrop={isFolder ? (e) => dropOnFolder(e, target.path) : undefined}
      >
        {selectMode && (
          <button
            type="button"
            className="files-row-check"
            aria-label={`${selected ? "Deselect" : "Select"} ${target.name}`}
            aria-pressed={selected}
            onClick={(e) => toggleSelect(item, e.shiftKey)}
          >
            <span className={`files-check-box${selected ? " is-on" : ""}`}>
              {selected ? "✓" : ""}
            </span>
          </button>
        )}
        {selectMode && isFolder && (
          <button
            type="button"
            className="files-row-expand"
            aria-label={`${isOpen ? "Collapse" : "Expand"} ${target.name}`}
            aria-expanded={isOpen}
            onClick={() => toggleFolder(target.path)}
          >
            <span className={`files-chev${isOpen ? " is-open" : ""}`}>
              {IconChev}
            </span>
          </button>
        )}
        <button
          type="button"
          className="files-row-main"
          data-note-row={!isFolder && !selectMode ? target.path : undefined}
          role={opts.tree ? "treeitem" : undefined}
          aria-level={opts.tree ? (opts.depth ?? 0) + 1 : undefined}
          aria-selected={opts.tree ? activePath === target.path : undefined}
          tabIndex={
            opts.tree
              ? focusedPath === target.path || (!focusedPath && opts.treeFirst)
                ? 0
                : -1
              : undefined
          }
          aria-expanded={isFolder && !selectMode ? isOpen : undefined}
          aria-current={activePath === target.path ? "page" : undefined}
          aria-label={
            isFolder
              ? `${target.name} folder, ${opts.count ?? 0} files`
              : target.name
          }
          onFocus={() => {
            setFocusedPath(target.path);
            setHighlight(target.path);
          }}
          onClick={(e) => {
            if (clickSuppressed()) return;
            if (selectMode) {
              toggleSelect(item, e.shiftKey);
              return;
            }
            if (e.metaKey || e.ctrlKey) {
              enterSelect(item);
              return;
            }
            if (isFolder) toggleFolder(target.path);
            else {
              const file = fileByPath.get(target.path);
              if (file) openFile(file);
            }
          }}
          onPointerDown={(e) => pressStart(target, e)}
          onPointerUp={pressEnd}
          onPointerLeave={pressEnd}
          onPointerMove={pressEnd}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(target);
          }}
        >
          {!selectMode && (
            <span className={`files-chev${isOpen ? " is-open" : ""}`}>
              {isFolder ? IconChev : null}
            </span>
          )}
          <span className="files-row-icon">{kindIcon(target.kind)}</span>
          <span className="files-row-text">
            <span className="files-row-name">{target.name}</span>
            {opts.showPath && (
              <span className="files-row-path">{target.path}</span>
            )}
          </span>
          {target.staged && (
            <span className="files-staged-badge">
              {target.staged === "folder" ? "staged" : target.staged}
            </span>
          )}
          {pinned && <span className="files-pin-dot">{IconPin}</span>}
          {isFolder && (
            <span className="files-count">{opts.count ?? 0}</span>
          )}
        </button>
        {!selectMode && isFolder && (
          <div className="files-row-actions">
            <IconButton
              type="button"
              className="files-row-action"
              aria-label={`New note in ${target.name}`}
              title={`New note in ${target.name}`}
              onClick={() =>
                setOpRequest({ type: "new-note", folder: target.path })
              }
            >
              {IconFilePlus}
            </IconButton>
            <IconButton
              type="button"
              className="files-row-action"
              aria-label={`New folder in ${target.name}`}
              title={`New folder in ${target.name}`}
              onClick={() =>
                setOpRequest({ type: "new-folder", folder: target.path })
              }
            >
              {IconFolderPlus}
            </IconButton>
          </div>
        )}
        {!selectMode && (
          <IconButton
            type="button"
            className="files-row-menu"
            aria-label={`Actions for ${target.name}`}
            onClick={() => setMenu(target)}
          >
            {IconDots}
          </IconButton>
        )}
      </div>
    );
  };

  const fileTarget = (file: RepoFile): MenuTarget => ({
    path: file.path,
    name: displayName(file.path),
    kind: fileKind(file.path),
    sha: file.sha,
    size: file.size,
    staged: file.staged,
  });

  /* Pins cover files and folders (bulk Pin, Phase 5). */
  const pinnedTargets = pins
    .filter((p) => !isTrashPath(p))
    .flatMap((p): MenuTarget[] => {
      const file = fileByPath.get(p);
      if (file) return [fileTarget(file)];
      const inside = effectiveFiles.filter((f) =>
        f.path.startsWith(`${p}/`),
      );
      if (!inside.length) return [];
      return [
        {
          path: p,
          name: p.split("/").pop() ?? p,
          kind: "folder" as const,
          staged: inside.some((f) => f.staged) ? "folder" : undefined,
        },
      ];
    });
  const recentTargets = recent
    .filter((p) => !isTrashPath(p))
    .map((p) => fileByPath.get(p))
    .filter((f): f is RepoFile => Boolean(f))
    .slice(0, 8)
    .map(fileTarget);

  const section = (
    id: "pinned" | "recent",
    label: string,
    list: MenuTarget[],
  ) =>
    list.length > 0 && (
      <div className="files-section">
        <button
          type="button"
          className="files-section-head"
          aria-expanded={sections[id]}
          onClick={() =>
            setSections((prev) => ({ ...prev, [id]: !prev[id] }))
          }
        >
          <span className={`files-chev${sections[id] ? " is-open" : ""}`}>
            {IconChev}
          </span>
          {label}
          <span className="files-count">{list.length}</span>
        </button>
        {sections[id] &&
          list.map((target) =>
            renderRow(target, {
              showPath: true,
              count:
                target.kind === "folder"
                  ? effectiveFiles.filter(
                      (f) =>
                        f.path.startsWith(`${target.path}/`) &&
                        !f.path.endsWith("/.gitkeep"),
                    ).length
                  : undefined,
            }),
          )}
      </div>
    );

  return (
    <section
      aria-label="Folders"
      className="files"
      onKeyDown={onTreeKeyDown}
    >
      <div className="files-bar">
        {!hideSearch && (
          <div className="search-row files-search">
            <Ic size={22}>
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </Ic>
            <TextField
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search files"
              aria-label="Search files"
              autoComplete="off"
            />
            {query && (
              <IconButton
                type="button"
                className="search-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                {IconX}
              </IconButton>
            )}
          </div>
        )}
        <div className="files-toolbar">
          {!selectMode && (
            <>
              <TreeButton
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-sm p-0 text-muted-foreground"
                aria-label="New note in vault root"
                title="New note"
                onClick={() => setOpRequest({ type: "new-note", folder: "" })}
              >
                {IconFilePlus}
              </TreeButton>
              <TreeButton
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-sm p-0 text-muted-foreground"
                aria-label="New folder in vault root"
                title="New folder"
                onClick={() => setOpRequest({ type: "new-folder", folder: "" })}
              >
                {IconFolderPlus}
              </TreeButton>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <TreeButton
                variant="ghost"
                size="sm"
                type="button"
                className="files-view-btn"
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                View
              </TreeButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuCheckboxItem
                checked={foldersFirst}
                onSelect={(e) => {
                  e.preventDefault();
                  setFoldersFirst((v) => !v);
                }}
              >
                Folders first
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem
                aria-label={`Sort by name, currently ${ascending ? "A to Z" : "Z to A"}`}
                onSelect={(e) => {
                  e.preventDefault();
                  setAscending((v) => !v);
                }}
              >
                <ArrowUpDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Sort {ascending ? "A–Z" : "Z–A"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExpanded(new Set())}>
                <FolderClosed className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Collapse all
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setTrashOpen(true)}>
                <Trash2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Trash{trashItems.length > 0 ? ` (${trashItems.length})` : ""}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {trashItems.length > 0 && (
            <TreeButton
              variant="ghost"
              size="sm"
              type="button"
              className="h-8 px-2 text-xs"
              aria-label={`Trash, ${trashItems.length} items`}
              onClick={() => setTrashOpen(true)}
            >
              Trash ({trashItems.length})
            </TreeButton>
          )}
          <TreeButton
            variant="ghost"
            size="sm"
            type="button"
            className="ml-auto h-8 px-2 text-xs"
            aria-pressed={selectMode}
            onClick={() => (selectMode ? exitSelect() : enterSelect())}
          >
            Select
          </TreeButton>
        </div>
        {selectMode && (
          <div className="files-select-bar" role="status">
            <span>
              {selectionItems.length} selected
            </span>
            <Button
              variant="text"
              type="button"
              disabled={selectionItems.length === 0}
              onClick={() =>
                setBulkMove({ selection: selectionItems, initialDest: null })
              }
            >
              Move to…
            </Button>
            <Button
              variant="text"
              type="button"
              className="files-danger-text"
              disabled={selectionItems.length === 0}
              onClick={() => setBulkTrash(selectionItems)}
            >
              Move to trash
            </Button>
            <Button
              variant="text"
              type="button"
              disabled={selectionItems.length === 0}
              onClick={allPinned ? bulkUnpin : bulkPin}
            >
              {allPinned ? "Unpin" : "Pin"}
            </Button>
            <Button variant="text" quiet type="button" onClick={exitSelect}>
              Done
            </Button>
          </div>
        )}
        {dragItems && (
          <>
            <div
              className={`files-drop-root${
                dropTarget?.dir === ""
                  ? dropTarget.ok
                    ? " is-drop-ok"
                    : " is-drop-bad"
                  : ""
              }`}
              onDragOver={(e) => dragOverFolder(e, "")}
              onDragLeave={() =>
                setDropTarget((prev) => (prev?.dir === "" ? null : prev))
              }
              onDrop={(e) => dropOnFolder(e, "")}
            >
              Vault root — drop to move here
            </div>
            <p className="files-drop-status" role="status" aria-live="polite">
              {dropTarget
                ? dropTarget.ok
                  ? `Move ${dragItems.length} item${dragItems.length === 1 ? "" : "s"} to ${dropTarget.dir ? `${dropTarget.dir}/` : "the vault root"}`
                  : `Can't drop here — ${dropTarget.reason ?? "nothing to move"}`
                : `Dragging ${dragItems.length} item${dragItems.length === 1 ? "" : "s"} — drop on a folder`}
            </p>
          </>
        )}
        {/* Staged changes live in the Pending tray (status pill);
            this bar only reports an already-submitted batch still
            overlaying the tree until its PR merges. */}
        {staged.state.staged.length === 0 &&
          staged.state.committed.length > 0 && (
            <div className="files-staged-bar" role="status">
              <span>
                {staged.state.pr
                  ? `In PR #${staged.state.pr.number}`
                  : "Queued for sync"}
              </span>
              <Button variant="text" type="button" onClick={() => setReviewOpen(true)}>
                Review
              </Button>
            </div>
          )}
      </div>

      {!files && (
        <div className="vault-scope" aria-live="polite">
          <span>
            {connected
              ? loadFailed
                ? `Vault tree failed · ${notes.length} saved notes`
                : "Loading vault tree…"
              : `Not connected · ${notes.length} saved notes`}
          </span>
          {!connected && (
            <Button variant="text" quiet type="button" onClick={goGithub}>
              Connect GitHub
            </Button>
          )}
          {connected && loadFailed && (
            <Button variant="text" quiet type="button" onClick={goGithub}>
              GitHub settings
            </Button>
          )}
        </div>
      )}
      {files && !connected && (
        <div className="vault-scope" aria-live="polite">
          <span>Cached vault tree · reconnect to refresh</span>
          <Button variant="text" quiet type="button" onClick={goGithub}>
            Connect GitHub
          </Button>
        </div>
      )}

      {searching ? (
        <>
          <p className="search-count" aria-live="polite">
            {results.length} {results.length === 1 ? "file" : "files"}
          </p>
          {results.length === 0 ? (
            <p className="no-result">No files match “{query.trim()}”.</p>
          ) : (
            results
              .slice(0, 200)
              .map((file) => renderRow(fileTarget(file), { showPath: true }))
          )}
          {results.length > 200 && (
            <p className="search-count">Showing first 200 — keep typing.</p>
          )}
        </>
      ) : (
        <>
          {section("pinned", "Pinned", pinnedTargets)}
          {section("recent", "Recent", recentTargets)}
          <FileTree onKeyDown={onTreeKeyDown}>
            {tree.map((node, index) => renderTreeNode(node, index, true))}
            {tree.length === 0 && (
              <p className="no-result">No files to show.</p>
            )}
          </FileTree>
        </>
      )}

      {menu && (
        <Sheet variant="menu" label={menu.name} title={menu.name} onClose={() => setMenu(null)}>
          <p className="files-menu-path mono">{menu.path}</p>
          <div className="files-menu">
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                const target = menu;
                setMenu(null);
                if (target.kind === "folder") toggleFolder(target.path);
                else {
                  const file = fileByPath.get(target.path);
                  if (file) openFile(file);
                }
              }}
            >
              {menu.kind === "folder"
                ? expanded.has(menu.path)
                  ? "Collapse"
                  : "Expand"
                : "Open"}
            </button>
            {menu.kind === "folder" && (
              <>
                <button
                  type="button"
                  className="files-menu-item"
                  onClick={() => {
                    setOpRequest({ type: "new-note", folder: menu.path });
                    setMenu(null);
                  }}
                >
                  New note here
                </button>
                <button
                  type="button"
                  className="files-menu-item"
                  onClick={() => {
                    setOpRequest({ type: "new-folder", folder: menu.path });
                    setMenu(null);
                  }}
                >
                  New folder here
                </button>
              </>
            )}
            {menu.kind === "note" &&
              onEditNote &&
              (fileByPath.get(menu.path) as OverlayFile | undefined)?.content !==
                undefined && (
                <button
                  type="button"
                  className="files-menu-item"
                  onClick={() => {
                    const file = fileByPath.get(menu.path) as OverlayFile;
                    const target = toDisplayNote(file);
                    setRecent((prev) => pushRecent(prev, file.path));
                    setHighlight(file.path);
                    onEditNote(target);
                    setMenu(null);
                  }}
                >
                  Edit staged note
                </button>
              )}
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                setOpRequest({
                  type: "rename",
                  path: menu.path,
                  folder: menu.kind === "folder",
                });
                setMenu(null);
              }}
            >
              Rename…
            </button>
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                setOpRequest({
                  type: "move",
                  path: menu.path,
                  folder: menu.kind === "folder",
                });
                setMenu(null);
              }}
            >
              Move to…
            </button>
            {menu.kind !== "folder" && (
              <button
                type="button"
                className="files-menu-item"
                onClick={() => {
                  setOpRequest({ type: "duplicate", path: menu.path });
                  setMenu(null);
                }}
              >
                Duplicate…
              </button>
            )}
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                setPins((prev) => togglePin(prev, menu.path));
                setMenu(null);
              }}
            >
              {pins.includes(menu.path) ? "Unpin" : "Pin"}
            </button>
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                enterSelect({
                  path: menu.path,
                  folder: menu.kind === "folder",
                });
                setMenu(null);
              }}
            >
              Select
            </button>
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                const path = menu.path;
                setMenu(null);
                reveal(path);
              }}
            >
              Reveal in tree
            </button>
            <button
              type="button"
              className="files-menu-item"
              onClick={() => {
                const path = menu.path;
                setMenu(null);
                void copyPath(path);
              }}
            >
              Copy path
            </button>
            <button
              type="button"
              className="files-menu-item files-danger-text"
              onClick={() => {
                setDeleteTarget({
                  path: menu.path,
                  folder: menu.kind === "folder",
                });
                setMenu(null);
              }}
            >
              Move to trash…
            </button>
            {menu.staged !== "new" && menu.staged !== "folder" && (
              <a
                className="files-menu-item"
                href={
                  REPO +
                  menu.path.split("/").map(encodeURIComponent).join("/")
                }
                target="_blank"
                rel="noopener"
              >
                Open in GitHub {IconExt}
              </a>
            )}
          </div>
        </Sheet>
      )}

      {opRequest && (
        <OpSheet
          request={opRequest}
          overlayFiles={effectiveFiles}
          bodies={scanBodies}
          github={github}
          onStage={stageOp}
          onClose={() => { setOpRequest(null); refocusRow(); }}
        />
      )}
      {deleteTarget && (
        <DeleteSheet
          path={deleteTarget.path}
          folder={deleteTarget.folder}
          overlayFiles={effectiveFiles}
          bodies={scanBodies}
          onStage={stageOp}
          onClose={() => { setDeleteTarget(null); refocusRow(); }}
        />
      )}
      {trashOpen && (
        <TrashSheet
          items={trashItems}
          overlayFiles={effectiveFiles}
          onStage={stageOp}
          onClose={() => setTrashOpen(false)}
        />
      )}
      {bulkMove && (
        <BulkMoveSheet
          selection={bulkMove.selection}
          overlayFiles={effectiveFiles}
          bodies={scanBodies}
          initialDest={bulkMove.initialDest}
          onStageMany={(ops, notice) => {
            stageOps(ops, notice);
            exitSelect();
          }}
          onClose={() => { setBulkMove(null); refocusRow(); }}
        />
      )}
      {bulkTrash && (
        <BulkTrashSheet
          selection={bulkTrash}
          overlayFiles={effectiveFiles}
          bodies={scanBodies}
          onStageMany={(ops, notice) => {
            stageOps(ops, notice);
            exitSelect();
          }}
          onClose={() => { setBulkTrash(null); refocusRow(); }}
        />
      )}
      {reviewOpen && (
        <ReviewSheet
          staged={staged.state.staged}
          committed={staged.state.committed}
          pr={staged.state.pr}
          queuedId={staged.state.queuedId}
          entries={reviewEntries}
          warnings={reviewWarnings}
          linkPlan={linkPlan}
          updateLinks={updateLinks}
          onUpdateLinksChange={setUpdateLinks}
          connected={connected}
          ineffective={ineffectiveOps}
          onUndo={undoOp}
          onDiscardStaged={discardStaged}
          onClearCommitted={() => {
            staged.clearCommitted();
            onNotice({ text: "Committed overlay cleared." });
          }}
          onSubmit={(mode) => onSubmitStaged(mode, updateLinks)}
          onClose={() => setReviewOpen(false)}
        />
      )}
      {preview && (
        <FilePreview
          file={preview}
          github={github}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}

function FilePreview({
  file,
  github,
  onClose,
}: {
  file: RepoFile;
  github: GithubConnection | null;
  onClose: () => void;
}) {
  const isImage = fileKind(file.path) === "image";
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      try {
        let blob = file.sha ? await getCachedImage(file.path, file.sha) : null;
        if (!blob) {
          if (!github) {
            setError("Connect GitHub to load this image.");
            return;
          }
          blob = await fetchVaultImage(github, {
            path: file.path,
            sha: file.sha,
            size: file.size,
          });
          if (file.sha) void saveCachedImage(file.path, file.sha, blob);
        }
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch (e) {
        if (!cancelled)
          setError(
            e instanceof Error ? e.message : "Could not load this image.",
          );
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, github, isImage]);

  return (
    <Sheet label={displayName(file.path)} title={displayName(file.path)} onClose={onClose}>
      <p className="files-menu-path mono">{file.path}</p>
      {isImage &&
        (url ? (
          <img
            className="files-preview-img"
            src={url}
            alt={displayName(file.path)}
          />
        ) : (
          <p className="files-preview-state" role={error ? "alert" : "status"}>
            {error ?? "Loading image…"}
          </p>
        ))}
      <p className="files-preview-meta">
        {formatSize(file.size)}
        {file.path.includes(".")
          ? ` · ${file.path.split(".").pop()?.toUpperCase()}`
          : ""}
      </p>
      <div className="files-menu">
        <a
          className="files-menu-item"
          href={REPO + file.path.split("/").map(encodeURIComponent).join("/")}
          target="_blank"
          rel="noopener"
        >
          Open in GitHub {IconExt}
        </a>
      </div>
    </Sheet>
  );
}
