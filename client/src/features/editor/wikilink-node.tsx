/* Custom Lexical wikilink node for MDXEditor.
 *
 * Import: a high-priority mdast text visitor splits [[Target]],
 * [[Target|alias]] and ![[embed]] out of plain text into WikiLinkNode
 * (mdast parses them as text; inline code / code blocks never reach
 * this visitor, so examples in code stay literal).
 * Export: a custom mdast `wikiLink` node plus a to-markdown handler
 * that emits the raw source unescaped — including inside an edited
 * block, where reconcile cannot protect it. In table cells the alias
 * pipe is re-escaped (\|) so the table structure survives.
 * Rendering: resolved links open the note, the pencil opens an edit
 * popover (target + alias, with vault suggestions), image embeds
 * render through the vault image pipeline. */
import {
  addExportVisitor$,
  addImportVisitor$,
  addLexicalNode$,
  addToMarkdownExtension$,
  realmPlugin,
} from "@mdxeditor/editor";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  DecoratorNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { parseEmbedSize } from "../../image-resolve";
import { VaultImage } from "../../vault-image";
import {
  formatWikiLink,
  isImageEmbed,
  resolveWikiNote,
  splitWikiLinks,
  wikiHeading,
  wikiLabel,
  wikiTargetBase,
  type EditorNoteRef,
  type WikiLinkParts,
} from "./wikilink";

export interface WikiEditorContextValue {
  notes: readonly EditorNoteRef[];
  repoPath?: string;
  /** filename -> object URL for images inserted but not yet committed. */
  pendingUrls: ReadonlyMap<string, string>;
  onOpenNote?: (slug: string, heading?: string) => void;
}

export const WikiEditorContext = createContext<WikiEditorContextValue>({
  notes: [],
  pendingUrls: new Map(),
});

type SerializedWikiLinkNode = Spread<
  { raw: string; embed: boolean; target: string; alias: string | null; format: number },
  SerializedLexicalNode
>;

const IS_BOLD = 1;
const IS_ITALIC = 2;
const IS_STRIKETHROUGH = 4;
const IS_HIGHLIGHT = 128;

export class WikiLinkNode extends DecoratorNode<ReactNode> {
  __raw: string;
  __embed: boolean;
  __target: string;
  __alias: string | null;
  __format: number;

  static override getType(): string {
    return "wikilink";
  }

  static override clone(node: WikiLinkNode): WikiLinkNode {
    return new WikiLinkNode(
      {
        raw: node.__raw,
        embed: node.__embed,
        target: node.__target,
        alias: node.__alias,
      },
      node.__format,
      node.__key,
    );
  }

  constructor(parts: WikiLinkParts, format = 0, key?: NodeKey) {
    super(key);
    this.__raw = parts.raw;
    this.__embed = parts.embed;
    this.__target = parts.target;
    this.__alias = parts.alias;
    this.__format = format;
  }

  override afterCloneFrom(prevNode: this): void {
    super.afterCloneFrom(prevNode);
    this.__raw = prevNode.__raw;
    this.__embed = prevNode.__embed;
    this.__target = prevNode.__target;
    this.__alias = prevNode.__alias;
    this.__format = prevNode.__format;
  }

  static override importJSON(serialized: SerializedWikiLinkNode): WikiLinkNode {
    return new WikiLinkNode(
      {
        raw: serialized.raw,
        embed: serialized.embed,
        target: serialized.target,
        alias: serialized.alias,
      },
      serialized.format,
    );
  }

  override exportJSON(): SerializedWikiLinkNode {
    return {
      type: "wikilink",
      version: 1,
      raw: this.__raw,
      embed: this.__embed,
      target: this.__target,
      alias: this.__alias,
      format: this.__format,
    };
  }

  override createDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = this.__embed ? "wiki-embed-host" : "wiki-link-host";
    return span;
  }

  override updateDOM(): boolean {
    return false;
  }

  override isInline(): boolean {
    return true;
  }

  override isKeyboardSelectable(): boolean {
    return true;
  }

  override getTextContent(): string {
    return wikiLabel(this.getParts());
  }

  getParts(): WikiLinkParts {
    return {
      raw: this.__raw,
      embed: this.__embed,
      target: this.__target,
      alias: this.__alias,
    };
  }

  getFormat(): number {
    return this.__format;
  }

  setParts(target: string, alias: string | null): void {
    const writable = this.getWritable();
    writable.__target = target.trim();
    writable.__alias = alias?.trim() ? alias.trim() : null;
    writable.__raw = formatWikiLink({
      embed: writable.__embed,
      target: writable.__target,
      alias: writable.__alias,
    });
  }

  override decorate(editor: LexicalEditor): ReactNode {
    return (
      <WikiLinkView
        editor={editor}
        nodeKey={this.__key}
        parts={this.getParts()}
        format={this.__format}
      />
    );
  }
}

