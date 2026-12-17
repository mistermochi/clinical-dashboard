/* Live-preview decorations (editor Phase 5): CodeMirror layer over
 * the pure scanner in live-preview-model.ts. Decorations only —
 * the document text is never altered, so open→save stays
 * byte-identical with live preview on. Rebuilt for the visible
 * viewport on doc/selection/viewport/config change; notes are small
 * (<=244 lines) so this stays well inside a frame. */
import { type GithubConnection } from "../../github";
import {
  buildAssetIndex,
  imageFilename,
  resolveImageRef,
  type AssetIndex,
  type VaultAsset,
} from "../../image-resolve";
import { loadVaultImageObjectUrl } from "../../vault-image";
import {
  parseCellInline,
  scanLivePreview,
  type LpInlineNode,
  type LpTable,
} from "./live-preview-model";
import {
  Facet,
  Prec,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
} from "@codemirror/view";

export interface LivePreviewConfig {
  resolvedNames: ReadonlySet<string>;
  assets: VaultAsset[] | null;
  connection: GithubConnection | null;
  repoPath: string;
  /** filename -> object URL for not-yet-committed images. */
  pendingUrls: ReadonlyMap<string, string>;
}

const EMPTY_CONFIG: LivePreviewConfig = {
  resolvedNames: new Set(),
  assets: null,
  connection: null,
  repoPath: "",
  pendingUrls: new Map(),
};

export const livePreviewConfig = Facet.define<
  LivePreviewConfig,
  LivePreviewConfig
>({
  combine: (values) => values[0] ?? EMPTY_CONFIG,
});

const indexCache = new WeakMap<VaultAsset[], AssetIndex>();
function assetIndex(assets: VaultAsset[] | null): AssetIndex | null {
  if (!assets) return null;
  let index = indexCache.get(assets);
  if (!index) {
    index = buildAssetIndex(assets);
    indexCache.set(assets, index);
  }
  return index;
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly charPos: number,
  ) {
    super();
  }
  override eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked;
  }
  override updateDOM(dom: HTMLElement): boolean {
    dom.dataset.charPos = String(this.charPos);
    dom.classList.toggle("is-checked", this.checked);
    dom.setAttribute(
      "aria-label",
      this.checked ? "Mark not done" : "Mark done",
    );
    dom.setAttribute("aria-checked", String(this.checked));
    return true;
  }
  override toDOM(view: EditorView): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `lp-checkbox${this.checked ? " is-checked" : ""}`;
    button.dataset.charPos = String(this.charPos);
    button.setAttribute("role", "checkbox");
    button.setAttribute("aria-checked", String(this.checked));
    button.setAttribute(
      "aria-label",
      this.checked ? "Mark not done" : "Mark done",
    );
    button.innerHTML =
      '<span class="lp-checkbox-box"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg></span>';
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const pos = Number(button.dataset.charPos);
      if (!Number.isFinite(pos) || pos < 0 || pos >= view.state.doc.length)
        return;
      const current = view.state.doc.sliceString(pos, pos + 1);
      if (current !== " " && current.toLowerCase() !== "x") return;
      view.dispatch({
        changes: {
          from: pos,
          to: pos + 1,
          insert: current === " " ? "x" : " ",
        },
      });
    });
    return button;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly width: number | undefined,
    readonly config: LivePreviewConfig,
  ) {
    super();
  }
  private pendingUrl(): string | undefined {
    return (
      this.config.pendingUrls.get(this.src) ??
      this.config.pendingUrls.get(imageFilename(this.src))
    );
  }
  override eq(other: ImageWidget): boolean {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.width === this.width &&
      other.pendingUrl() === this.pendingUrl() &&
      other.config.assets === this.config.assets &&
      other.config.connection === this.config.connection
    );
  }
  override get estimatedHeight(): number {
    return 200;
  }
  override toDOM(): HTMLElement {
    const host = document.createElement("span");
    host.className = "lp-image";
    const filename = imageFilename(this.src);
    const showImage = (url: string) => {
      const img = document.createElement("img");
      img.src = url;
      img.alt = this.alt || filename;
      img.loading = "lazy";
      if (this.width) img.style.width = `min(${this.width}px, 100%)`;
      host.replaceChildren(img);
    };
    const showPlaceholder = (text: string) => {
      const span = document.createElement("span");
      span.className = "lp-image-placeholder";
      span.textContent = text;
      host.replaceChildren(span);
    };
    const pending = this.pendingUrl();
    if (pending) {
      showImage(pending);
      return host;
    }
    const resolution = resolveImageRef(
      this.src,
      this.config.repoPath,
      assetIndex(this.config.assets),
    );
    if (resolution.kind === "external") {
      showImage(resolution.url);
    } else if (resolution.kind === "missing") {
      showPlaceholder(`Image not found in vault: ${resolution.filename}`);
    } else if (resolution.kind === "pending") {
      showPlaceholder(
        this.config.connection
          ? `Loading image: ${resolution.filename}`
          : `Image: ${resolution.filename} — connect GitHub to view`,
      );
    } else {
      showPlaceholder(`Loading image: ${filename}`);
      loadVaultImageObjectUrl(this.config.connection, resolution.asset)
        .then(showImage)
        .catch(() =>
          showPlaceholder(
            this.config.connection
              ? `Could not load image: ${filename}`
              : `Image: ${filename} — connect GitHub to view`,
          ),
        );
    }
    return host;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class BlockRefWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }
  override toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "lp-blockref";
    span.textContent = "block ref";
    return span;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }
  override toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "lp-hr";
    span.setAttribute("aria-hidden", "true");
    return span;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** DOM for one parsed table-cell inline node tree. Text goes through
 * textContent only; links/wikilinks are inert chips here — tapping
 * the cell reveals the source instead of navigating away mid-edit. */
