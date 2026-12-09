import { describe, expect, it } from "vite-plus/test";

import type { AgentView } from "../state/boardModel";
import { activeAgentOf, runningFirst } from "./activeAgent";

const agent = (
  threadId: string,
  runState: AgentView["runState"],
  updatedAt: string,
): AgentView => ({
  threadId,
  title: threadId,
  role: "task",
  registered: true,
  outsideRegistry: false,
  ticketKey: "T-1",
  driver: null,
  runState,
  pendingRequest: false,
  waitingOnChildren: false,
  latestRunId: null,
  branch: null,
  parentThreadId: null,
  round: null,
  updatedAt,
});

describe("a ticket's active agent", () => {
  it.each([
    [
      "a live agent wins over a newer finished one",
      [agent("a", "working", "1"), agent("b", "idle", "2")],
      "a",
    ],
    [
      "the newest of two live agents wins",
      [agent("a", "working", "1"), agent("b", "waiting", "2")],
      "b",
    ],
    ["finished agents only gives none", [agent("a", "idle", "1"), agent("b", "failed", "2")], null],
    ["no agents gives none", [], null],
  ] as const)("Given %s, when it is read, then the result is %s", (_name, agents, expected) => {
    expect(activeAgentOf(agents)?.threadId ?? null).toBe(expected);
  });
});

describe("a ticket's agent list", () => {
  it.each([
    [
      "a running agent leads newer finished ones",
      [agent("a", "idle", "3"), agent("b", "working", "1"), agent("c", "failed", "2")],
      ["b", "a", "c"],
    ],
    [
      "no running agent puts the most recently run first",
      [agent("a", "idle", "1"), agent("b", "stopped", "3"), agent("c", "failed", "2")],
      ["b", "c", "a"],
    ],
  ] as const)("Given %s, when it is listed, then the order is %s", (_name, agents, expected) => {
    expect(runningFirst(agents).map((entry) => entry.threadId)).toEqual(expected);
  });
});
