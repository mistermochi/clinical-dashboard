/* MDXEditor — the note editor.
 * suppressHtmlProcessing + html-as-text visitor so clinical
 * thresholds (<5, <=) parse as text; wikilink node for [[links]] and
 * ![[embeds]]; reconcile on every change so untouched blocks keep
 * original source byte-for-byte. Frontmatter is edited through the
 * Properties form, never here (body only). */
import {
  MDXEditor,
  headingsPlugin,
  listsPlugin,
  quotePlugin,
  thematicBreakPlugin,
  linkPlugin,
  linkDialogPlugin,
  imagePlugin,
  tablePlugin,
  codeBlockPlugin,
  markdownShortcutPlugin,
  searchPlugin,
  realmPlugin,
  addImportVisitor$,
  createRootEditorSubscription$,
  toolbarPlugin,
  BoldItalicUnderlineToggles,
  BlockTypeSelect,
  CreateLink,
  InsertTable,
  InsertImage,
  ListsToggle,
  UndoRedo,
  useCodeBlockEditorContext,
  type CodeBlockEditorProps,
  type MDXEditorMethods,
} from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  TextNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { buildAssetIndex, resolveImageRef } from "../../image-resolve";
import {
  loadVaultImageObjectUrl,
  useVaultImageContext,
} from "../../vault-image";
import {
  collectTags,
  completionItems,
  completionPopupPosition,
  detectCompletion,
  type PopupPosition,
  type CompletionItem,
  type CompletionKind,
} from "./completion";
import { reconcileMarkdown } from "./reconcile";
import { type PendingImage } from "./draft-store";
import { processImageFile } from "./image-pipeline";
import {
  WikiEditorContext,
  $createWikiLinkNode,
  $isWikiLinkNode,
  wikilinkPlugin,
} from "./wikilink-node";
import { splitWikiLinks, unescapeWikiLinks, type EditorNoteRef } from "./wikilink";

const htmlAsTextPlugin = realmPlugin({
  init(realm) {
    realm.pub(addImportVisitor$, {
      testNode: "html",
      priority: -100,
      visitNode({ mdastNode, lexicalParent }: { mdastNode: unknown; lexicalParent: { getType(): string; append(n: unknown): void } }) {
        const value = (mdastNode as { value: string }).value;
        if (lexicalParent.getType() === "root") {
          const p = $createParagraphNode();
          p.append($createTextNode(value));
          lexicalParent.append(p);
        } else {
          lexicalParent.append($createTextNode(value));
        }
      },
    } as never);
  },
});

/* Plain code-block editor: codeMirrorPlugin pulled in CodeMirror core
 * plus the full language-data registry (~610KB chunk, ~100 language
 * chunks) for what is, in clinical notes, plain text. A textarea keeps
 * code blocks parsing/editing. */
function PlainCodeBlockEditor({ code, language }: CodeBlockEditorProps) {
  const { setCode } = useCodeBlockEditorContext();
  return (
    <div className="mdx-code-block">
      {language ? <div className="mdx-code-block-lang">{language}</div> : null}
      <textarea
        aria-label={language ? `Code block (${language})` : "Code block"}
        value={code}
        rows={Math.max(2, code.split("\n").length)}
        spellCheck={false}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </div>
  );
}

/** Uploaded images serialise as ![alt](vault-embed:file); rewrite to
 *  the vault embed form ![[file]] (alias kept when meaningful). */
export function vaultEmbedsToWiki(serialised: string): string {
  return serialised.replace(
    /!\[([^\]]*)\]\(vault-embed:([^)\s]+)(?:\s+"[^"]*")?\)/g,
    (_m, alt: string, file: string) => {
      const cleanAlt = alt.trim();
      const stem = file.replace(/\.[a-z0-9]+$/i, "");
      return cleanAlt && cleanAlt !== file && cleanAlt !== stem
        ? `![[${file}|${cleanAlt}]]`
        : `![[${file}]]`;
    },
  );
}

/** Map a plain-text prefix (what the reader sees) to an offset in the
 *  markdown source by aligning characters and skipping syntax. Used
 *  for Copilot insert-at-cursor memory; approximate by design. */
