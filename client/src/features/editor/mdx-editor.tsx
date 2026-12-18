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
  codeMirrorPlugin,
  markdownShortcutPlugin,
  frontmatterPlugin,
  diffSourcePlugin,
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
  DiffSourceToggleWrapper,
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
          codeBlockPlugin({ defaultCodeBlockLanguage: "" }),
          codeMirrorPlugin({ codeBlockLanguages: { "": "Plain text" } }),
          markdownShortcutPlugin(),
          frontmatterPlugin(),
          searchPlugin(),
          diffSourcePlugin({ viewMode: "rich-text" }),
          toolbarPlugin({
            toolbarContents: () => (
              <DiffSourceToggleWrapper>
                <UndoRedo />
                <BoldItalicUnderlineToggles />
                <BlockTypeSelect />
                <ListsToggle />
                <CreateLink />
                <InsertTable />
                <InsertImage />
              </DiffSourceToggleWrapper>
            ),
          }),
        ]}
      />
    </div>
  );
}
