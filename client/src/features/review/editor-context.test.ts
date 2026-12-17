import { describe, expect, test } from "bun:test";
import { editorShowsContext } from "./editor-context";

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
