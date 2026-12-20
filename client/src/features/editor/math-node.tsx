/* Custom Lexical math nodes for MDXEditor.
 *
 * Import: mdast `inlineMath` ($…$) → InlineMathNode
 *         mdast `math` ($$…$$) → BlockMathNode
 * Export: Lexical nodes → mdast inlineMath / math
 * Rendering: inline math renders as $…$ text; block math renders as
 *            a centered $$…$$ block.
 *
 * Obsidian compatibility: `$inline$` and `$$block$$` round-trip
 * byte-for-byte when untouched. Rendering is plain text (no KaTeX)
 * to keep the bundle small and dependency-free.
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
import { type ReactNode } from "react";
import {
  mathFromMarkdown,
  type InlineMath,
  type Math,
} from "mdast-util-math";
import { math } from "micromark-extension-math";

/* ---------- Serialized types ---------- */

type BaseSerialized = SerializedLexicalNode & {
  version: number;
  format: ElementFormatType;
};

type SerializedInlineMathNode = BaseSerialized & {
  type: "inlineMath";
  value: string;
};

type SerializedBlockMathNode = BaseSerialized & {
  type: "blockMath";
  value: string;
  children: SerializedLexicalNode[];
  direction: "ltr" | "rtl" | null;
  indent: number;
  textFormat?: number | undefined;
  textStyle?: string | undefined;
};

/* ---------- InlineMathNode ($…$) ---------- */

export class InlineMathNode extends DecoratorNode<ReactNode> {
  __value: string;
  __format: number;

  static override getType(): string {
    return "inlineMath";
  }

  static override clone(node: InlineMathNode): InlineMathNode {
    return new InlineMathNode({ value: node.__value }, node.__format, node.__key);
  }

  constructor(parts: { value: string }, format = 0, key?: NodeKey) {
    super(key);
    this.__value = parts.value;
    this.__format = format;
  }

  static override importJSON(serialized: SerializedInlineMathNode): InlineMathNode {
    return new InlineMathNode({ value: serialized.value }, serialized.format as unknown as number);
  }

  override exportJSON(): SerializedInlineMathNode {
    return {
      ...super.exportJSON(),
      type: "inlineMath",
      version: 1,
      value: this.__value,
    } as unknown as SerializedInlineMathNode;
  }

  override createDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "md-inline-math";
    span.textContent = `$${this.__value}$`;
    return span;
  }

  override updateDOM(): boolean {
    return false;
  }

  override isInline(): boolean {
    return true;
  }

  override getTextContent(): string {
    return `$${this.__value}$`;
  }

  getValue(): string {
    return this.__value;
  }

  override decorate(_editor: LexicalEditor): ReactNode {
    return <span className="md-inline-math-wrap">$${this.__value}$</span>;
  }
}

export function $createInlineMathNode(parts: { value: string }, format = 0): InlineMathNode {
  return new InlineMathNode(parts, format);
}

export function $isInlineMathNode(
  node: LexicalNode | null | undefined,
): node is InlineMathNode {
  return node instanceof InlineMathNode;
}

/* ---------- BlockMathNode ($$…$$) ---------- */

export class BlockMathNode extends ElementNode {
  __value: string;
  override __format: number;

  static override getType(): string {
    return "blockMath";
  }

  static override clone(node: BlockMathNode): BlockMathNode {
    return new BlockMathNode({ value: node.__value }, node.__format, node.__key);
  }

  constructor(parts: { value: string }, format = 0, key?: NodeKey) {
    super(key);
    this.__value = parts.value;
    this.__format = format;
  }

  static override importJSON(serialized: SerializedBlockMathNode): BlockMathNode {
    return new BlockMathNode({ value: serialized.value }, serialized.format as unknown as number);
  }

  override exportJSON(): SerializedBlockMathNode {
    return {
      ...super.exportJSON(),
      type: "blockMath",
      version: 1,
      value: this.__value,
      children: [],
      direction: "ltr",
      format: (0 as unknown) as ElementFormatType,
      indent: 0,
    } as unknown as SerializedBlockMathNode;
  }

  override createDOM(): HTMLElement {
    const div = document.createElement("div");
    div.className = "md-block-math";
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
    return `$$\n${this.__value}\n$$`;
  }

  getValue(): string {
    return this.__value;
  }

  decorate(_editor: LexicalEditor): ReactNode {
    return (
      <div className="md-block-math-wrap">
        <pre className="md-block-math-value">$${this.__value}$$</pre>
      </div>
    );
  }
}

export function $createBlockMathNode(parts: { value: string }, format = 0): BlockMathNode {
  return new BlockMathNode(parts, format);
}

export function $isBlockMathNode(
  node: LexicalNode | null | undefined,
): node is BlockMathNode {
  return node instanceof BlockMathNode;
}

/* ---------- Realm plugin: import/export visitors ---------- */

export function mathPlugin() {
  return realmPlugin({
    init(realm) {
      realm.pub(addLexicalNode$, InlineMathNode);
      realm.pub(addLexicalNode$, BlockMathNode);
      realm.pub(addSyntaxExtension$, math());
      realm.pub(addMdastExtension$, mathFromMarkdown());

      /* Import from mdast: inlineMath → InlineMathNode,
       * math → BlockMathNode. */
      realm.pub(addImportVisitor$, {
        testNode: (node: { type: string; value?: string }) =>
          node.type === "inlineMath" || node.type === "math",
        priority: 100,
        visitNode({ mdastNode, lexicalParent, actions }: never) {
          const { mdastNode: node, lexicalParent: parent, actions: act } =
            { mdastNode, lexicalParent, actions } as unknown as {
              mdastNode: InlineMath | Math;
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

          if (node.type === "inlineMath") {
            const value = node.value ?? "";
            const host =
              parent.getType() === "root"
                ? (() => {
                    const p = $createParagraphNode();
                    parent.append(p);
                    return p;
                  })()
                : parent;
            const math = $createInlineMathNode({ value }, format);
            host.append(math);
          } else if (node.type === "math") {
            const value = node.value ?? "";
            const math = $createBlockMathNode({ value }, format);
            parent.append(math);
          }
        },
      } as never);

      /* Export to mdast: InlineMathNode → inlineMath,
       * BlockMathNode → math. */
      realm.pub(addExportVisitor$, {
        testLexicalNode: (node: LexicalNode) =>
          $isInlineMathNode(node) || $isBlockMathNode(node),
        priority: 100,
        visitLexicalNode({ lexicalNode, mdastParent, actions }: never) {
          const act = actions as {
            appendToParent(p: unknown, n: unknown): unknown;
          };
          if ($isInlineMathNode(lexicalNode)) {
            const node = lexicalNode as InlineMathNode;
            const mdast: Record<string, unknown> = {
              type: "inlineMath",
              value: node.getValue(),
            };
            act.appendToParent(mdastParent, mdast);
          } else if ($isBlockMathNode(lexicalNode)) {
            const node = lexicalNode as BlockMathNode;
            const mdast: Record<string, unknown> = {
              type: "math",
              value: node.getValue(),
            };
            act.appendToParent(mdastParent, mdast);
          }
        },
      } as never);

      realm.pub(addToMarkdownExtension$, {
        handlers: {
          inlineMath: (node: { value: string }) => {
            return `$${node.value}$`;
          },
          math: (node: { value: string }) => {
            return `$$\n${node.value}\n$$`;
          },
        },
      } as never);
    },
  })();
}