export function $createWikiLinkNode(
  parts: WikiLinkParts,
  format = 0,
): WikiLinkNode {
  return new WikiLinkNode(parts, format);
}

export function $isWikiLinkNode(
  node: LexicalNode | null | undefined,
): node is WikiLinkNode {
  return node instanceof WikiLinkNode;
}

function pencilIcon(): ReactNode {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </svg>
  );
}

function WikiLinkView({
  editor,
  nodeKey,
  parts,
  format,
}: {
  editor: LexicalEditor;
  nodeKey: NodeKey;
  parts: WikiLinkParts;
  format: number;
}) {
  const ctx = useContext(WikiEditorContext);
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState(parts.target);
  const [alias, setAlias] = useState(parts.alias ?? "");
  const [popoverPos, setPopoverPos] = useState<CSSProperties>({});
  const wrapRef = useRef<HTMLSpanElement>(null);
  const listId = useId();

  const label = wikiLabel(parts);
  const heading = wikiHeading(parts.target);
  const base = wikiTargetBase(parts.target);
  const resolved = base ? resolveWikiNote(parts.target, ctx.notes) : undefined;
  const imageEmbed = isImageEmbed(parts);
  const pendingUrl = imageEmbed
    ? ctx.pendingUrls.get(base.split("/").pop() ?? base)
    : undefined;

  const openEdit = () => {
    setTarget(parts.target);
    setAlias(parts.alias ?? "");
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(320, window.innerWidth - 24);
      setPopoverPos({
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        top: Math.min(rect.bottom + 6, window.innerHeight - 260),
        width,
      });
    }
    setEditing(true);
  };

  const save = () => {
    if (!target.trim()) return;
    editor.update(() => {
      const node = $getNodeByKey(nodeKey);
      if ($isWikiLinkNode(node)) node.setParts(target, alias || null);
    });
    setEditing(false);
    editor.focus();
  };

  const removeLink = () => {
    editor.update(() => {
      const node = $getNodeByKey(nodeKey);
      if ($isWikiLinkNode(node))
        node.replace($createTextNode(parts.embed ? "" : label));
    });
    setEditing(false);
    editor.focus();
  };

  const openNote = () => {
    if (!base && heading) {
      // Same-note heading: scroll the editor to the matching heading.
      const host = wrapRef.current?.closest(".mdx-editor");
      const headings = host?.querySelectorAll("h1,h2,h3,h4,h5,h6");
      for (const el of headings ?? []) {
        if (el.textContent?.trim().toLowerCase() === heading.toLowerCase()) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
      }
      return;
    }
    if (resolved?.slug && ctx.onOpenNote) ctx.onOpenNote(resolved.slug, heading);
    else openEdit();
  };

  const suggestions = (() => {
    const q = target.trim().toLowerCase();
    if (!q) return [];
    const out: string[] = [];
    for (const note of ctx.notes) {
      if (note.title.toLowerCase().includes(q)) out.push(note.title);
      for (const a of note.aliases)
        if (a.toLowerCase().includes(q)) out.push(a);
      if (out.length >= 8) break;
    }
    return [...new Set(out)].slice(0, 8);
  })();

  const labelStyle: CSSProperties = {
    fontWeight: format & IS_BOLD ? 700 : undefined,
    fontStyle: format & IS_ITALIC ? "italic" : undefined,
    textDecoration: format & IS_STRIKETHROUGH ? "line-through" : undefined,
  };

  const editButton = (
    <button
      type="button"
      className="wiki-edit-btn"
      aria-label={`Edit ${parts.embed ? "embed" : "link"} ${label}`}
      title="Edit link"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openEdit();
      }}
    >
      {pencilIcon()}
    </button>
  );

  let content: ReactNode;
  if (imageEmbed) {
    const size = parts.alias ? parseEmbedSize(parts.alias) : null;
    content = (
      <span className="wiki-image-embed">
        {pendingUrl ? (
          <img
            className="md-img"
            src={pendingUrl}
            alt={parts.alias && !size ? parts.alias : base}
            style={size?.width ? { width: `min(${size.width}px, 100%)` } : undefined}
          />
        ) : (
          <VaultImage
            src={base}
            alt={parts.alias && !size ? parts.alias : base}
            repoPath={ctx.repoPath}
            dimensions={size ?? {}}
          />
        )}
        {editButton}
      </span>
    );
  } else if (parts.embed) {
    content = resolved ? (
      <span className="wiki-embed-wrap">
        <button
          type="button"
          className="md-embed"
          onClick={openNote}
          aria-label={`Open embedded note ${resolved.title}`}
        >
          <span className="md-embed-label">Embedded note</span>
          <span className="md-embed-title">
            {label}
            {heading && parts.alias ? ` › ${heading}` : ""}
          </span>
        </button>
        {editButton}
      </span>
    ) : (
      <span className="wiki-embed-wrap">
        <span className="md-embed md-embed-broken">
          Embedded note not found: {label}
        </span>
        {editButton}
      </span>
    );
  } else {
    content = (
      <span className="wiki-link-wrap" style={labelStyle}>
        <button
          type="button"
          className={resolved || !base ? "md-wikilink" : "md-wikilink md-wikilink-broken"}
          title={
            resolved
              ? `Open ${resolved.title}`
              : !base
                ? `Go to ${heading}`
                : `Note not found: ${base} — tap to edit`
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openNote();
          }}
        >
          {label}
        </button>
        {editButton}
      </span>
    );
  }

  return (
    <span ref={wrapRef} className="wiki-host" contentEditable={false}>
      {content}
      {editing && (
        <span
          className="wiki-popover"
          style={popoverPos}
          role="dialog"
          aria-label={`Edit ${parts.embed ? "embed" : "wikilink"}`}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT")
              save();
          }}
        >
          <label className="wiki-popover-field">
            <span>{parts.embed ? "Embed target" : "Note"}</span>
            <input
              value={target}
              list={listId}
              autoFocus
              onChange={(e) => setTarget(e.target.value)}
              placeholder="Note title"
            />
            <datalist id={listId}>
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label className="wiki-popover-field">
            <span>{imageEmbed ? "Caption / size" : "Display text"}</span>
            <input
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder={imageEmbed ? "Optional, e.g. 400" : "Optional"}
            />
          </label>
          <span className="wiki-popover-actions">
            <button type="button" className="wiki-popover-remove" onClick={removeLink}>
              {parts.embed ? "Remove embed" : "Remove link"}
            </button>
            <span className="wiki-popover-spacer" />
            <button type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="wiki-popover-save"
              disabled={!target.trim()}
              onClick={save}
            >
              Save
            </button>
          </span>
        </span>
      )}
    </span>
  );
}

