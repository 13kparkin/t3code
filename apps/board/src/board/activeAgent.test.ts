import { describe, expect, it } from "vite-plus/test";

import type { AgentView } from "../state/boardModel";
import { activeAgentOf, groupAgents, runningFirst } from "./activeAgent";

const fields = (id: string, runState: AgentView["runState"], updatedAt: string, role: string) => ({
  id,
  title: id,
  role,
  registered: true,
  outsideRegistry: false,
  ticketKey: "T-1",
  driver: null,
  model: null,
  runState,
  pendingRequest: false,
  waitingOnChildren: false,
  latestRunId: null,
  branch: null,
  parentThreadId: null,
  round: null,
  updatedAt,
});

const agent = (
  threadId: string,
  runState: AgentView["runState"],
  updatedAt: string,
  role = "task",
): AgentView => ({
  ...fields(threadId, runState, updatedAt, role),
  source: "thread",
  threadId,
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
    expect(activeAgentOf(agents)?.id ?? null).toBe(expected);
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
    expect(runningFirst(agents).map((entry) => entry.id)).toEqual(expected);
  });
});

const cloud = (
  id: string,
  runState: AgentView["runState"],
  updatedAt: string,
  role: string,
): AgentView => ({
  ...fields(id, runState, updatedAt, role),
  source: "cloud",
  orchestratorDown: false,
  run: {
    id,
    ticket: "T-1",
    role,
    state: "starting",
    startedAt: updatedAt,
    checkedAt: updatedAt,
  },
});

describe("a ticket's Agents section", () => {
  it.each([
    {
      name: "a cloud builder with local reviewers, one finished",
      agents: [
        agent("rev-a", "working", "3", "reviewer"),
        cloud("build", "working", "1", "task"),
        agent("rev-b", "idle", "4", "reviewer"),
      ],
      expected: { builder: "build", running: ["rev-a"], rest: ["rev-b"] },
    },
    {
      name: "a local builder with cloud reviewers",
      agents: [
        cloud("rev-a", "idle", "5", "reviewer"),
        agent("build", "idle", "1", "task"),
        cloud("rev-b", "working", "2", "reviewer"),
      ],
      expected: { builder: "build", running: ["rev-b"], rest: ["rev-a"] },
    },
    {
      name: "a live builder leads a newer finished one",
      agents: [agent("old", "working", "1", "task"), cloud("new", "failed", "2", "task")],
      expected: { builder: "old", running: [], rest: ["new"] },
    },
    {
      name: "a workflow owner is a builder and a shared-checkout helper is not",
      agents: [
        agent("sonic", "working", "2", "sonic"),
        agent("owner", "idle", "1", "poteto-agent"),
      ],
      expected: { builder: "owner", running: ["sonic"], rest: [] },
    },
    {
      name: "no builder keeps the list flat",
      agents: [agent("scout", "idle", "2", "scout"), cloud("rev", "working", "1", "reviewer")],
      expected: { builder: null, running: ["rev"], rest: ["scout"] },
    },
  ])("$name", ({ agents, expected }) => {
    const groups = groupAgents(agents);
    expect({
      supervisor: groups.supervisor?.id ?? null,
      builder: groups.builder?.id ?? null,
      running: groups.running.map((entry) => entry.id),
      rest: groups.rest.map((entry) => entry.id),
    }).toEqual({ supervisor: null, ...expected });
  });

  it("nests local and cloud workers under a ticket's supervisor", () => {
    const sup = agent("sup-1", "working", "5", "supervisor");
    const localWorker: AgentView = {
      ...agent("task-1", "working", "4", "task"),
      parentThreadId: "sup-1",
    };
    const cloudWorker: AgentView = {
      ...cloud("rev-1", "working", "3", "reviewer"),
      parentThreadId: "sup-1",
    };
    const doneWorker: AgentView = {
      ...agent("sonic-1", "idle", "2", "sonic"),
      parentThreadId: "sup-1",
    };
    const groups = groupAgents([doneWorker, cloudWorker, localWorker, sup]);
    expect({
      supervisor: groups.supervisor?.id ?? null,
      builder: groups.builder?.id ?? null,
      running: groups.running.map((entry) => entry.id),
      rest: groups.rest.map((entry) => entry.id),
    }).toEqual({
      supervisor: "sup-1",
      builder: null,
      running: ["task-1", "rev-1"],
      rest: ["sonic-1"],
    });
  });
});
