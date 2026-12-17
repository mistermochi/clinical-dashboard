/* CodeMirror 6 mount (editor Phase 1; live preview, completion and
 * image insert Phase 5). Lazy-loaded chunk: nothing in the main
 * bundle imports this file statically. Hand-picked extensions only —
 * no basicSetup. The document is the source text, so untouched
 * regions stay byte-identical (round-trip gate in roundtrip.test.ts);
 * live-preview decorations never alter it. Colours come from the app
 * tokens via CSS variables, so light/dark follows the system. */
import { useVaultImageContext } from "../../vault-image";
import {
  applyCompletion,
  collectTags,
  completionItems,
  detectCompletion,
  type CompletionContext,
  type CompletionItem,
} from "./completion";
import { type PendingImage } from "./draft-store";
import { applyFormat, type FormatAction } from "./format";
import { processImageFile } from "./image-pipeline";
import {
  livePreviewConfig,
  livePreviewExtension,
  type LivePreviewConfig,
} from "./live-preview";
import { Ic } from "../../ui/icons";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightSpecialChars, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

const highlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontSize: "1.5em", fontWeight: "700", lineHeight: "1.3" },
  { tag: tags.heading2, fontSize: "1.3em", fontWeight: "700", lineHeight: "1.35" },
  { tag: tags.heading3, fontSize: "1.15em", fontWeight: "700" },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: "var(--md-link)" },
  { tag: tags.url, color: "var(--md-link)" },
  { tag: tags.monospace, fontFamily: "ui-monospace, 'IBM Plex Mono', monospace", fontSize: "0.92em" },
  { tag: tags.quote, color: "var(--dim)", fontStyle: "italic" },
  { tag: tags.meta, color: "var(--text-faint)" },
  { tag: tags.processingInstruction, color: "var(--text-faint)" },
  { tag: tags.contentSeparator, color: "var(--text-faint)" },
]);

const editorTheme = EditorView.theme({
  "&": {
    color: "var(--text)",
    backgroundColor: "var(--bg)",
    fontSize: "16px",
    height: "100%",
  },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "1.65",
    overflow: "auto",
  },
  ".cm-content": {
    caretColor: "var(--text)",
    padding: "14px 16px 40px",
    maxWidth: "var(--reading)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--md-hl-bg)",
  },
  ".cm-searchMatch": {
    backgroundColor: "var(--md-hl-bg)",
    outline: "1px solid var(--flag-line)",
  },
  ".cm-searchMatch-selected": { backgroundColor: "var(--flag-line)" },
  ".cm-panels": {
    backgroundColor: "var(--bg)",
    color: "var(--text)",
    borderBottom: "1px solid var(--border)",
  },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    padding: "8px 10px",
    fontFamily: "inherit",
    fontSize: "14px",
  },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": {
    font: "inherit",
    minHeight: "44px",
    padding: "6px 12px",
    borderRadius: "var(--radius-8)",
    border: "1px solid var(--border-strong)",
    background: "var(--bg)",
    color: "var(--text)",
  },
  ".cm-panel.cm-search label": {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    minHeight: "44px",
  },
  ".cm-panel.cm-search [name=close]": {
    position: "static",
    marginLeft: "auto",
  },
});

/** Minimal-change application: keep the common prefix/suffix untouched. */
function applyTextChange(view: EditorView, next: string, selFrom: number, selTo: number) {
  const current = view.state.doc.toString();
  if (current === next) {
    view.dispatch({ selection: { anchor: selFrom, head: selTo } });
    return;
  }
  let start = 0;
  const maxStart = Math.min(current.length, next.length);
  while (start < maxStart && current[start] === next[start]) start++;
  let endCurrent = current.length;
  let endNext = next.length;
  while (
    endCurrent > start &&
    endNext > start &&
    current[endCurrent - 1] === next[endNext - 1]
  ) {
    endCurrent--;
    endNext--;
  }
  view.dispatch({
    changes: { from: start, to: endCurrent, insert: next.slice(start, endNext) },
    selection: { anchor: selFrom, head: selTo },
    scrollIntoView: true,
  });
}

