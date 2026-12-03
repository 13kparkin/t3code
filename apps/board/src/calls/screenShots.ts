/** A frame is judged on a 64x36 grid of brightness, 0 to 255. */
export const GRID_WIDTH = 64;
export const GRID_HEIGHT = 36;
export const GRID_CELLS = GRID_WIDTH * GRID_HEIGHT;

const CELL_MOVED = 10;
const CHANGED_SHARE = 0.01;
const STILL_SHARE = 0.005;
const MIN_GAP_S = 10;
const MAX_WAIT_S = 30;

export interface ShotRule {
  readonly saved: Uint8Array | null;
  readonly previous: Uint8Array | null;
  readonly savedAt: number;
}

export const FIRST_RULE: ShotRule = { saved: null, previous: null, savedAt: 0 };

const movedShare = (a: Uint8Array, b: Uint8Array) => {
  let moved = 0;
  for (let cell = 0; cell < GRID_CELLS; cell += 1) {
    if (Math.abs(a[cell]! - b[cell]!) > CELL_MOVED) moved += 1;
  }
  return moved / GRID_CELLS;
};

/**
 * Whether the sample at `t` seconds is saved. A change is judged against the last saved frame, so
 * slow edits add up, and is saved once the screen holds still, so a scroll is not caught midway.
 * shortcut: one changed line of small text can stay under 1% until more changes; tune on real captures.
 */
export function nextShot(rule: ShotRule, grid: Uint8Array, t: number) {
  const since = t - rule.savedAt;
  const save =
    rule.saved === null ||
    (movedShare(grid, rule.saved) >= CHANGED_SHARE &&
      since >= MIN_GAP_S &&
      (since >= MAX_WAIT_S ||
        (rule.previous !== null && movedShare(grid, rule.previous) < STILL_SHARE)));
  return {
    save,
    rule: (save
      ? { saved: grid, previous: grid, savedAt: t }
      : { ...rule, previous: grid }) satisfies ShotRule,
  };
}

/** The grid from a 64x36 RGBA image, by Rec. 601 luma. */
export function brightnessGrid(rgba: Uint8ClampedArray): Uint8Array {
  const grid = new Uint8Array(GRID_CELLS);
  for (let cell = 0; cell < GRID_CELLS; cell += 1) {
    const at = cell * 4;
    grid[cell] = Math.round(0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!);
  }
  return grid;
}
