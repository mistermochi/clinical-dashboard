/* MDXEditor prototype (toggle, CodeMirror remains default).
 * suppressHtmlProcessing + html-as-text visitor so clinical
 * thresholds (<5, <=) parse as text; reconcile on every change so
 * untouched blocks keep original source byte-for-byte. */
import {
  MDXEditor,
  headingsPlugin,
  listsPlugin,
  quotePlugin,
  thematicBreakPlugin,
  linkPlugin,
  imagePlugin,
  tablePlugin,
  codeBlockPlugin,
  markdownShortcutPlugin,
  searchPlugin,
  realmPlugin,
  addImportVisitor$,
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
import { $createParagraphNode, $createTextNode } from "lexical";
import { useRef } from "react";
import { reconcileMarkdown } from "./reconcile";
import { type PendingImage } from "./draft-store";
import { processImageFile } from "./image-pipeline";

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
 * code blocks parsing/editing; syntax highlighting lives in the source
 * editor. */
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

export default function MdxEditor(props: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  autoFocus?: boolean;
  variant: "page" | "sheet";
  notes?: readonly { title: string; aliases: readonly string[]; body?: string }[];
  repoPath?: string;
  noteSlug?: string;
  pendingImages?: readonly PendingImage[];
  onAddPendingImages?: (images: PendingImage[]) => void;
  onCursorChange?: (offset: number) => void;
}) {
  const ref = useRef<MDXEditorMethods>(null);
  const originalRef = useRef(props.value);

  return (
    <div className="mdx-editor" aria-label={props.ariaLabel}>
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
        onChange={(serialised) => {
          props.onChange(reconcileMarkdown(originalRef.current, serialised));
        }}
        plugins={[
          htmlAsTextPlugin(),
          headingsPlugin(),
          listsPlugin(),
          quotePlugin(),
          thematicBreakPlugin(),
          linkPlugin(),
          imagePlugin({
            imageUploadHandler: async (file) => {
              const image = await processImageFile(file, props.noteSlug || "note");
              props.onAddPendingImages?.([{ ...image, addedAt: Date.now() }]);
              return image.filename;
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
        ]}
      />
    </div>
  );
}
