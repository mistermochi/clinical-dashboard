import { describe, expect, test } from "bun:test";
import {
  initialNavFromPath,
  parseRoute,
  routePath,
  routeRepresentsState,
} from "./routing";

describe("routing", () => {
  test("formats mode and slug paths", () => {
    expect(routePath("study", null)).toBe("/review");
    expect(routePath("notes", "t1dm")).toBe("/notes/t1dm");
    expect(routePath("study", "graves-disease")).toBe(
      "/review/graves-disease",
    );
    expect(routePath("github", "t1dm")).toBe("/settings");
    expect(routePath("notes", "a b")).toBe("/notes/a%20b");
  });

  test("parses deep links", () => {
    expect(parseRoute("/")).toBeNull();
    expect(parseRoute("/review")).toEqual({ mode: "study", slug: null });
    expect(parseRoute("/notes/t1dm")).toEqual({
      mode: "notes",
      slug: "t1dm",
    });
    expect(parseRoute("/settings")).toEqual({ mode: "github", slug: null });
    expect(parseRoute("/evidence/x")).toEqual({
      mode: "evidence",
      slug: "x",
    });
    expect(parseRoute("/nope")).toBeNull();
    expect(parseRoute("/notes/a/b")).toBeNull();
  });

  /* Cold load (refresh / deep link / PWA relaunch): the first
   * render's mode + open note come from the URL, for every route,
   * so route sync starts in sync and has nothing to fight over.
   * Regression: starting from "notes, no note" blanked /evidence
   * and /notes/:slug under StrictMode (Maximum update depth). */
  test("cold-load initial nav matches every route", () => {
    expect(initialNavFromPath("/review")).toEqual({
      mode: "study",
      lastMainMode: "study",
      slug: null,
    });
    expect(initialNavFromPath("/review/acne-vulgaris")).toEqual({
      mode: "study",
      lastMainMode: "study",
      slug: "acne-vulgaris",
    });
    expect(initialNavFromPath("/notes")).toEqual({
      mode: "notes",
      lastMainMode: "notes",
      slug: null,
    });
    expect(initialNavFromPath("/notes/acne-vulgaris")).toEqual({
      mode: "notes",
      lastMainMode: "notes",
      slug: "acne-vulgaris",
    });
    expect(initialNavFromPath("/evidence")).toEqual({
      mode: "evidence",
      lastMainMode: "evidence",
      slug: null,
    });
    expect(initialNavFromPath("/evidence/acne-vulgaris")).toEqual({
      mode: "evidence",
      lastMainMode: "evidence",
      slug: "acne-vulgaris",
    });
    expect(initialNavFromPath("/inbox")).toEqual({
      mode: "inbox",
      lastMainMode: "inbox",
      slug: null,
    });
    expect(initialNavFromPath("/inbox/acne-vulgaris")).toEqual({
      mode: "inbox",
      lastMainMode: "inbox",
      slug: "acne-vulgaris",
    });
    expect(initialNavFromPath("/settings")).toEqual({
      mode: "github",
      lastMainMode: "notes",
      slug: null,
    });
    // Root and unknown paths start on Notes; sync replaces the URL.
    expect(initialNavFromPath("/")).toEqual({
      mode: "notes",
      lastMainMode: "notes",
      slug: null,
    });
    expect(initialNavFromPath("/nope")).toEqual({
      mode: "notes",
      lastMainMode: "notes",
      slug: null,
    });
  });

  test("sync is idempotent: initial state already represents the URL", () => {
    for (const path of [
      "/review",
      "/review/acne-vulgaris",
      "/notes",
      "/notes/acne-vulgaris",
      "/evidence",
      "/evidence/acne-vulgaris",
      "/inbox",
      "/inbox/acne-vulgaris",
      "/settings",
      "/study",
      "/github",
    ]) {
      const initial = initialNavFromPath(path);
      expect(routeRepresentsState(path, initial.mode, initial.slug)).toBe(
        true,
      );
    }
  });

  test("routeRepresentsState distinguishes real changes", () => {
    expect(routeRepresentsState("/notes", "evidence", null)).toBe(false);
    expect(routeRepresentsState("/notes/acne-vulgaris", "notes", null)).toBe(
      false,
    );
    expect(routeRepresentsState("/notes", "notes", "acne-vulgaris")).toBe(
      false,
    );
    // Settings retains the open note internally; URL ignores it.
    expect(routeRepresentsState("/settings", "github", "acne-vulgaris")).toBe(
      true,
    );
    // Unknown paths represent nothing; the URL->state effect
    // replaces them instead of the state->URL effect pushing.
    expect(routeRepresentsState("/", "notes", null)).toBe(false);
    expect(routeRepresentsState("/nope", "notes", null)).toBe(false);
  });
});
