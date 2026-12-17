/* Image insert pipeline (editor Phase 5).
 *
 * Picker/camera file -> decode (EXIF orientation honoured by
 * createImageBitmap) -> downscale to <=2400px -> JPEG q0.85 for
 * photos, PNG preserved for transparency and screenshots (Kwan:
 * whichever is most GitHub-friendly) -> assets/<slug>-<timestamp>-
 * <hash8>.<ext>, embedded as ![[filename]] and uploaded in the same
 * atomic commit as the note. Re-encoding strips EXIF. HEIC that the
 * browser cannot decode is named, never uploaded unreadable.
 * Canvas/bitmap are injectable so the decision logic unit-tests
 * without a browser. */

import { bytesToBase64 } from "../../base64";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_EDGE = 2400;

export interface ProcessedImage {
  filename: string;
  path: string;
  mime: string;
  blob: Blob;
  width: number;
  height: number;
}

export interface BitmapLike {
  width: number;
  height: number;
  close?: () => void;
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext: (kind: "2d") => {
    fillStyle: string;
    fillRect: (x: number, y: number, w: number, h: number) => void;
    drawImage: (image: BitmapLike, x: number, y: number, w: number, h: number) => void;
    getImageData: (
      x: number,
      y: number,
      w: number,
      h: number,
    ) => { data: Uint8ClampedArray };
  } | null;
  toBlob: (
    callback: (blob: Blob | null) => void,
    type: string,
    quality?: number,
  ) => void;
}

export interface ImagePipelineDeps {
  decode?: (file: Blob) => Promise<BitmapLike>;
  createCanvas?: (width: number, height: number) => CanvasLike;
  now?: () => Date;
}

export function scaledDimensions(
  width: number,
  height: number,
  maxEdge: number = MAX_IMAGE_EDGE,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest === 0) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export type ImageFormat = "jpeg" | "png" | "passthrough";

/**
 * JPEG for photos; PNG when the image has transparency or arrived as
 * PNG (screenshots/diagrams, where JPEG artefacts hurt text); GIF and
 * SVG pass through untouched (animation / vector) within the cap.
 */
export function chooseFormat(input: {
  sourceType: string;
  hasAlpha: boolean;
}): ImageFormat {
  const type = input.sourceType.toLowerCase();
  if (type === "image/gif" || type === "image/svg+xml") return "passthrough";
  if (input.hasAlpha || type === "image/png") return "png";
  return "jpeg";
}

export function isHeic(file: { type: string; name?: string }): boolean {
  return (
    /image\/hei[cf]/i.test(file.type) ||
    /\.(heic|heif)$/i.test(file.name ?? "")
  );
}

export function imageFilename(
  slug: string,
  date: Date,
  hash: string,
  ext: string,
): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const safeSlug = slug.replace(/[^a-z0-9-]+/gi, "-").replace(/^-+|-+$/g, "") || "note";
  return `${safeSlug}-${stamp}-${hash}.${ext}`;
}

/** First 8 hex of SHA-256 (FNV-1a fallback where subtle is absent). */
export async function hash8(bytes: Uint8Array): Promise<string> {
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      bytes as BufferSource,
    );
    return [...new Uint8Array(digest)]
      .slice(0, 4)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    let hash = 0x811c9dc5;
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }
}

async function defaultDecode(file: Blob): Promise<BitmapLike> {
  if (typeof createImageBitmap === "undefined")
    throw new Error("image decoding is not available in this browser");
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return createImageBitmap(file);
  }
}

function defaultCanvas(width: number, height: number): CanvasLike {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas as unknown as CanvasLike;
}

function canvasBlob(
  canvas: CanvasLike,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("the image could not be encoded")),
      type,
      quality,
    );
  });
}

function detectAlpha(
  ctx: NonNullable<ReturnType<CanvasLike["getContext"]>>,
  width: number,
  height: number,
): boolean {
  try {
    const { data } = ctx.getImageData(0, 0, width, height);
    for (let i = 3; i < data.length; i += 4 * 16)
      if ((data[i] ?? 255) < 255) return true;
    return false;
  } catch {
    return false;
  }
}

