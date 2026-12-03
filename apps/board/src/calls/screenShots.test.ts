import { describe, expect, it } from "vite-plus/test";

import { FIRST_RULE, GRID_CELLS, nextShot, type ShotRule } from "./screenShots";

const plain = (level: number) => new Uint8Array(GRID_CELLS).fill(level);
/** `plain(base)` with its first `cells` cells set to `level`. */
const marked = (base: number, cells: number, level = 255) => {
  const grid = plain(base);
  grid.fill(level, 0, cells);
  return grid;
};

/** Feeds one grid per sample, two seconds apart from t = 0, and returns the times saved. */
function run(grids: ReadonlyArray<Uint8Array>): number[] {
  let rule: ShotRule = FIRST_RULE;
  const saved: number[] = [];
  grids.forEach((grid, index) => {
    const t = index * 2;
    const next = nextShot(rule, grid, t);
    if (next.save) saved.push(t);
    rule = next.rule;
  });
  return saved;
}

describe("nextShot", () => {
  it("saves the first frame and nothing more while the screen holds still", () => {
    expect(run(Array.from({ length: 60 }, () => plain(40)))).toEqual([0]);
  });

  it("ignores a cursor-sized change", () => {
    expect(run([plain(40), ...Array.from({ length: 20 }, () => marked(40, 3))])).toEqual([0]);
  });

  it("saves a new slide once it has held still, 10 s after the last save at the earliest", () => {
    const slide = marked(40, 400);
    expect(run([plain(40), plain(40), slide, slide, slide, slide, slide, slide, slide])).toEqual([
      0, 10,
    ]);
  });

  it("does not save mid-scroll, and saves every 30 s while the motion never settles", () => {
    const moving = Array.from({ length: 40 }, (_, index) => marked(40, 400, index % 2 ? 200 : 120));
    expect(run([plain(40), ...moving])).toEqual([0, 30, 60]);
  });

  it("saves slow edits once they add up against the last saved frame", () => {
    // One more cell each sample: never 0.5% from the sample before, so always still.
    const typing = Array.from({ length: 30 }, (_, index) => marked(40, index + 1));
    const saved = run([plain(40), ...typing]);
    // 1% of 2304 cells is 23.04, so the 24th edited cell makes it a change.
    expect(saved).toEqual([0, 48]);
  });
});
