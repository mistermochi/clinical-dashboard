/* Custom Lexical footnote nodes for MDXEditor.
 *
 * Import: mdast `footnoteReference` → inline FootnoteRefNode
 *         mdast `footnoteDefinition` → block FootnoteDefNode
 * Export: Lexical nodes → mdast footnoteReference / footnoteDefinition
 * Rendering: references render as superscript [1]; definitions render
 *            at the document bottom as a footnote list.
 *
 * Obsidian compatibility: `[^1]` references and `[^1]: text` definitions
 * round-trip byte-for-byte when untouched.
 */

import {
  addExportVisitor$,
  addImportVisitor$,
  addLexicalNode$,
  addMdastExtension$,
  addSyntaxExtension$,
  addToMarkdownExtension$,
  realmPlugin,
} from "@mdxeditor/editor";
import {
  $createParagraphNode,
  DecoratorNode,
  ElementNode,
  type ElementFormatType,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
} from "lexical";
import { createContext, useContext, type ReactNode } from "react";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmFootnote } from "micromark-extension-gfm-footnote";

/* ---------- Local mdast types (mdast-util-gfm-footnote doesn't export them) ---------- */

interface FootnoteReferenceMdast {
  type: "footnoteReference";
  identifier: string;
  label?: string;
}

interface FootnoteDefinitionMdast {
  type: "footnoteDefinition";
  identifier: string;
  label?: string;
  children: MdastTextLike[];
}

interface MdastTextLike {
  type: string;
  value?: string;
  children?: MdastTextLike[];
}

function footnoteText(nodes: MdastTextLike[]): string {
  return nodes
    .map((node) =>
      node.value !== undefined ? node.value : footnoteText(node.children ?? []),
    )
    .join("");
}

/* ---------- Context ---------- */

export interface FootnoteEditorContextValue {
  footnotes: ReadonlyMap<string, string>; // identifier -> definition text
}

export const FootnoteEditorContext =
  createContext<FootnoteEditorContextValue>({
    footnotes: new Map(),
  });

/* ---------- Serialized types ---------- */

type BaseSerialized = SerializedLexicalNode & {
  version: number;
  format: ElementFormatType;
};

type SerializedFootnoteRefNode = BaseSerialized & {
  type: "footnoteRef";
  label: string;
  identifier: string;
};

type SerializedFootnoteDefNode = BaseSerialized & {
  type: "footnoteDef";
  identifier: string;
  label: string;
  text: string;
  children: SerializedLexicalNode[];
  direction: "ltr" | "rtl" | null;
  indent: number;
  textFormat?: number | undefined;
  textStyle?: string | undefined;
};

/* ---------- FootnoteRefNode (inline reference like [^1]) ---------- */

export class FootnoteRefNode extends DecoratorNode<ReactNode> {
  __label: string;
  __identifier: string;
  __format: number;

  static override getType(): string {
    return "footnoteRef";
  }

  static override clone(node: FootnoteRefNode): FootnoteRefNode {
    return new FootnoteRefNode(
      { label: node.__label, identifier: node.__identifier },
      node.__format,
      node.__key,
    );
  }

  constructor(
    parts: { label: string; identifier: string },
    format = 0,
    key?: NodeKey,
  ) {
    super(key);
    this.__label = parts.label;
    this.__identifier = parts.identifier;
    this.__format = format;
  }

  static override importJSON(
    serialized: SerializedFootnoteRefNode,
  ): FootnoteRefNode {
    return new FootnoteRefNode(
      { label: serialized.label, identifier: serialized.identifier },
      serialized.format as unknown as number,
    );
  }

  override exportJSON(): SerializedFootnoteRefNode {
    return {
      ...super.exportJSON(),
      type: "footnoteRef",
      version: 1,
      label: this.__label,
      identifier: this.__identifier,
    } as unknown as SerializedFootnoteRefNode;
  }

