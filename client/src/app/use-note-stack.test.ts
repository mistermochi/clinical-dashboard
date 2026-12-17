/* One note open at a time: opening replaces, Back walks history.
 * Run: bun test use-note-stack.test.ts */
import { describe, expect, test } from "bun:test";
import {
  backSingleNote,
  openSingleNote,
  replaceSingleNote,
  type SingleNoteState,
} from "./use-note-stack";
import type { NoteStackEntry } from "./vault-merge";

const entry = (id: number, slug: string): NoteStackEntry => ({
  id,
  slug,
  scrollY: 0,
});

describe("single open note", () => {
  test("opening a second note replaces the first, never stacks", () => {
    let state: SingleNoteState = { current: null, history: [] };
    state = openSingleNote(state, entry(1, "asthma"));
    state = openSingleNote(state, entry(2, "copd"));
    state = openSingleNote(state, entry(3, "pneumonia"));
    expect(state.current?.slug).toBe("pneumonia");
    expect(state.history.map((h) => h.slug)).toEqual(["asthma", "copd"]);
  });

  test("back returns through history, then closes", () => {
    let state: SingleNoteState = { current: null, history: [] };
    state = openSingleNote(state, entry(1, "asthma"));
    state = openSingleNote(state, entry(2, "copd"));
    state = backSingleNote(state);
    expect(state.current?.slug).toBe("asthma");
    state = backSingleNote(state);
    expect(state.current).toBeNull();
    expect(state.history).toEqual([]);
  });

  test("list selection replaces without growing history; null closes all", () => {
    let state: SingleNoteState = {
      current: entry(1, "asthma"),
      history: [entry(0, "copd")],
    };
    state = replaceSingleNote(state, entry(2, "pneumonia"));
    expect(state.current?.slug).toBe("pneumonia");
    expect(state.history.map((h) => h.slug)).toEqual(["copd"]);
    state = replaceSingleNote(state, null);
    expect(state).toEqual({ current: null, history: [] });
  });
});
