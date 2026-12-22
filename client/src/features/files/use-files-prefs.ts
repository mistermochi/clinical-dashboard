import { useEffect, useState } from "react";
import { STORAGE_KEYS, storageGet, storageGetJson, storageSet } from "../../storage";

/** Persisted UI preferences for the Files tree view. */
export function useFilesPrefs() {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(storageGetJson<string[]>(STORAGE_KEYS.filesExpanded, ["clinical"])),
  );
  const [pins, setPins] = useState<string[]>(() =>
    storageGetJson(STORAGE_KEYS.filesPins, []),
  );
  const [recent, setRecent] = useState<string[]>(() =>
    storageGetJson(STORAGE_KEYS.filesRecent, []),
  );
  const [ascending, setAscending] = useState(
    () => storageGet(STORAGE_KEYS.filesSort) !== "desc",
  );
  const [foldersFirst, setFoldersFirst] = useState(
    () => storageGet(STORAGE_KEYS.filesFoldersFirst) !== "0",
  );
  const [sections, setSections] = useState<{ pinned: boolean; recent: boolean }>(
    () => storageGetJson(STORAGE_KEYS.filesSections, { pinned: true, recent: true }),
  );

  useEffect(
    () => storageSet(STORAGE_KEYS.filesExpanded, JSON.stringify([...expanded])),
    [expanded],
  );
  useEffect(() => storageSet(STORAGE_KEYS.filesPins, JSON.stringify(pins)), [pins]);
  useEffect(() => storageSet(STORAGE_KEYS.filesRecent, JSON.stringify(recent)), [recent]);
  useEffect(() => storageSet(STORAGE_KEYS.filesSort, ascending ? "asc" : "desc"), [ascending]);
  useEffect(
    () => storageSet(STORAGE_KEYS.filesFoldersFirst, foldersFirst ? "1" : "0"),
    [foldersFirst],
  );
  useEffect(
    () => storageSet(STORAGE_KEYS.filesSections, JSON.stringify(sections)),
    [sections],
  );

  return {
    expanded,
    setExpanded,
    pins,
    setPins,
    recent,
    setRecent,
    ascending,
    setAscending,
    foldersFirst,
    setFoldersFirst,
    sections,
    setSections,
  };
}