  override createDOM(): HTMLElement {
    const sup = document.createElement("sup");
    sup.className = "md-footnote-ref";
    sup.textContent = this.__label;
    return sup;
  }

  override updateDOM(): boolean {
    return false;
  }

  override isInline(): boolean {
    return true;
  }

  override getTextContent(): string {
    return `[^${this.__identifier}]`;
  }

  getParts(): { label: string; identifier: string } {
    return { label: this.__label, identifier: this.__identifier };
  }

  override decorate(_editor: LexicalEditor): ReactNode {
    const ctx = useContext(FootnoteEditorContext);
    const defText = ctx.footnotes.get(this.__identifier);
    return (
      <span className="md-footnote-ref-wrap" title={defText ?? undefined}>
        <sup className="md-footnote-ref">{this.__label}</sup>
      </span>
    );
  }
}

export function $createFootnoteRefNode(
  parts: { label: string; identifier: string },
  format = 0,
): FootnoteRefNode {
  return new FootnoteRefNode(parts, format);
}

export function $isFootnoteRefNode(
  node: LexicalNode | null | undefined,
): node is FootnoteRefNode {
  return node instanceof FootnoteRefNode;
}

/* ---------- FootnoteDefNode (block definition like [^1]: text) ---------- */

export class FootnoteDefNode extends ElementNode {
  __identifier: string;
  __label: string;
  __text: string;
  override __format: number;

  static override getType(): string {
    return "footnoteDef";
  }

  static override clone(node: FootnoteDefNode): FootnoteDefNode {
    return new FootnoteDefNode(
      {
        identifier: node.__identifier,
        label: node.__label,
        text: node.__text,
      },
      node.__format,
      node.__key,
    );
  }

  constructor(
    parts: { identifier: string; label: string; text: string },
    format = 0,
    key?: NodeKey,
  ) {
    super(key);
    this.__identifier = parts.identifier;
    this.__label = parts.label;
    this.__text = parts.text;
    this.__format = format;
  }

  static override importJSON(
    serialized: SerializedFootnoteDefNode,
  ): FootnoteDefNode {
    return new FootnoteDefNode(
      {
        identifier: serialized.identifier,
        label: serialized.label,
        text: serialized.text,
      },
      serialized.format as unknown as number,
    );
  }

  override exportJSON(): SerializedFootnoteDefNode {
    return {
      ...super.exportJSON(),
      type: "footnoteDef",
      version: 1,
      identifier: this.__identifier,
      label: this.__label,
      text: this.__text,
      children: [],
      direction: "ltr",
      format: (0 as unknown) as ElementFormatType,
      indent: 0,
    } as unknown as SerializedFootnoteDefNode;
  }

  override createDOM(): HTMLElement {
    const div = document.createElement("div");
    div.className = "md-footnote-def";
    return div;
  }

  override updateDOM(): boolean {
    return false;
  }

  override isInline(): boolean {
    return false;
  }

  isBlock(): boolean {
    return true;
  }

  override getTextContent(): string {
    return this.__text;
  }

  getParts(): { identifier: string; label: string; text: string } {
    return { identifier: this.__identifier, label: this.__label, text: this.__text };
  }

  decorate(_editor: LexicalEditor): ReactNode {
    return (
      <div className="md-footnote-def-wrap">
        <span className="md-footnote-def-label">[^{this.__identifier}]:</span>{" "}
        {this.__text}
      </div>
    );
  }
}

export function $createFootnoteDefNode(
  parts: { identifier: string; label: string; text: string },
  format = 0,
): FootnoteDefNode {
  return new FootnoteDefNode(parts, format);
}

export function $isFootnoteDefNode(
  node: LexicalNode | null | undefined,
): node is FootnoteDefNode {
  return node instanceof FootnoteDefNode;
}

/* ---------- Realm plugin: import/export visitors ---------- */

