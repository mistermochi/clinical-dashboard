// Inline rendering for images referenced from notes.
//
// External images render as-is. Repo images (the private vault) are
// resolved against the asset index (see image-resolve.ts), fetched with
// the user's token from the GitHub Contents API, shown via an object
// URL, and cached as blobs in IndexedDB keyed by path+SHA — never
// hot-linked, never guessed. Anything unresolved is a quiet named
// placeholder. Tapping an image opens it full-screen.

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  fetchVaultImage,
  type GithubConnection,
} from "./github";
import {
  buildAssetIndex,
  imageFilename,
  resolveImageRef,
  type AssetIndex,
  type ImageDimensions,
  type VaultAsset,
} from "./image-resolve";
import { getCachedImage, saveCachedImage } from "./vault-cache";

export interface VaultImageContextValue {
  /** Every image file in the repo, or null until the tree loads. */
  assets: VaultAsset[] | null;
  connection: GithubConnection | null;
  /** Tree load failed with no cached index: placeholders say so. */
  indexUnavailable?: boolean;
}

const VaultImageContext = createContext<VaultImageContextValue>({
  assets: null,
  connection: null,
});

export function useVaultImageContext(): VaultImageContextValue {
  return useContext(VaultImageContext);
}

export function VaultImageProvider({
  value,
  children,
}: {
  value: VaultImageContextValue;
  children: ReactNode;
}) {
  return (
    <VaultImageContext.Provider value={value}>
      {children}
    </VaultImageContext.Provider>
  );
}

/* One asset index per assets array, shared by every image on the page. */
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

/* ---------- repo image loading (memory → IndexedDB → GitHub) ---------- */

const memoryUrls = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();
const MEMORY_URL_CAP = 60;

function rememberUrl(key: string, url: string): string {
  memoryUrls.set(key, url);
  // Drop (but do not revoke) the oldest entries: a displayed <img> may
  // still hold one, and the leak is bounded by images viewed.
  while (memoryUrls.size > MEMORY_URL_CAP) {
    const oldest = memoryUrls.keys().next().value;
    if (oldest === undefined) break;
    memoryUrls.delete(oldest);
  }
  return url;
}

/**
 * Object URL for one repo image. Cached blobs render even while
 * disconnected; a cache miss without a connection rejects with
 * "connect" so the placeholder can say what is needed.
 */
export function loadVaultImageObjectUrl(
  connection: GithubConnection | null,
  asset: VaultAsset,
): Promise<string> {
  const key = `${asset.path}@${asset.sha}`;
  const remembered = memoryUrls.get(key);
  if (remembered) return Promise.resolve(remembered);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = (async (): Promise<string> => {
    const cached = await getCachedImage(asset.path, asset.sha);
    if (cached) return rememberUrl(key, URL.createObjectURL(cached));
    if (!connection) throw new Error("connect");
    const blob = await fetchVaultImage(connection, asset);
    void saveCachedImage(asset.path, asset.sha, blob);
    return rememberUrl(key, URL.createObjectURL(blob));
  })();
  inFlight.set(key, promise);
  promise
    .catch(() => {})
    .finally(() => {
      inFlight.delete(key);
    });
  return promise;
}

/* ---------- presentation ---------- */

function imageIcon(): ReactNode {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-4.5-4.5L6 21" />
    </svg>
  );
}

function dimensionStyle(dimensions: ImageDimensions): CSSProperties {
  const style: CSSProperties = {};
  if (dimensions.width)
    style.width = `min(${dimensions.width}px, 100%)`;
  if (dimensions.height) style.maxHeight = `${dimensions.height}px`;
  return style;
}

/** Alt text worth showing as a caption (not "image.png" boilerplate). */
function captionFor(alt: string, filename: string): string {
  const text = alt.trim();
  if (!text || text === filename) return "";
  if (/^image(\.[a-z0-9]+)?$/i.test(text)) return "";
  return text;
}

function Lightbox({
  src,
  alt,
  caption,
  detail,
  onClose,
}: {
  src: string;
  alt: string;
  caption: string;
  detail?: string;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = previousOverflow;
    };
  }, [onClose]);
  return (
    <div
      className="md-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={alt || caption || "Image"}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        className="md-lightbox-close mt-safe"
        aria-label="Close image"
        onClick={onClose}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
      <div
        className="md-lightbox-scroll"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <img
          className={`md-lightbox-img${zoomed ? " is-zoomed" : ""}`}
          src={src}
          alt={alt}
          onClick={() => setZoomed((prev) => !prev)}
        />
      </div>
      {(caption || detail) && (
        <p className="md-lightbox-caption pb-safe">
          {caption}
          {caption && detail ? " · " : ""}
          {detail && <span className="mono">{detail}</span>}
        </p>
      )}
    </div>
  );
}

