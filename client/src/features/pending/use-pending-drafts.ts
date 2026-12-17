/* Editor drafts for the Pending tray count/list. Drafts live in
 * IndexedDB (draft-store); this hook re-reads them on mount, when
 * the app regains focus, and whenever `refreshKey` changes (editor
 * closed, tray opened), so the status-pill count stays honest
 * without polling. */
import {
  type EditorDraft,
  deleteDraft,
  listDrafts,
} from "../editor/draft-store";
import { useCallback, useEffect, useState } from "react";

export function usePendingDrafts(refreshKey: string) {
  const [drafts, setDrafts] = useState<EditorDraft[]>([]);

  const refresh = useCallback(async () => {
    try {
      setDrafts(await listDrafts());
    } catch {
      // Draft store unavailable: tray simply shows no drafts group;
      // the editor itself names store failures when it matters.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const discard = useCallback(
    async (path: string) => {
      await deleteDraft(path);
      await refresh();
    },
    [refresh],
  );

  return { drafts, refresh, discard };
}
