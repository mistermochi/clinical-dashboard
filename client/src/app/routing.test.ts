import { describe, expect, test } from "bun:test";
import { parseRoute, routePath } from "./routing";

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
});