export function footnotePlugin() {
  return realmPlugin({
    init(realm) {
      realm.pub(addLexicalNode$, FootnoteRefNode);
      realm.pub(addLexicalNode$, FootnoteDefNode);
      realm.pub(addSyntaxExtension$, gfmFootnote());
      realm.pub(addMdastExtension$, gfmFootnoteFromMarkdown());

      /* Import from mdast: footnoteReference → FootnoteRefNode,
       * footnoteDefinition → FootnoteDefNode. */
      realm.pub(addImportVisitor$, {
        testNode: (node: { type: string; value?: string }) =>
          node.type === "footnoteReference" || node.type === "footnoteDefinition",
        priority: 100,
        visitNode({ mdastNode, lexicalParent, actions }: never) {
          const { mdastNode: node, lexicalParent: parent, actions: act } =
            { mdastNode, lexicalParent, actions } as unknown as {
              mdastNode: FootnoteReferenceMdast | FootnoteDefinitionMdast;
              lexicalParent: LexicalNode & {
                append(n: LexicalNode): void;
                getType(): string;
                insertBefore(
                  node: LexicalNode,
                  before?: LexicalNode | null,
                ): void;
                getChildren(): LexicalNode[];
              };
              actions: {
                getParentFormatting(): number;
                getParentStyle(): string;
              };
            };
          const format = act.getParentFormatting();

          if (node.type === "footnoteReference") {
            const identifier = node.identifier ?? "";
            const label = node.label ?? identifier;
            const host =
              parent.getType() === "root"
                ? (() => {
                    const p = $createParagraphNode();
                    parent.append(p);
                    return p;
                  })()
                : parent;
            const ref = $createFootnoteRefNode({ label, identifier }, format);
            host.append(ref);
          } else if (node.type === "footnoteDefinition") {
            const identifier = node.identifier ?? "";
            const label = node.label ?? identifier;
            const text = footnoteText(node.children ?? []);
            const def = $createFootnoteDefNode(
              { identifier, label, text },
              format,
            );
            const children = parent.getChildren();
            parent.insertBefore(def, children[children.length - 1] ?? null);
          }
        },
      } as never);

      /* Export to mdast: FootnoteRefNode → footnoteReference,
       * FootnoteDefNode → footnoteDefinition. */
      realm.pub(addExportVisitor$, {
        testLexicalNode: (node: LexicalNode) =>
          $isFootnoteRefNode(node) || $isFootnoteDefNode(node),
        priority: 100,
        visitLexicalNode({ lexicalNode, mdastParent, actions }: never) {
          const act = actions as {
            appendToParent(p: unknown, n: unknown): unknown;
          };
          if ($isFootnoteRefNode(lexicalNode)) {
            const node = lexicalNode as FootnoteRefNode;
            const { identifier, label } = node.getParts();
            const mdast: Record<string, unknown> = {
              type: "footnoteReference",
              identifier,
              label,
            };
            act.appendToParent(mdastParent, mdast);
          } else if ($isFootnoteDefNode(lexicalNode)) {
            const node = lexicalNode as FootnoteDefNode;
            const { identifier, label, text } = node.getParts();
            const mdast: Record<string, unknown> = {
              type: "footnoteDefinition",
              identifier,
              label,
              children: [{ type: "text", value: text }],
            };
            act.appendToParent(mdastParent, mdast);
          }
        },
      } as never);

      realm.pub(addToMarkdownExtension$, {
        handlers: {
          footnoteReference: (
            node: { identifier: string },
            parent: { type: string } | null,
          ) => {
            if (parent?.type === "tableCell") return `[^${node.identifier}]`;
            return `[^${node.identifier}]`;
          },
          footnoteDefinition: (
            node: {
              identifier: string;
              label: string;
              children: MdastTextLike[];
            },
          ) => {
            const text = footnoteText(node.children ?? []);
            return `[^${node.identifier}]: ${text}`;
          },
        },
      } as never);
    },
  })();
}
