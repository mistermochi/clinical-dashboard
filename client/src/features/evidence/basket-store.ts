/* Citation basket store (on-device, across searches/notes), split
 * from basket.tsx so the shell's pending count and the note page can
 * read the basket without pulling the evidence engine and basket
 * panel into the initial execution graph. Storage key, event name
 * and item format are unchanged; basket.tsx re-exports these. */
import { storageGet, storageSet } from "../../storage";
import type { EvidenceItem } from "../../evidence/types";

import { useCallback, useEffect, useState } from "react";

export const BASKET_KEY = "clinical-notes.citation-basket.v1";
export const BASKET_EVENT = "clinical-notes:basket-changed";
let basketCache: EvidenceItem[] | null = null;

export function loadBasket(): EvidenceItem[] {
  if (basketCache) return basketCache;
  try {
    const raw = storageGet(BASKET_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    basketCache = Array.isArray(parsed)
      ? parsed.filter(
          (i): i is EvidenceItem =>
            Boolean(i) &&
            typeof (i as EvidenceItem).key === "string" &&
            typeof (i as EvidenceItem).title === "string" &&
            typeof (i as EvidenceItem).url === "string",
        )
      : [];
  } catch {
    basketCache = [];
  }
  return basketCache;
}

export function saveBasket(items: EvidenceItem[]) {
  basketCache = items;
  try {
    storageSet(BASKET_KEY, JSON.stringify(items));
  } catch {
    // Storage full/unavailable: basket still works this session.
  }
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(BASKET_EVENT));
}

export function useBasket() {
  const [items, setItems] = useState<EvidenceItem[]>(() => loadBasket());
  useEffect(() => {
    const sync = () => {
      basketCache = null;
      setItems(loadBasket());
    };
    window.addEventListener(BASKET_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(BASKET_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const toggle = useCallback((item: EvidenceItem) => {
    const current = loadBasket();
    if (current.some((i) => i.key === item.key)) {
      saveBasket(current.filter((i) => i.key !== item.key));
    } else {
      // Trimmed copy: citation fields kept, abstract capped, nested
      // version groups dropped so localStorage stays small.
      saveBasket([
        ...current,
        { ...item, abstract: item.abstract.slice(0, 800), versions: undefined },
      ]);
    }
  }, []);
  const remove = useCallback((key: string) => {
    saveBasket(loadBasket().filter((i) => i.key !== key));
  }, []);
  const clear = useCallback(() => saveBasket([]), []);
  const has = useCallback(
    (key: string) => items.some((i) => i.key === key),
    [items],
  );
  return { items, toggle, remove, clear, has };
}
