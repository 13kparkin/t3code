import { describe, expect, it } from "vite-plus/test";

import { cycleDirectionForShortcut, cycleRecentBoard, recordRecentBoard } from "./recentBoards";

const a = { projectId: "p1", folder: "b-a" };
const b = { projectId: "p1", folder: "b-b" };
const c = { projectId: "p2", folder: "b-c" };

describe("recentBoards", () => {
  it("keeps boards in most-recently-used order without duplicates", () => {
    const list = recordRecentBoard(recordRecentBoard([b, c], a), b);
    expect(list).toEqual([b, a, c]);
  });

  it("cycles forward and backward with wrap-around", () => {
    expect(cycleRecentBoard([a], a, 1)).toBeNull();
    expect(cycleRecentBoard([a, b, c], a, 1)).toEqual(b);
    expect(cycleRecentBoard([a, b, c], c, 1)).toEqual(a);
    expect(cycleRecentBoard([a, b, c], a, -1)).toEqual(c);
  });

  it("recognizes Ctrl+Tab and Ctrl+Shift+Tab only", () => {
    expect(
      cycleDirectionForShortcut({
        key: "Tab",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(1);
    expect(
      cycleDirectionForShortcut({
        key: "Tab",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe(-1);
    expect(
      cycleDirectionForShortcut({
        key: "Tab",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBeNull();
  });
});