/** Realm plugin registering the node + import/export visitors. */
export function wikilinkPlugin() {
  return realmPlugin({
    init(realm) {
      realm.pub(addLexicalNode$, WikiLinkNode);
      realm.pub(addImportVisitor$, {
        testNode: (node: { type: string; value?: string }) =>
          node.type === "text" &&
          typeof node.value === "string" &&
          splitWikiLinks(node.value).some((s) => s.kind === "wiki"),
        priority: 100,
        visitNode({ mdastNode, lexicalParent, actions }: never) {
          const { mdastNode: node, lexicalParent: parent, actions: act } =
            { mdastNode, lexicalParent, actions } as unknown as {
              mdastNode: { value: string };
              lexicalParent: LexicalNode & {
                append(n: LexicalNode): void;
                getType(): string;
              };
              actions: {
                getParentFormatting(): number;
                getParentStyle(): string;
              };
            };
          const format = act.getParentFormatting();
          const style = act.getParentStyle();
          let host = parent;
          if (parent.getType() === "root") {
            const p = $createParagraphNode();
            parent.append(p);
            host = p as never;
          }
          for (const segment of splitWikiLinks(node.value)) {
            if (segment.kind === "text") {
              if (!segment.text) continue;
              const text = $createTextNode(segment.text);
              text.setFormat(format);
              if (style) text.setStyle(style);
              host.append(text);
            } else {
              host.append($createWikiLinkNode(segment.parts, format));
            }
          }
        },
      } as never);
      realm.pub(addExportVisitor$, {
        testLexicalNode: $isWikiLinkNode,
        priority: 100,
        visitLexicalNode({ lexicalNode, mdastParent, actions }: never) {
          const node = lexicalNode as WikiLinkNode;
          const parent = mdastParent as { children: unknown[] };
          const act = actions as {
            appendToParent(p: unknown, n: unknown): unknown;
          };
          let mdast: Record<string, unknown> = {
            type: "wikiLink",
            value: node.getParts().raw,
          };
          const format = node.getFormat();
          if (format & IS_HIGHLIGHT) mdast = { type: "highlight", children: [mdast] };
          if (format & IS_STRIKETHROUGH) mdast = { type: "delete", children: [mdast] };
          if (format & IS_ITALIC) mdast = { type: "emphasis", children: [mdast] };
          if (format & IS_BOLD) mdast = { type: "strong", children: [mdast] };
          act.appendToParent(parent, mdast);
        },
      } as never);
      realm.pub(addToMarkdownExtension$, {
        handlers: {
          wikiLink: (node: { value: string }, parent: { type: string } | null) => {
            // Inside a table cell the alias pipe must stay escaped or
            // it would split the cell.
            if (parent?.type === "tableCell")
              return node.value.replace(/(?<!\\)\|/, "\\|");
            return node.value;
          },
        },
      } as never);
    },
  })();
}
