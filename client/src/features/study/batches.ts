/* Study batches: pure grouping, split from study.tsx so the shell
 * can compute batches without pulling the Study screen (inside the
 * lazy Review chunk) into the initial bundle. */
import { type DisplayNote } from "../../app/types";

export interface StudyBatch {
  due: string;
  items: DisplayNote[];
}

export function studyBatches(notes: DisplayNote[]): StudyBatch[] {
  const map = new Map<string, DisplayNote[]>();
  // Study queue: saved pilot notes only.
  for (const n of notes.filter((x) => x.id > 0)) {
    const list = map.get(n.batchDue) ?? [];
    list.push(n);
    map.set(n.batchDue, list);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([due, items]) => ({ due, items }));
}