export function markdownOffsetForPlainPrefix(
  markdown: string,
  plainPrefix: string,
): number {
  let i = 0;
  let j = 0;
  while (j < plainPrefix.length && i < markdown.length) {
    if (markdown[i] === plainPrefix[j]) {
      i++;
      j++;
    } else {
      i++;
    }
  }
  return i;
}

interface AutocompleteState {
  kind: CompletionKind;
  query: string;
  items: CompletionItem[];
  index: number;
  anchorKey: string;
  from: number;
  cursor: number;
}

export default function MdxEditor(props: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  autoFocus?: boolean;
  variant: "page" | "sheet";
  notes?: readonly EditorNoteRef[];
  repoPath?: string;
  noteSlug?: string;
  pendingImages?: readonly PendingImage[];
  onAddPendingImages?: (images: PendingImage[]) => void;
  onCursorChange?: (offset: number) => void;
  onOpenNote?: (slug: string, heading?: string) => void;
}) {
  const ref = useRef<MDXEditorMethods>(null);
  const editorRef = useRef<LexicalEditor | null>(null);
  const baseRef = useRef(props.value);
  const lastEmittedRef = useRef(props.value);
  const pendingExternalRef = useRef<string | null>(null);
  const [autocomplete, setAutocomplete] = useState<AutocompleteState | null>(null);
  /* Completion popup is fixed-positioned against the caret and
   * clamped/flipped into the visual viewport (audit P0-5); the old
   * absolute-at-container-bottom placement ran off-screen. */
  const [popupPos, setPopupPos] = useState<PopupPosition | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const vaultImages = useVaultImageContext();
  const propsRef = useRef(props);
  propsRef.current = props;
  const vaultRef = useRef(vaultImages);
  vaultRef.current = vaultImages;
  const autocompleteRef = useRef(autocomplete);
  autocompleteRef.current = autocomplete;

  useLayoutEffect(() => {
    if (!autocomplete) {
      setPopupPos((prev) => (prev ? null : prev));
      return;
    }
    const measure = () => {
      const selection = window.getSelection();
      const range =
        selection && selection.rangeCount > 0
          ? selection.getRangeAt(0)
          : null;
      let caret = range?.getBoundingClientRect();
      if (!caret || (caret.top === 0 && caret.bottom === 0)) {
        const anchorEl =
          selection?.anchorNode instanceof Element
            ? selection.anchorNode
            : selection?.anchorNode?.parentElement;
        caret = anchorEl?.getBoundingClientRect();
      }
      if (!caret) return;
      const popup = popupRef.current;
      const naturalHeight = popup
        ? Math.min(360, popup.scrollHeight)
        : Math.min(360, autocomplete.items.length * 44 + 8);
      const vv = window.visualViewport;
      setPopupPos(
        completionPopupPosition(
          { left: caret.left, top: caret.top, bottom: caret.bottom },
          { width: 520, height: naturalHeight },
          vv
            ? {
                width: vv.width,
                height: vv.height,
                offsetLeft: vv.offsetLeft,
                offsetTop: vv.offsetTop,
              }
            : { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    };
    measure();
    /* Caret moves under scroll (editor pane, sheet, page) and the
     * visual viewport shrinks under the on-screen keyboard: keep
     * the popup glued to the caret and inside the viewport. */
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("scroll", measure);
    };
  }, [autocomplete]);

  const pendingUrls = useMemo(() => {
    const urls = new Map<string, string>();
    for (const image of props.pendingImages ?? [])
      urls.set(image.filename, URL.createObjectURL(image.blob));
    return urls;
  }, [props.pendingImages]);
  useEffect(
    () => () => {
      for (const url of pendingUrls.values()) URL.revokeObjectURL(url);
    },
    [pendingUrls],
  );
  const pendingUrlsRef = useRef(pendingUrls);
  pendingUrlsRef.current = pendingUrls;

  /* External text (snapshot, draft restore/discard, Copilot insert,
   * pending-image removal) replaces the editor content; text that
   * originated here compares equal to lastEmitted and is ignored. */
  useEffect(() => {
    if (props.value === lastEmittedRef.current) return;
    baseRef.current = props.value;
    lastEmittedRef.current = props.value;
    pendingExternalRef.current = props.value;
    ref.current?.setMarkdown(props.value);
  }, [props.value]);

  const applyAutocomplete = (item: CompletionItem) => {
    const state = autocompleteRef.current;
    const editor = editorRef.current;
    if (!state || !editor) return;
    editor.update(() => {
      const anchor = $getNodeByKey(state.anchorKey);
      if (!$isTextNode(anchor)) return;
      const text = anchor.getTextContent();
      const before = text.slice(0, state.from);
      const after = text.slice(state.cursor);
      const nodes: LexicalNode[] = [];
      if (before) nodes.push($createTextNode(before));
      const wiki = splitWikiLinks(item.insert).find((s) => s.kind === "wiki");
      if (wiki?.kind === "wiki") {
        nodes.push($createWikiLinkNode(wiki.parts, anchor.getFormat()));
        nodes.push($createTextNode(after.startsWith(" ") ? after : ` ${after}`));
      } else {
        nodes.push($createTextNode(item.insert + after));
      }
      let prev: LexicalNode | null = null;
      for (const node of nodes) {
        if (!prev) anchor.replace(node);
        else prev.insertAfter(node);
        prev = node;
      }
      const last = nodes[nodes.length - 1];
      if ($isTextNode(last)) last.select(1, 1);
    });
    setAutocomplete(null);
    editor.focus();
  };

  const insertImageFiles = async (files: File[]) => {
    for (const file of files) {
      try {
        const image = await processImageFile(file, propsRef.current.noteSlug || "note");
        propsRef.current.onAddPendingImages?.([{ ...image, addedAt: Date.now() }]);
        ref.current?.insertMarkdown(`![[${image.filename}]]`);
        setImageError(null);
      } catch (e) {
        setImageError(e instanceof Error ? e.message : "The image could not be added.");
      }
    }
  };

  const plugins = useMemo(
    () => [
      htmlAsTextPlugin(),
      wikilinkPlugin(),
      headingsPlugin(),
      listsPlugin(),
      quotePlugin(),
      thematicBreakPlugin(),
      linkPlugin(),
      linkDialogPlugin(),
      imagePlugin({
        imageUploadHandler: async (file) => {
          const image = await processImageFile(file, propsRef.current.noteSlug || "note");
          propsRef.current.onAddPendingImages?.([{ ...image, addedAt: Date.now() }]);
          return `vault-embed:${image.filename}`;
        },
        imagePreviewHandler: async (src) => {
          if (src.startsWith("vault-embed:")) {
            const file = src.slice("vault-embed:".length);
            return pendingUrlsRef.current.get(file) ?? src;
          }
          if (/^(https?:|data:|blob:)/i.test(src)) return src;
          const { assets, connection } = vaultRef.current;
          if (!assets) return src;
          const resolution = resolveImageRef(src, propsRef.current.repoPath, buildAssetIndex(assets));
          if (resolution.kind === "repo")
            return loadVaultImageObjectUrl(connection, resolution.asset);
          if (resolution.kind === "external") return resolution.url;
          return src;
        },
      }),
      tablePlugin(),
      codeBlockPlugin({
        defaultCodeBlockLanguage: "",
        codeBlockEditorDescriptors: [
          { priority: -10, match: () => true, Editor: PlainCodeBlockEditor },
        ],
      }),
      markdownShortcutPlugin(),
      searchPlugin(),
      realmPlugin({
        init(realm) {
          realm.pub(createRootEditorSubscription$, (editor: LexicalEditor) => {
            editorRef.current = editor;
            const removeTransform = editor.registerNodeTransform(TextNode, (node) => {
              if (node.getFormat() & 16) return;
              const parent = node.getParent();
              if (!parent || parent.getType() === "link") return;
              const text = node.getTextContent();
              const segments = splitWikiLinks(text);
              if (!segments.some((s) => s.kind === "wiki")) return;
              const selection = $getSelection();
              const anchorOffset =
                $isRangeSelection(selection) && selection.anchor.key === node.getKey()
                  ? selection.anchor.offset
                  : null;
              const nodes: LexicalNode[] = [];
              let offset = 0;
              let cursorNode: LexicalNode | null = null;
              let cursorOffset = 0;
              for (const segment of segments) {
                if (segment.kind === "text") {
                  if (!segment.text) continue;
                  const textNode = $createTextNode(segment.text);
                  textNode.setFormat(node.getFormat());
                  if (node.getStyle()) textNode.setStyle(node.getStyle());
                  nodes.push(textNode);
                  if (anchorOffset !== null && anchorOffset >= offset && anchorOffset <= offset + segment.text.length) {
                    cursorNode = textNode;
                    cursorOffset = anchorOffset - offset;
                  }
                  offset += segment.text.length;
                } else {
                  const wikiNode = $createWikiLinkNode(segment.parts, node.getFormat());
                  nodes.push(wikiNode);
                  if (anchorOffset !== null && anchorOffset >= offset && anchorOffset <= offset + segment.parts.raw.length) {
                    cursorNode = wikiNode;
                    cursorOffset = 0;
                  }
                  offset += segment.parts.raw.length;
                }
              }
              let prev: LexicalNode | null = null;
              for (const next of nodes) {
                if (!prev) node.replace(next);
                else prev.insertAfter(next);
                prev = next;
              }
              if (cursorNode && $isTextNode(cursorNode))
                cursorNode.select(cursorOffset, cursorOffset);
              else if (cursorNode && $isWikiLinkNode(cursorNode)) {
                const nodeSelection = $createNodeSelection();
                nodeSelection.add(cursorNode.getKey());
                $setSelection(nodeSelection);
              }
            });
            const removeUpdate = editor.registerUpdateListener(({ editorState }) => {
              editorState.read(() => {
                const selection = $getSelection();
                if (propsRef.current.onCursorChange && $isRangeSelection(selection)) {
                  let plainPrefix = "";
                  let done = false;
                  const anchorKey = selection.anchor.key;
                  const anchorOffset = selection.anchor.offset;
                  const walk = (node: LexicalNode): void => {
                    if (done) return;
                    if (node.getKey() === anchorKey) {
                      plainPrefix += $isTextNode(node)
                        ? node.getTextContent().slice(0, anchorOffset)
                        : node.getTextContent();
                      done = true;
                      return;
                    }
                    if ($isElementNode(node)) {
                      for (const child of node.getChildren()) walk(child);
                      if (["paragraph", "heading", "listitem", "quote"].includes(node.getType()))
                        plainPrefix += "\n";
                    } else {
                      plainPrefix += node.getTextContent();
                    }
                  };
                  walk($getRoot());
                  propsRef.current.onCursorChange?.(
                    markdownOffsetForPlainPrefix(lastEmittedRef.current, plainPrefix),
                  );
                }
                if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
                  setAutocomplete((prev) => (prev ? null : prev));
                  return;
                }
                const anchor = selection.anchor.getNode();
                if (!$isTextNode(anchor)) {
                  setAutocomplete((prev) => (prev ? null : prev));
                  return;
                }
                const before = anchor.getTextContent().slice(0, selection.anchor.offset);
                const context = detectCompletion(before);
                if (!context) {
                  setAutocomplete((prev) => (prev ? null : prev));
                  return;
                }
                const items = completionItems(context, {
                  notes: propsRef.current.notes ?? [],
                  assets: vaultRef.current.assets ?? [],
                  tags: collectTags((propsRef.current.notes ?? []).map((n) => n.body)),
                });
                if (!items.length) {
                  setAutocomplete((prev) => (prev ? null : prev));
                  return;
                }
                setAutocomplete((prev) => ({
                  kind: context.kind,
                  query: context.query,
                  items,
                  index:
                    prev && prev.kind === context.kind && prev.query === context.query
                      ? Math.min(prev.index, items.length - 1)
                      : 0,
                  anchorKey: anchor.getKey(),
                  from: context.fromInLine,
                  cursor: selection.anchor.offset,
                }));
              });
            });
            return () => {
              removeTransform();
              removeUpdate();
            };
          });
        },
      })(),
      toolbarPlugin({
        toolbarContents: () => (
          <>
            <UndoRedo />
            <BoldItalicUnderlineToggles />
            <BlockTypeSelect />
            <ListsToggle />
            <CreateLink />
            <InsertTable />
            <InsertImage />
          </>
        ),
      }),
    ],
    [],
  );

  return (
    <WikiEditorContext.Provider
      value={{
        notes: props.notes ?? [],
        repoPath: props.repoPath,
        pendingUrls,
        onOpenNote: props.onOpenNote,
      }}
    >
      <div
        className={`mdx-editor mdx-editor--${props.variant}`}
        aria-label={props.ariaLabel}
        onKeyDownCapture={(e) => {
          const state = autocompleteRef.current;
          if (!state) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            const delta = e.key === "ArrowDown" ? 1 : -1;
            setAutocomplete({
              ...state,
              index: (state.index + delta + state.items.length) % state.items.length,
            });
          } else if (e.key === "Enter" || e.key === "Tab") {
            const item = state.items[state.index];
            if (item) {
              e.preventDefault();
              e.stopPropagation();
              applyAutocomplete(item);
            }
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setAutocomplete(null);
          }
        }}
        onPaste={(e) => {
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (files.length && props.onAddPendingImages) {
            e.preventDefault();
            void insertImageFiles(files);
          }
        }}
        onDrop={(e) => {
          const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
          if (files.length && props.onAddPendingImages) {
            e.preventDefault();
            void insertImageFiles(files);
          }
        }}
        onDragOver={(e) => {
          if ([...e.dataTransfer.types].includes("Files")) e.preventDefault();
        }}
      >
        <MDXEditor
          className="mdx-editor-theme"
          contentEditableClassName="mdx-editor-content"
          ref={ref}
          markdown={props.value}
          suppressHtmlProcessing
          trim={false}
          autoFocus={props.autoFocus}
          toMarkdownOptions={{
            bullet: "-",
            listItemIndent: "one",
            emphasis: "*",
            strong: "*",
            fence: "`",
            rule: "-",
            setext: false,
            incrementListMarker: false,
          }}
          onChange={(serialised, initialNormalize) => {
            const next = reconcileMarkdown(baseRef.current, unescapeWikiLinks(vaultEmbedsToWiki(serialised)));
            if (initialNormalize) return;
            if (pendingExternalRef.current !== null) {
              const external = pendingExternalRef.current;
              pendingExternalRef.current = null;
              if (next === external) return;
            }
            if (next === lastEmittedRef.current) return;
            lastEmittedRef.current = next;
            propsRef.current.onChange(next);
          }}
          plugins={plugins}
        />
        {autocomplete && (
          <div
            ref={popupRef}
            className="md-completion"
            style={
              popupPos
                ? {
                    left: popupPos.left,
                    top: popupPos.top,
                    width: popupPos.width,
                    maxHeight: popupPos.maxHeight,
                  }
                : { visibility: "hidden" }
            }
            role="listbox"
            aria-label={
              autocomplete.kind === "asset"
                ? "Insert image embed"
                : autocomplete.kind === "tag"
                  ? "Insert tag"
                  : "Insert wikilink"
            }
          >
            {autocomplete.items.map((item, index) => (
              <button
                key={`${item.insert}-${index}`}
                type="button"
                role="option"
                aria-selected={index === autocomplete.index}
                className={`md-completion-item${index === autocomplete.index ? " is-selected" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyAutocomplete(item)}
              >
                <span className="md-completion-label">{item.label}</span>
                {item.detail && <span className="md-completion-detail">{item.detail}</span>}
              </button>
            ))}
          </div>
        )}
        {imageError && (
          <p className="md-image-error" role="alert">
            {imageError}
          </p>
        )}
      </div>
    </WikiEditorContext.Provider>
  );
}