function cellInlineDom(
  nodes: LpInlineNode[],
  parent: HTMLElement,
): void {
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        parent.appendChild(document.createTextNode(node.text));
        break;
      case "br":
        parent.appendChild(document.createElement("br"));
        break;
      case "code":
      case "math": {
        const el = document.createElement("code");
        el.className =
          node.type === "code" ? "lp-code-inline" : "lp-code-inline lp-math";
        el.textContent = node.text;
        parent.appendChild(el);
        break;
      }
      case "wiki": {
        const el = document.createElement("span");
        el.className = node.resolved ? "lp-wiki" : "lp-wiki lp-wiki-broken";
        el.textContent = node.label;
        parent.appendChild(el);
        break;
      }
      case "tag": {
        const el = document.createElement("span");
        el.className = "lp-tag";
        el.textContent = node.text;
        parent.appendChild(el);
        break;
      }
      case "footnote": {
        const el = document.createElement("sup");
        el.className = "lp-footnote";
        el.textContent = node.text;
        parent.appendChild(el);
        break;
      }
      case "link": {
        const el = document.createElement("span");
        el.className = "lp-link";
        el.title = node.href;
        cellInlineDom(node.children, el);
        parent.appendChild(el);
        break;
      }
      case "strong":
      case "em":
      case "strike":
      case "highlight": {
        const el = document.createElement(
          node.type === "strong"
            ? "strong"
            : node.type === "em"
              ? "em"
              : node.type === "strike"
                ? "s"
                : "mark",
        );
        el.className =
          node.type === "highlight" ? "lp-highlight" : `lp-${node.type}`;
        cellInlineDom(node.children, el);
        parent.appendChild(el);
        break;
      }
      case "element": {
        const el = document.createElement(node.tag);
        cellInlineDom(node.children, el);
        parent.appendChild(el);
        break;
      }
    }
  }
}

/**
 * Rendered table replacing its source lines (block decoration, so it
 * lives in a StateField below — view plugins may not change layout).
 * Tap/click reveals the source with the cursor at the tapped cell;
 * a touch swipe still scrolls a wide table sideways.
 */
