import { describe, expect, test } from "bun:test";
import {
  editorBumpsReviewDates,
  editorShowsContext,
} from "./editor-context";

describe("editorShowsContext", () => {
  test("plain edit with empty basket shows no review context", () => {
    expect(editorShowsContext(false, 0)).toBe(false);
  });
  test("opened from Review shows context even with empty basket", () => {
    expect(editorShowsContext(true, 0)).toBe(true);
  });
  test("non-empty basket shows context from anywhere", () => {
    expect(editorShowsContext(false, 2)).toBe(true);
    expect(editorShowsContext(true, 2)).toBe(true);
  });
});

describe("editorBumpsReviewDates (audit P0-4)", () => {
  test("plain edit never bumps the dates", () => {
    expect(editorBumpsReviewDates(false, "updated")).toBe(false);
    expect(editorBumpsReviewDates(false, "no-change")).toBe(false);
  });
  test("review outcome bumps, needs-work does not", () => {
    expect(editorBumpsReviewDates(true, "updated")).toBe(true);
    expect(editorBumpsReviewDates(true, "no-change")).toBe(true);
    expect(editorBumpsReviewDates(true, "needs-work")).toBe(false);
  });
});
