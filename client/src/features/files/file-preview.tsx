import { useEffect, useState } from "react";
import { REPO } from "../../app/helpers";
import { fetchVaultImage, type RepoFile } from "../../github/vault";
import type { GithubConnection } from "../../github/base";

import { IconExt } from "../../ui/icons";
import { Sheet } from "../../ui/primitives";
import { getCachedImage, saveCachedImage } from "../../vault-cache";
import { displayName, fileKind, formatSize } from "./tree";

export function FilePreview({
  file,
  github,
  onClose,
}: {
  file: RepoFile;
  github: GithubConnection | null;
  onClose: () => void;
}) {
  const isImage = fileKind(file.path) === "image";
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      try {
        let blob = file.sha ? await getCachedImage(file.path, file.sha) : null;
        if (!blob) {
          if (!github) {
            setError("Connect GitHub to load this image.");
            return;
          }
          blob = await fetchVaultImage(github, {
            path: file.path,
            sha: file.sha,
            size: file.size,
          });
          if (file.sha) void saveCachedImage(file.path, file.sha, blob);
        }
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch (e) {
        if (!cancelled)
          setError(
            e instanceof Error ? e.message : "Could not load this image.",
          );
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, github, isImage]);

  return (
    <Sheet label={displayName(file.path)} title={displayName(file.path)} onClose={onClose}>
      <p className="files-menu-path mono">{file.path}</p>
      {isImage &&
        (url ? (
          <img
            className="files-preview-img"
            src={url}
            alt={displayName(file.path)}
          />
        ) : (
          <p className="files-preview-state" role={error ? "alert" : "status"}>
            {error ?? "Loading image…"}
          </p>
        ))}
      <p className="files-preview-meta">
        {formatSize(file.size)}
        {file.path.includes(".")
          ? ` · ${file.path.split(".").pop()?.toUpperCase()}`
          : ""}
      </p>
      <div className="files-menu">
        <a
          className="files-menu-item"
          href={REPO + file.path.split("/").map(encodeURIComponent).join("/")}
          target="_blank"
          rel="noopener"
        >
          Open in GitHub {IconExt}
        </a>
      </div>
    </Sheet>
  );
}