class TableWidget extends WidgetType {
  private readonly signature: string;
  constructor(
    readonly table: LpTable,
    readonly from: number,
    readonly resolvedNames: ReadonlySet<string>,
  ) {
    super();
    this.signature = JSON.stringify(table);
  }
  override eq(other: TableWidget): boolean {
    return (
      other.signature === this.signature &&
      other.from === this.from &&
      other.resolvedNames === this.resolvedNames
    );
  }
  override get estimatedHeight(): number {
    return Math.min(44 * (this.table.rows.length + 1) + 18, 660);
  }
  override toDOM(view: EditorView): HTMLElement {
    const host = document.createElement("div");
    host.className = "lp-table-host";
    const indentPx =
      Math.min(this.table.indentCols, 12) * 7 +
      (this.table.listMarker ? 18 : 0);
    if (indentPx) host.style.paddingLeft = `${indentPx}px`;
    const wrap = document.createElement("div");
    wrap.className = "lp-table-wrap";
    wrap.title = "Tap to edit table";
    const table = document.createElement("table");
    table.className = "lp-table";
    const buildRow = (
      cells: LpTable["header"],
      tag: "th" | "td",
    ): HTMLTableRowElement => {
      const tr = document.createElement("tr");
      cells.forEach((cell, ci) => {
        const el = document.createElement(tag);
        el.dataset.pos = String(cell.from);
        const align = this.table.aligns[ci];
        if (align) el.style.textAlign = align;
        cellInlineDom(parseCellInline(cell.text, this.resolvedNames), el);
        tr.appendChild(el);
      });
      return tr;
    };
    const thead = document.createElement("thead");
    thead.appendChild(buildRow(this.table.header, "th"));
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    for (const row of this.table.rows) tbody.appendChild(buildRow(row, "td"));
    table.appendChild(tbody);
    wrap.appendChild(table);
    host.appendChild(wrap);

    const reveal = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      const cell = target?.closest?.("[data-pos]") as HTMLElement | null;
      const pos = cell ? Number(cell.dataset.pos) : this.from;
      // The compatibility mouse events that follow would land on the
      // revealed source at the same screen point and move the cursor
      // off the tapped cell; swallow the first ones at this spot.
      const swallow = (e: MouseEvent) => {
        if (
          Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) <
          24
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
      };
      for (const type of ["mousedown", "mouseup", "click"] as const)
        document.addEventListener(type, swallow, true);
      window.setTimeout(() => {
        for (const type of ["mousedown", "mouseup", "click"] as const)
          document.removeEventListener(type, swallow, true);
      }, 400);
      view.dispatch({
        selection: {
          anchor: Math.max(
            0,
            Math.min(Number.isFinite(pos) ? pos : this.from, view.state.doc.length),
          ),
        },
        scrollIntoView: true,
      });
      view.focus();
    };
    // Mouse: reveal on press, before CodeMirror can place the cursor
    // (and remove this widget) itself. Touch/pen: reveal only on a
    // tap, so a sideways swipe scrolls the table instead.
    let down: { x: number; y: number; at: number; scroll: number } | null =
      null;
    host.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse") {
        event.preventDefault();
        reveal(event);
      } else {
        down = {
          x: event.clientX,
          y: event.clientY,
          at: Date.now(),
          scroll: wrap.scrollLeft,
        };
      }
    });
    host.addEventListener("pointerup", (event) => {
      if (event.pointerType === "mouse" || !down) return;
      const tap =
        Math.hypot(event.clientX - down.x, event.clientY - down.y) < 12 &&
        Date.now() - down.at < 600 &&
        wrap.scrollLeft === down.scroll;
      down = null;
      if (tap) {
        event.preventDefault();
        reveal(event);
      }
    });
    host.addEventListener("pointercancel", () => {
      down = null;
    });
    return host;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

function cursorLinesOf(state: EditorState): Set<number> {
  const doc = state.doc;
  const cursorLines = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = doc.lineAt(range.from).number - 1;
    const last = doc.lineAt(range.to).number - 1;
    for (let n = first; n <= last; n++) cursorLines.add(n);
  }
  return cursorLines;
}

function buildTableDecorations(state: EditorState): DecorationSet {
  const config = state.facet(livePreviewConfig);
  const specs = scanLivePreview(state.doc.toString(), {
    cursorLines: cursorLinesOf(state),
    resolvedNames: config.resolvedNames,
  });
  const ranges = specs
    .filter((spec) => spec.kind === "table")
    .map((spec) =>
      Decoration.replace({
        widget: new TableWidget(spec.table, spec.from, config.resolvedNames),
        block: true,
      }).range(spec.from, spec.to),
    );
  return Decoration.set(ranges, true);
}