async function encodeAt(
  bitmap: BitmapLike,
  maxEdge: number,
  format: "jpeg" | "png",
  quality: number,
  createCanvas: (w: number, h: number) => CanvasLike,
): Promise<{ blob: Blob; width: number; height: number; hasAlpha: boolean }> {
  const { width, height } = scaledDimensions(bitmap.width, bitmap.height, maxEdge);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("the image could not be processed on this device");
  if (format === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  const hasAlpha = format === "png" ? detectAlpha(ctx, width, height) : false;
  const blob = await canvasBlob(
    canvas,
    format === "jpeg" ? "image/jpeg" : "image/png",
    format === "jpeg" ? quality : undefined,
  );
  return { blob, width, height, hasAlpha };
}

export async function processImageFile(
  file: File,
  slug: string,
  deps: ImagePipelineDeps = {},
): Promise<ProcessedImage> {
  const now = deps.now?.() ?? new Date();
  const name = file.name || "image";

  if (chooseFormat({ sourceType: file.type, hasAlpha: false }) === "passthrough") {
    if (file.size > MAX_IMAGE_BYTES)
      throw new Error(
        `${name} is over 10 MB — shrink it before adding. Nothing was inserted.`,
      );
    const ext = file.type === "image/svg+xml" ? "svg" : "gif";
    const hash = await hash8(new Uint8Array(await file.arrayBuffer()));
    const filename = imageFilename(slug, now, hash, ext);
    return {
      filename,
      path: `assets/${filename}`,
      mime: file.type,
      blob: file,
      width: 0,
      height: 0,
    };
  }

  const decode = deps.decode ?? defaultDecode;
  const createCanvas = deps.createCanvas ?? defaultCanvas;
  let bitmap: BitmapLike;
  try {
    bitmap = await decode(file);
  } catch {
    if (isHeic(file))
      throw new Error(
        `${name} is a HEIC photo this browser cannot read — export or share it as JPEG, then add it again. Nothing was inserted.`,
      );
    throw new Error(
      `${name} could not be read as an image. Nothing was inserted.`,
    );
  }

  try {
    // Probe alpha on a PNG encode only when the source might have it;
    // photos go straight to JPEG.
    const mightHaveAlpha = /png|webp|avif/i.test(file.type);
    // Sources that can carry transparency encode as PNG first so alpha
    // is detected on the real pixels; opaque results become JPEG
    // unless the source was PNG (screenshot/diagram: keep PNG).
    let format: "jpeg" | "png" =
      mightHaveAlpha ||
      chooseFormat({ sourceType: file.type, hasAlpha: false }) === "png"
        ? "png"
        : "jpeg";
    let encoded = await encodeAt(bitmap, MAX_IMAGE_EDGE, format, 0.85, createCanvas);
    if (
      format === "png" &&
      !encoded.hasAlpha &&
      file.type.toLowerCase() !== "image/png"
    ) {
      format = "jpeg";
      encoded = await encodeAt(bitmap, MAX_IMAGE_EDGE, format, 0.85, createCanvas);
    }
    // Over the cap: PNG without transparency becomes JPEG; then
    // smaller + lower quality. Still over: named, nothing inserted.
    if (encoded.blob.size > MAX_IMAGE_BYTES && format === "png" && !encoded.hasAlpha) {
      format = "jpeg";
      encoded = await encodeAt(bitmap, MAX_IMAGE_EDGE, format, 0.85, createCanvas);
    }
    if (encoded.blob.size > MAX_IMAGE_BYTES)
      encoded = await encodeAt(bitmap, 1600, format, 0.7, createCanvas);
    if (encoded.blob.size > MAX_IMAGE_BYTES)
      throw new Error(
        `${name} is still over 10 MB after compression — crop or shrink it first. Nothing was inserted.`,
      );

    const ext = format === "jpeg" ? "jpg" : "png";
    const hash = await hash8(
      new Uint8Array(await encoded.blob.arrayBuffer()),
    );
    const filename = imageFilename(slug, now, hash, ext);
    return {
      filename,
      path: `assets/${filename}`,
      mime: format === "jpeg" ? "image/jpeg" : "image/png",
      blob: encoded.blob,
      width: encoded.width,
      height: encoded.height,
    };
  } finally {
    bitmap.close?.();
  }
}

/** Pending images the current text actually references (by filename). */
export function referencedPending<T extends { filename: string }>(
  text: string,
  pending: readonly T[],
): T[] {
  return pending.filter((image) => text.includes(image.filename));
}

/**
 * Remove every embed/reference to a pending image from the text,
 * plus the now-blank line it sat on. Other content is untouched.
 */
export function removeEmbedReference(text: string, filename: string): string {
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`!\\[\\[[^\\]]*${escaped}[^\\]]*\\]\\]`, "g"),
    new RegExp(`!\\[[^\\]]*\\]\\([^)]*${escaped}[^)]*\\)`, "g"),
  ];
  let next = text;
  for (const pattern of patterns) {
    const source = pattern.source;
    // Embed alone on its line: take one surrounding blank separator
    // with it, so removal leaves exactly one blank line behind.
    next = next.replace(
      new RegExp(`\\n[ \\t]*\\n[ \\t]*(?:${source})[ \\t]*\\n`, "g"),
      "\n",
    );
    next = next.replace(
      new RegExp(`\\n[ \\t]*(?:${source})[ \\t]*(?=\\n)`, "g"),
      "",
    );
    next = next.replace(
      new RegExp(`^(?:${source})[ \\t]*\\n`, "g"),
      "",
    );
    next = next.replace(pattern, "");
  }
  return next;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}
