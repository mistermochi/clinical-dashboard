/* Workspace panel sizing + arrow-key row movement.
 * Pure helpers so the layout rules are unit-testable without a DOM.
 * Redesign spec: left 264px (drag 200–380px), right 320px
 * (drag 200–560px — wider now that per-note Evidence lives in the
 * right sidebar beside the note), width + collapsed state
 * remembered per device. */

export const LEFT_PANEL_DEFAULT = 264;
export const RIGHT_PANEL_DEFAULT = 320;
export const PANEL_MIN = 200;
export const PANEL_MAX = 380;
export const LEFT_PANEL_MIN = PANEL_MIN;
export const LEFT_PANEL_MAX = PANEL_MAX;
export const RIGHT_PANEL_MIN = PANEL_MIN;
export const RIGHT_PANEL_MAX = 560;
export const LEFT_PANEL_STORAGE = "clinical-notes.desktop.left-panel-w";
export const RIGHT_PANEL_STORAGE = "clinical-notes.desktop.right-panel-w";
export const LEFT_COLLAPSED_STORAGE = "clinical-notes.shell.left-collapsed";
/* v2: the right sidebar now holds the note view switch + actions,
 * so a collapse preference stored when it was details-only (or
 * written by a phone-width mount) must not hide them on desktop. */
export const RIGHT_COLLAPSED_STORAGE = "clinical-notes.shell.right-collapsed-v2";

export function clampPanelWidth(
  width: number,
  fallback: number,
  max: number = PANEL_MAX,
): number {
  if (!Number.isFinite(width)) return fallback;
  return Math.min(max, Math.max(PANEL_MIN, Math.round(width)));
}

export function clampLeftPanelWidth(width: number): number {
  return clampPanelWidth(width, LEFT_PANEL_DEFAULT, LEFT_PANEL_MAX);
}

export function clampRightPanelWidth(width: number): number {
  return clampPanelWidth(width, RIGHT_PANEL_DEFAULT, RIGHT_PANEL_MAX);
}

function parsePanelWidth(
  raw: string | null,
  fallback: number,
  max: number,
): number {
  if (raw === null) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? clampPanelWidth(parsed, fallback, max)
    : fallback;
}

export function parseLeftPanelWidth(raw: string | null): number {
  return parsePanelWidth(raw, LEFT_PANEL_DEFAULT, LEFT_PANEL_MAX);
}

export function parseRightPanelWidth(raw: string | null): number {
  return parsePanelWidth(raw, RIGHT_PANEL_DEFAULT, RIGHT_PANEL_MAX);
}

/** Stored collapsed flag; null when the device has never chosen, so
 *  breakpoint defaults (right open only when wide) can apply. */
export function parseCollapsed(raw: string | null): boolean | null {
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return null;
}

/** Next row index for ArrowUp/ArrowDown: moves one step, stops at the
 *  ends (no wrap), and enters at the first/last row when nothing is
 *  selected yet (current < 0). */
export function nextRowIndex(
  current: number,
  delta: 1 | -1,
  count: number,
): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}