/** Block decorations must come from a state field, not a view
 * plugin. Rebuilt when the doc, selection or config changes — notes
 * are small, and only tables are scanned for here. */
const tableField = StateField.define<DecorationSet>({
  create: (state) => buildTableDecorations(state),
  update: (value, tr) => {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.state.facet(livePreviewConfig) !==
        tr.startState.facet(livePreviewConfig)
    )
      return buildTableDecorations(tr.state);
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Arrow keys step into a rendered table (revealing its source)
 * instead of jumping over the block widget. */
function arrowIntoTable(
  view: EditorView,
  direction: "up" | "down" | "left" | "right",
): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const doc = view.state.doc;
  const head = sel.head;
  const line = doc.lineAt(head);
  const config = view.state.facet(livePreviewConfig);
  const tables = scanLivePreview(doc.toString(), {
    cursorLines: new Set(),
    resolvedNames: config.resolvedNames,
  }).filter((spec) => spec.kind === "table");
  for (const spec of tables) {
    if (spec.kind !== "table") continue;
    let target: number | null = null;
    if (direction === "down" && spec.from === line.to + 1) {
      const header = doc.lineAt(spec.from);
      target = Math.min(spec.from + (head - line.from), header.to);
    } else if (direction === "up" && spec.to === line.from - 1) {
      const last = doc.lineAt(spec.to);
      target = Math.min(last.from + (head - line.from), last.to);
    } else if (direction === "right" && head === spec.from - 1) {
      target = spec.from;
    } else if (direction === "left" && head === spec.to + 1) {
      target = spec.to;
    }
    if (target !== null) {
      view.dispatch({ selection: { anchor: target }, scrollIntoView: true });
      return true;
    }
  }
  return false;
}

function buildDecorations(view: EditorView): DecorationSet {
  const config = view.state.facet(livePreviewConfig);
  const doc = view.state.doc;
  // Table specs are block decorations: tableField owns them.
  const specs = scanLivePreview(doc.toString(), {
    cursorLines: cursorLinesOf(view.state),
    resolvedNames: config.resolvedNames,
    ranges: view.visibleRanges,
  }).filter((spec) => spec.kind !== "table");
  const ranges = specs.map((spec) => {
    switch (spec.kind) {
      case "hide":
        return Decoration.replace({}).range(spec.from, spec.to);
      case "mark":
        return Decoration.mark({ class: spec.className }).range(
          spec.from,
          spec.to,
        );
      case "line":
        return Decoration.line({ class: spec.className }).range(spec.from);
      case "checkbox":
        return Decoration.replace({
          widget: new CheckboxWidget(spec.checked, spec.charPos),
        }).range(spec.from, spec.to);
      case "image":
        return Decoration.replace({
          widget: new ImageWidget(spec.src, spec.alt, spec.width, config),
        }).range(spec.from, spec.to);
      case "blockref":
        return Decoration.replace({ widget: new BlockRefWidget() }).range(
          spec.from,
          spec.to,
        );
      case "hr":
        return Decoration.replace({ widget: new HrWidget() }).range(
          spec.from,
          spec.to,
        );
    }
  });
  return Decoration.set(ranges, true);
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private config: LivePreviewConfig;
    constructor(view: EditorView) {
      this.config = view.state.facet(livePreviewConfig);
      this.decorations = buildDecorations(view);
    }
    update(update: ViewUpdate) {
      const config = update.state.facet(livePreviewConfig);
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        config !== this.config
      ) {
        this.config = config;
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export function livePreviewExtension(): Extension {
  return [
    tableField,
    livePreviewPlugin,
    Prec.highest(
      keymap.of([
        { key: "ArrowDown", run: (view) => arrowIntoTable(view, "down") },
        { key: "ArrowUp", run: (view) => arrowIntoTable(view, "up") },
        { key: "ArrowRight", run: (view) => arrowIntoTable(view, "right") },
        { key: "ArrowLeft", run: (view) => arrowIntoTable(view, "left") },
      ]),
    ),
  ];
}