const TOOLBAR: { action: FormatAction; label: string; icon: ReactNode }[] = [
  { action: "bold", label: "Bold", icon: <span className="md-tool-glyph md-tool-bold">B</span> },
  { action: "italic", label: "Italic", icon: <span className="md-tool-glyph md-tool-italic">I</span> },
  { action: "heading", label: "Heading", icon: <span className="md-tool-glyph">H</span> },
  {
    action: "list",
    label: "List",
    icon: (
      <Ic size={20}>
        <path d="M9 6h11M9 12h11M9 18h11" />
        <path d="M4 6h.01M4 12h.01M4 18h.01" />
      </Ic>
    ),
  },
  {
    action: "checkbox",
    label: "Checkbox",
    icon: (
      <Ic size={20}>
        <rect x="3" y="5" width="14" height="14" rx="3" />
        <path d="m7.5 12 3 3 5.5-6" />
      </Ic>
    ),
  },
  {
    action: "wikilink",
    label: "Wikilink",
    icon: (
      <Ic size={20}>
        <path d="M9 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
        <path d="M15 5h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3" />
      </Ic>
    ),
  },
];

export interface EditorNoteSource {
  title: string;
  aliases: readonly string[];
  body?: string;
}

const LIVE_PREVIEW_KEY = "clinical-notes.editor-live-preview";

interface CompletionState {
  context: CompletionContext;
  items: CompletionItem[];
  /** Absolute offset where the trigger starts. */
  from: number;
  cursor: number;
  index: number;
  signature: string;
}

