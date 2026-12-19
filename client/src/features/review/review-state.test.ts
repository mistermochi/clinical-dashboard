/* Week progress + session advance (audit P0-6): exhausted week ends
 * the session, never falls through to pilot batches. */
import { describe, expect, test } from "bun:test";
import {
  advanceDecision,
  weekProgress,
  type WeekItem,
} from "./review-state";

const week = (statuses: WeekItem["status"][]): WeekItem[] =>
  statuses.map((status, i) => ({
    path: `clinical/note-${i + 1}.md`,
    slug: `note-${i + 1}`,
    title: `Note ${i + 1}`,
    status,
  }));
const batch = [
  { slug: "endo-1", outcome: null },
  { slug: "endo-2", outcome: null },
];

describe("weekProgress", () => {
  test("1 of 3 for the first week note", () => {
    expect(weekProgress(week(["pending", "pending", "pending"]), "clinical/note-1.md"))
      .toEqual({ current: 1, total: 3 });
    expect(weekProgress(week(["done", "pending", "pending"]), "clinical/note-2.md"))
      .toEqual({ current: 2, total: 3 });
  });
  test("null outside the week set", () => {
    expect(weekProgress(week(["pending"]), "clinical/other.md")).toBeNull();
  });
});

describe("advanceDecision", () => {
  test("advances to the next pending week note, wrapping", () => {
    expect(
      advanceDecision({
        weekSet: week(["pending", "done", "pending"]),
        batchItems: batch,
        notePath: "clinical/note-3.md",
        noteSlug: "note-3",
      }),
    ).toEqual({ kind: "next-week", path: "clinical/note-1.md" });
  });

  test("exhausted week completes — no Endo batch fall-through", () => {
    expect(
      advanceDecision({
        weekSet: week(["done", "done", "pending"]),
        batchItems: batch,
        notePath: "clinical/note-3.md",
        noteSlug: "note-3",
      }),
    ).toEqual({ kind: "week-complete" });
    // Skipped/uncertain count as settled for the session too.
    expect(
      advanceDecision({
        weekSet: week(["skipped", "uncertain", "pending"]),
        batchItems: batch,
        notePath: "clinical/note-3.md",
        noteSlug: "note-3",
      }),
    ).toEqual({ kind: "week-complete" });
  });

  test("batch session advances within the batch only", () => {
    expect(
      advanceDecision({
        weekSet: week(["pending"]),
        batchItems: [{ slug: "endo-1", outcome: "done" }, batch[1]!],
        notePath: "clinical/endo-1.md",
        noteSlug: "endo-1",
      }),
    ).toEqual({ kind: "next-batch", slug: "endo-2" });
  });

  test("queue note outside week and batch returns home", () => {
    expect(
      advanceDecision({
        weekSet: week(["pending"]),
        batchItems: batch,
        notePath: "clinical/other.md",
        noteSlug: "other",
      }),
    ).toEqual({ kind: "done" });
  });
});
