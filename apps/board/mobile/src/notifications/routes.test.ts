import { describe, expect, it } from "vite-plus/test";

import { parseRoute, ROUTE_TAB, shouldShow } from "./routes";

const ROOT = "/home/me/repo";
const BOARD = "/home/me/repo/.agentboard/t3-board";

describe("parseRoute", () => {
  it.each([
    ["a For you card", "foryou/t3-board/q-merge-7", "For you", "q-merge-7"],
    ["a ticket", "ticket/t3-board/T-106-7", "Running", "T-106-7"],
    ["an agent", "agent/t3-board/mcp:3f2a", "Running", "mcp:3f2a"],
  ])("reads %s", (_, route, tab, id) => {
    const parsed = parseRoute({ route, project: ROOT });
    expect(parsed).toMatchObject({ board: BOARD, id });
    expect(parsed === null ? null : ROUTE_TAB[parsed.kind]).toBe(tab);
  });

  it("names a different board for the same folder in another project", () => {
    expect(parseRoute({ route: "ticket/t3-board/T-1", project: "/home/me/clone" })?.board).toBe(
      "/home/me/clone/.agentboard/t3-board",
    );
  });

  it.each([
    ["an unknown kind", "board/t3-board/x", ROOT],
    ["no id", "ticket/t3-board/", ROOT],
    ["no board", "ticket//T-1", ROOT],
    ["an empty route", "", ROOT],
    ["no project", "ticket/t3-board/T-1", ""],
  ])("refuses %s", (_, route, project) => {
    expect(parseRoute({ route, project })).toBeNull();
  });
});

describe("shouldShow", () => {
  const card = parseRoute({ route: "foryou/t3-board/q-merge-7", project: ROOT });
  it.each([
    ["the item on screen", card, [`foryou/${BOARD}/q-merge-7`], false],
    ["another item", card, [`ticket/${BOARD}/T-1`], true],
    [
      "the same id on another board",
      card,
      ["foryou//home/me/clone/.agentboard/t3-board/q-merge-7"],
      true,
    ],
    ["nothing on screen", card, [], true],
    ["a notification with no route", null, [`foryou/${BOARD}/q-merge-7`], true],
  ])("for %s", (_, route, onScreen, shown) => {
    expect(shouldShow(route, new Set(onScreen))).toBe(shown);
  });
});