export default function CodeMirrorEditor({
  value,
  onChange,
  ariaLabel,
  autoFocus,
  variant,
  notes,
  repoPath,
  noteSlug,
  pendingImages,
  onAddPendingImages,
  onCursorChange,
}: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  autoFocus?: boolean;
  /** page: fills its container; sheet: fixed-height box in a sheet. */
  variant: "page" | "sheet";
  /** Vault index for [[ completion + wikilink resolution. */
  notes?: readonly EditorNoteSource[];
  repoPath?: string;
  /** Filename stem for inserted images. */
  noteSlug?: string;
  pendingImages?: readonly PendingImage[];
  onAddPendingImages?: (images: PendingImage[]) => void;
  /** Selection head offset, for Copilot insert-at-cursor memory. */
  onCursorChange?: (offset: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  onChangeRef.current = onChange;
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [livePreview, setLivePreview] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LIVE_PREVIEW_KEY) !== "source";
    } catch {
      return true;
    }
  });
  const [completion, setCompletion] = useState<CompletionState | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lpCompartment = useRef(new Compartment());
  const configCompartment = useRef(new Compartment());
  const dismissedRef = useRef<string | null>(null);
  const vaultImages = useVaultImageContext();

  const resolvedNames = useMemo(() => {
    const names = new Set<string>();
    for (const note of notes ?? []) {
      names.add(note.title.toLowerCase());
      for (const alias of note.aliases) names.add(alias.toLowerCase());
    }
    return names;
  }, [notes]);
  const tags = useMemo(
    () => collectTags((notes ?? []).map((n) => n.body)),
    [notes],
  );
  const pendingUrls = useMemo(() => {
    const urls = new Map<string, string>();
    for (const image of pendingImages ?? [])
      urls.set(image.filename, URL.createObjectURL(image.blob));
    return urls;
  }, [pendingImages]);
  useEffect(
    () => () => {
      for (const url of pendingUrls.values()) URL.revokeObjectURL(url);
    },
    [pendingUrls],
  );
  const lpConfig: LivePreviewConfig = useMemo(
    () => ({
      resolvedNames,
      assets: vaultImages.assets,
      connection: vaultImages.connection,
      repoPath: repoPath ?? "",
      pendingUrls,
    }),
    [resolvedNames, vaultImages.assets, vaultImages.connection, repoPath, pendingUrls],
  );
  const completionSourcesRef = useRef({ notes, assets: vaultImages.assets, tags });
  completionSourcesRef.current = { notes, assets: vaultImages.assets, tags };
  const livePreviewRef = useRef(livePreview);
  livePreviewRef.current = livePreview;
  const lpConfigRef = useRef(lpConfig);
  lpConfigRef.current = lpConfig;

  const refreshCompletion = (view: EditorView) => {
    const sel = view.state.selection.main;
    if (!sel.empty) {
      setCompletion(null);
      return;
    }
    const line = view.state.doc.lineAt(sel.head);
    const before = view.state.doc.sliceString(line.from, sel.head);
    const context = detectCompletion(before);
    if (!context) {
      dismissedRef.current = null;
      setCompletion(null);
      return;
    }
    const from = line.from + context.fromInLine;
    const signature = `${context.kind}:${from}:${context.query}`;
    if (dismissedRef.current === signature) return;
    const sources = completionSourcesRef.current;
    const items = completionItems(context, {
      notes: sources.notes ?? [],
      assets: sources.assets ?? [],
      tags: sources.tags,
    });
    if (!items.length) {
      setCompletion(null);
      return;
    }
    setCompletion((prev) => ({
      context,
      items,
      from,
      cursor: sel.head,
      index:
        prev && prev.signature === signature
          ? Math.min(prev.index, items.length - 1)
          : 0,
      signature,
    }));
  };
  const refreshCompletionRef = useRef(refreshCompletion);
  refreshCompletionRef.current = refreshCompletion;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          highlightSpecialChars(),
          indentOnInput(),
          bracketMatching(),
          indentUnit.of("\t"),
          EditorState.tabSize.of(4),
          // GFM base: tables, task lists, strikethrough (vault dialect).
          markdown({ base: markdownLanguage, completeHTMLTags: false }),
          syntaxHighlighting(highlightStyle),
          configCompartment.current.of(
            livePreviewConfig.of(lpConfigRef.current),
          ),
          lpCompartment.current.of(
            livePreviewRef.current ? livePreviewExtension() : [],
          ),
          search({ top: true }),
          highlightSelectionMatches(),
          placeholder("Write…"),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            "aria-label": ariaLabel,
            autocapitalize: "sentences",
          }),
          keymap.of([
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
          ]),
          editorTheme,
          EditorView.updateListener.of((update) => {
            setCanUndo(undoDepth(update.state) > 0);
            setCanRedo(redoDepth(update.state) > 0);
            if (update.docChanged)
              onChangeRef.current(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) {
              refreshCompletionRef.current(update.view);
              onCursorChangeRef.current?.(
                update.state.selection.main.head,
              );
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    if (autoFocus) view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; external value changes sync in the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External text (snapshot arrival, draft restore, discard) replaces
  // the doc; text that originated here compares equal and is ignored.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    const sel = view.state.selection.main;
    applyTextChange(
      view,
      value,
      Math.min(sel.anchor, value.length),
      Math.min(sel.head, value.length),
    );
  }, [value]);

  // Live preview on/off (default on; choice kept on this device).
  useEffect(() => {
    try {
      localStorage.setItem(LIVE_PREVIEW_KEY, livePreview ? "live" : "source");
    } catch {
      /* preference is best-effort */
    }
    viewRef.current?.dispatch({
      effects: lpCompartment.current.reconfigure(
        livePreview ? livePreviewExtension() : [],
      ),
    });
  }, [livePreview]);

  // Wikilink resolution / asset index / pending previews arriving.
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: configCompartment.current.reconfigure(
        livePreviewConfig.of(lpConfig),
      ),
    });
  }, [lpConfig]);

  // Keep the thumb toolbar above the on-screen keyboard. In the sheet
  // the toolbar is sticky within the scrolling sheet, so it needs a
  // bottom offset equal to the keyboard's height; on the full page the
  // container itself is sized to the visual viewport (note-editor).
  useEffect(() => {
    if (variant !== "sheet") return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () =>
      setKeyboardOffset(
        Math.max(0, window.innerHeight - vv.height - vv.offsetTop),
      );
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [variant]);

  const runFormat = (action: FormatAction) => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    const result = applyFormat(
      view.state.doc.toString(),
      sel.from,
      sel.to,
      action,
    );
    applyTextChange(view, result.text, result.from, result.to);
    view.focus();
  };

  const runHistory = (direction: "undo" | "redo") => {
    const view = viewRef.current;
    if (!view) return;
    (direction === "undo" ? undo : redo)(view);
    view.focus();
  };

  const chooseCompletion = (item: CompletionItem) => {
    const view = viewRef.current;
    if (!view || !completion) return;
    const result = applyCompletion(
      view.state.doc.toString(),
      completion.from,
      completion.cursor,
      item,
    );
    dismissedRef.current = null;
    setCompletion(null);
    applyTextChange(view, result.text, result.cursor, result.cursor);
    view.focus();
  };

  const onEditorKeyDown = (event: ReactKeyboardEvent) => {
    if (!completion) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setCompletion((prev) =>
        prev
          ? {
              ...prev,
              index:
                (prev.index + delta + prev.items.length) % prev.items.length,
            }
          : prev,
      );
    } else if (event.key === "Enter" || event.key === "Tab") {
      const item = completion.items[completion.index];
      if (item) {
        event.preventDefault();
        event.stopPropagation();
        chooseCompletion(item);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissedRef.current = completion.signature;
      setCompletion(null);
    }
  };

  const insertImages = async (files: FileList | null) => {
    const view = viewRef.current;
    if (!view || !files?.length || !onAddPendingImages) return;
    setImageBusy(true);
    setImageError(null);
    const processed: PendingImage[] = [];
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const image = await processImageFile(file, noteSlug || "note");
        processed.push({ ...image, addedAt: Date.now() });
      } catch (e) {
        errors.push(
          e instanceof Error ? e.message : "That image could not be added.",
        );
      }
    }
    if (processed.length) {
      onAddPendingImages(processed);
      const sel = view.state.selection.main;
      const doc = view.state.doc.toString();
      const before = doc.slice(0, sel.from);
      const after = doc.slice(sel.to);
      const lead = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
      const embeds = processed.map((i) => `![[${i.filename}]]`).join("\n\n");
      const trail = after.startsWith("\n") || !after ? "\n" : "\n\n";
      const insert = `${lead}${embeds}${trail}`;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: { anchor: sel.from + insert.length },
        scrollIntoView: true,
      });
      view.focus();
    }
    if (errors.length) setImageError(errors.join(" "));
    setImageBusy(false);
  };

  const toolButton = (
    label: string,
    icon: ReactNode,
    onRun: () => void,
    disabled = false,
  ) => (
    <button
      key={label}
      type="button"
      className="md-tool"
      aria-label={label}
      title={label}
      disabled={disabled}
      // Keep the editor selection/focus: don't let the tap steal it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onRun}
    >
      {icon}
    </button>
  );

  return (
    <div
      className={`md-editor md-editor--${variant}`}
      onKeyDownCapture={onEditorKeyDown}
    >
      <div ref={hostRef} className="md-editor-host" />
      {completion && (
        <div
          className="md-completion"
          role="listbox"
          aria-label={
            completion.context.kind === "asset"
              ? "Insert image"
              : completion.context.kind === "tag"
                ? "Insert tag"
                : "Insert link"
          }
          style={
            variant === "sheet" && keyboardOffset > 0
              ? { bottom: keyboardOffset + 56 }
              : undefined
          }
        >
          {completion.items.map((item, i) => (
            <button
              key={`${item.insert}-${i}`}
              type="button"
              role="option"
              aria-selected={i === completion.index}
              className={`md-completion-item${i === completion.index ? " is-selected" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => chooseCompletion(item)}
            >
              <span className="md-completion-label">{item.label}</span>
              {item.detail && (
                <span className="md-completion-detail">{item.detail}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {imageError && (
        <p className="md-image-error" role="alert">
          {imageError}
        </p>
      )}
      <div
        className="md-toolbar pb-safe"
        role="toolbar"
        aria-label="Formatting"
        style={
          variant === "sheet" && keyboardOffset > 0
            ? { bottom: keyboardOffset }
            : undefined
        }
      >
        {TOOLBAR.map((tool) =>
          toolButton(tool.label, tool.icon, () => runFormat(tool.action)),
        )}
        {onAddPendingImages &&
          toolButton(
            imageBusy ? "Adding image…" : "Add image",
            <Ic size={20}>
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="9" cy="9" r="2" />
              <path d="m21 15-4.5-4.5L6 21" />
            </Ic>,
            () => fileInputRef.current?.click(),
            imageBusy,
          )}
        <span className="md-toolbar-spacer" />
        <button
          type="button"
          className="md-tool md-tool-mode"
          aria-label={livePreview ? "Show source" : "Show live preview"}
          aria-pressed={livePreview}
          title={livePreview ? "Live preview — tap for source" : "Source — tap for live preview"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setLivePreview((prev) => !prev)}
        >
          {livePreview ? (
            <Ic size={20}>
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </Ic>
          ) : (
            <Ic size={20}>
              <path d="m8 8-4 4 4 4" />
              <path d="m16 8 4 4-4 4" />
            </Ic>
          )}
        </button>
        {toolButton(
          "Undo",
          <Ic size={20}>
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
          </Ic>,
          () => runHistory("undo"),
          !canUndo,
        )}
        {toolButton(
          "Redo",
          <Ic size={20}>
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H10a6 6 0 0 0 0 12h3" />
          </Ic>,
          () => runHistory("redo"),
          !canRedo,
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label="Add image from camera or photos"
        onChange={(e) => {
          void insertImages(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
