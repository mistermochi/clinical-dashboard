/* Desktop left-panel width + arrow-key selection rules.
 * Run: bun test desktop-panel.test.ts */
import { describe, expect, test } from "bun:test";
import {
  LEFT_PANEL_DEFAULT,
  LEFT_PANEL_MAX,
  LEFT_PANEL_MIN,
  RIGHT_PANEL_DEFAULT,
  clampLeftPanelWidth,
  clampRightPanelWidth,
  nextRowIndex,
  parseCollapsed,
  parseLeftPanelWidth,
  parseRightPanelWidth,
} from "./desktop-panel";

describe("left panel width", () => {
  test("defaults when nothing is stored or the value is junk", () => {
    expect(parseLeftPanelWidth(null)).toBe(LEFT_PANEL_DEFAULT);
    expect(parseLeftPanelWidth("")).toBe(LEFT_PANEL_DEFAULT);
    expect(parseLeftPanelWidth("wide")).toBe(LEFT_PANEL_DEFAULT);
    expect(parseLeftPanelWidth("-40")).toBe(LEFT_PANEL_DEFAULT);
  });

  test("restores a stored width, clamped to the allowed range", () => {
    expect(parseLeftPanelWidth("380")).toBe(380);
    expect(parseLeftPanelWidth("120")).toBe(LEFT_PANEL_MIN);
    expect(parseLeftPanelWidth("900")).toBe(LEFT_PANEL_MAX);
    expect(clampLeftPanelWidth(340.6)).toBe(341);
    expect(LEFT_PANEL_DEFAULT).toBe(264);
    // Right panel defaults wider and drags wider than the left:
    // per-note Evidence cards live there beside the note.
    expect(RIGHT_PANEL_DEFAULT).toBe(320);
    expect(parseRightPanelWidth(null)).toBe(320);
    expect(parseRightPanelWidth("900")).toBe(560);
    expect(parseRightPanelWidth("480")).toBe(480);
    expect(clampRightPanelWidth(120)).toBe(200);
    expect(clampLeftPanelWidth(Number.NaN)).toBe(LEFT_PANEL_DEFAULT);
  });
});

describe("arrow-key row movement", () => {
  test("moves one row and stops at both ends", () => {
    expect(nextRowIndex(0, 1, 5)).toBe(1);
    expect(nextRowIndex(4, 1, 5)).toBe(4);
    expect(nextRowIndex(0, -1, 5)).toBe(0);
    expect(nextRowIndex(3, -1, 5)).toBe(2);
  });

  test("enters the list when nothing is selected", () => {
    expect(nextRowIndex(-1, 1, 5)).toBe(0);
    expect(nextRowIndex(-1, -1, 5)).toBe(4);
    expect(nextRowIndex(-1, 1, 0)).toBe(-1);
  });
});

describe("collapsed state", () => {
  test("unset stays unset so breakpoint defaults apply", () => {
    expect(parseCollapsed(null)).toBeNull();
    expect(parseCollapsed("junk")).toBeNull();
    expect(parseCollapsed("1")).toBe(true);
    expect(parseCollapsed("0")).toBe(false);
  });
});
