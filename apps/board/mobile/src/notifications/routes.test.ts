import { describe, expect, it } from "vite-plus/test";

import { parseRoute, ROUTE_TAB, shouldShow } from "./routes";

describe("parseRoute", () => {
  it.each([
    ["a For you card", "foryou/t3-board/q-merge-7", "For you", "t3-board", "q-merge-7"],
    ["a ticket", "ticket/t3-board/T-106-7", "Running", "t3-board", "T-106-7"],
    ["an agent", "agent/t3-board/mcp:3f2a", "Running", "t3-board", "mcp:3f2a"],
  ])("reads %s", (_, route, tab, board, id) => {
    const parsed = parseRoute(route);
    expect(parsed).toMatchObject({ board, id });
    expect(parsed === null ? null : ROUTE_TAB[parsed.kind]).toBe(tab);
  });

  it.each([
    ["an unknown kind", "board/t3-board/x"],
    ["no id", "ticket/t3-board/"],
    ["no board", "ticket//T-1"],
    ["an empty route", ""],
  ])("refuses %s", (_, route) => {
    expect(parseRoute(route)).toBeNull();
  });
});

describe("shouldShow", () => {
  const card = parseRoute("foryou/t3-board/q-merge-7");
  it.each([
    ["the item on screen", card, ["foryou/t3-board/q-merge-7"], false],
    ["another item", card, ["ticket/t3-board/T-1"], true],
    ["the same id on another board", card, ["foryou/other/q-merge-7"], true],
    ["nothing on screen", card, [], true],
    ["a notification with no route", null, ["foryou/t3-board/q-merge-7"], true],
  ])("for %s", (_, route, onScreen, shown) => {
    expect(shouldShow(route, new Set(onScreen))).toBe(shown);
  });
});
