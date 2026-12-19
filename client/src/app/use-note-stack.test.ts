/* One note open at a time: opening replaces, Back walks history.
 * Run: bun test use-note-stack.test.ts */
import { describe, expect, test } from "bun:test";
import {
  backSingleNote,
  openSingleNote,
  reconcileRouteNote,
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
    let state: SingleNoteState = { current: null, history: [], forward: [] };
    state = openSingleNote(state, entry(1, "asthma"));
    state = openSingleNote(state, entry(2, "copd"));
    state = openSingleNote(state, entry(3, "pneumonia"));
    expect(state.current?.slug).toBe("pneumonia");
    expect(state.history.map((h) => h.slug)).toEqual(["asthma", "copd"]);
  });

  test("back returns through history, then closes", () => {
    let state: SingleNoteState = { current: null, history: [], forward: [] };
    state = openSingleNote(state, entry(1, "asthma"));
    state = openSingleNote(state, entry(2, "copd"));
    state = backSingleNote(state);
    expect(state.current?.slug).toBe("asthma");
    state = backSingleNote(state);
    expect(state.current).toBeNull();
    expect(state.history).toEqual([]);
  });

  test("list selection resets history; null closes all", () => {
    let state: SingleNoteState = {
      current: entry(1, "asthma"),
      history: [entry(0, "copd")],
      forward: [entry(9, "sepsis")],
    };
    state = replaceSingleNote(state, entry(2, "pneumonia"));
    expect(state.current?.slug).toBe("pneumonia");
    // List selection resets history: Back returns to the list.
    expect(state.history).toEqual([]);
    expect(state.forward).toEqual([]);
    state = backSingleNote(state);
    expect(state.current).toBeNull();
    state = replaceSingleNote(state, null);
    expect(state).toEqual({ current: null, history: [], forward: [] });
  });
});

describe("back desync (audit P0-7)", () => {
  const open2 = (): SingleNoteState => {
    let state: SingleNoteState = { current: null, history: [], forward: [] };
    state = replaceSingleNote(state, entry(1, "asthma")); // list selection
    state = openSingleNote(state, entry(2, "copd")); // wikilink
    return state;
  };

  test("wikilink -> browser Back -> app Back closes to the list", () => {
    let state = open2();
    state = reconcileRouteNote(state, entry(3, "asthma")); // popstate
    expect(state.current?.slug).toBe("asthma");
    expect(state.history).toEqual([]);
    state = backSingleNote(state); // app Back: not asthma again
    expect(state.current).toBeNull();
  });

  test("browser Forward after Back reopens the wikilink target", () => {
    let state = open2();
    state = reconcileRouteNote(state, entry(3, "asthma"));
    state = reconcileRouteNote(state, entry(4, "copd")); // forward
    expect(state.current?.slug).toBe("copd");
    expect(state.history.map((h) => h.slug)).toEqual(["asthma"]);
    state = backSingleNote(state);
    expect(state.current?.slug).toBe("asthma");
  });

  test("multi-step browser Back pops the whole chain", () => {
    let state = open2();
    state = openSingleNote(state, entry(3, "pneumonia"));
    state = reconcileRouteNote(state, entry(4, "asthma"));
    expect(state.current?.slug).toBe("asthma");
    expect(state.history).toEqual([]);
    state = reconcileRouteNote(state, entry(5, "copd")); // forward
    expect(state.current?.slug).toBe("copd");
    state = reconcileRouteNote(state, entry(6, "pneumonia")); // forward
    expect(state.current?.slug).toBe("pneumonia");
    expect(state.history.map((h) => h.slug)).toEqual(["asthma", "copd"]);
  });

  test("phone list selection after wikilinks: Back returns to list", () => {
    let state = open2();
    state = replaceSingleNote(state, entry(3, "sepsis")); // list tap
    expect(state.current?.slug).toBe("sepsis");
    state = backSingleNote(state);
    expect(state.current).toBeNull();
  });

  test("unknown route slug starts clean (deep link / list via Back)", () => {
    let state = open2();
    state = reconcileRouteNote(state, entry(3, "sepsis"));
    expect(state).toEqual({
      current: entry(3, "sepsis"),
      history: [],
      forward: [],
    });
  });
});