function Figure({
  src,
  alt,
  caption,
  detail,
  dimensions,
  onError,
}: {
  src: string;
  alt: string;
  caption: string;
  detail?: string;
  dimensions: ImageDimensions;
  onError?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="md-figure">
      <button
        type="button"
        className="md-img-button"
        aria-label={`View image full screen${caption ? `: ${caption}` : ""}`}
        onClick={() => setOpen(true)}
      >
        <img
          className="md-img"
          src={src}
          alt={alt}
          loading="lazy"
          style={dimensionStyle(dimensions)}
          onError={onError}
        />
      </button>
      {caption && <span className="md-figcaption">{caption}</span>}
      {open && (
        <Lightbox
          src={src}
          alt={alt}
          caption={caption}
          detail={detail}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

function Placeholder({
  text,
  dimensions,
  onRetry,
  reserveSpace = false,
}: {
  text: string;
  dimensions: ImageDimensions;
  onRetry?: () => void;
  /** Loading states reserve the image's box; terminal ones stay compact. */
  reserveSpace?: boolean;
}) {
  const style: CSSProperties = {};
  if (reserveSpace && dimensions.width && dimensions.height) {
    style.aspectRatio = `${dimensions.width} / ${dimensions.height}`;
    style.width = `min(${dimensions.width}px, 100%)`;
  }
  return (
    <span className="md-img-placeholder" style={style} role="img" aria-label={text}>
      {imageIcon()}
      <span>{text}</span>
      {onRetry && (
        <button type="button" className="md-img-retry" onClick={onRetry}>
          Retry
        </button>
      )}
    </span>
  );
}

export function VaultImage({
  src,
  alt,
  repoPath,
  dimensions = {},
}: {
  src: string;
  alt: string;
  repoPath?: string;
  dimensions?: ImageDimensions;
}) {
  const { assets, connection, indexUnavailable } = useContext(VaultImageContext);
  const index = assetIndex(assets);
  const resolution = useMemo(
    () => resolveImageRef(src, repoPath, index),
    [src, repoPath, index],
  );
  const filename = imageFilename(src);
  const caption = captionFor(alt, filename);

  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  const hostRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (visible) return;
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [visible]);

  const repoAsset = resolution.kind === "repo" ? resolution.asset : null;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const assetKey = repoAsset ? `${repoAsset.path}@${repoAsset.sha}` : null;

  useEffect(() => {
    if (!visible || !repoAsset || !assetKey) return;
    let cancelled = false;
    loadVaultImageObjectUrl(connection, repoAsset)
      .then((url) => {
        if (!cancelled) {
          setLoaded({ key: assetKey, url });
          setFailedKey(null);
        }
      })
      .catch(() => {
        if (!cancelled) setFailedKey(assetKey);
      });
    return () => {
      cancelled = true;
    };
    // repoAsset identity follows the index; assetKey is the stable key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, assetKey, connection, attempt]);

  const [externalFailed, setExternalFailed] = useState(false);

  let content: ReactNode;
  if (resolution.kind === "external") {
    content = externalFailed ? (
      <Placeholder
        text={`Could not load image: ${filename || alt || "external image"}`}
        dimensions={dimensions}
      />
    ) : (
      <Figure
        src={resolution.url}
        alt={alt}
        caption={caption}
        dimensions={dimensions}
        onError={() => setExternalFailed(true)}
      />
    );
  } else if (resolution.kind === "missing") {
    content = (
      <Placeholder
        text={`Image not found in vault: ${resolution.filename}`}
        dimensions={dimensions}
      />
    );
  } else if (resolution.kind === "pending") {
    content = (
      <Placeholder
        text={
          connection
            ? indexUnavailable
              ? `Image: ${resolution.filename} — vault index unavailable`
              : `Loading image: ${resolution.filename}`
            : `Image: ${resolution.filename} — connect GitHub to view`
        }
        dimensions={dimensions}
        reserveSpace={Boolean(connection) && !indexUnavailable}
      />
    );
  } else if (loaded && loaded.key === assetKey) {
    content = (
      <Figure
        src={loaded.url}
        alt={alt}
        caption={caption}
        detail={resolution.asset.path}
        dimensions={dimensions}
      />
    );
  } else if (failedKey === assetKey) {
    content = connection ? (
      <Placeholder
        text={`Could not load image: ${filename}`}
        dimensions={dimensions}
        onRetry={() => {
          setFailedKey(null);
          setAttempt((prev) => prev + 1);
        }}
      />
    ) : (
      <Placeholder
        text={`Image: ${filename} — connect GitHub to view`}
        dimensions={dimensions}
      />
    );
  } else {
    content = (
      <Placeholder
        text={`Loading image: ${filename}`}
        dimensions={dimensions}
        reserveSpace
      />
    );
  }

  return (
    <span ref={hostRef} className="md-img-host">
      {content}
    </span>
  );
}
