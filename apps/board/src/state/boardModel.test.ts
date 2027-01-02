import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { CloudRun } from "../domain/cloudRun";
import { parseSupervisorStatus } from "../domain/supervisorStatus";
import type { Ticket } from "../domain/ticket";
import {
  countBuilders,
  countCloud,
  countSupervisors,
  type FamilyRow,
  joinBoard,
  liveDescendantThreads,
  shareBoard,
  supervisorTicketKeysFromFamily,
} from "./boardModel";

const ORCHESTRATOR = "th-orch";

const row = (
  id: string,
  title: string,
  extra: Partial<FamilyRow> & { parent?: string } = {},
): FamilyRow => {
  const { parent = ORCHESTRATOR, ...rest } = extra;
  // SAFETY: the board reads only the fields FamilyRow picks, and this sets every one of them.
  return {
    id,
    title,
    providerInstanceId: "claudeAgent",
    modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-6" },
    status: "idle",
    branch: null,
    lineage: {
      parentThreadId: parent,
      relationshipToParent: "subagent",
      rootThreadId: ORCHESTRATOR,
    },
    creationSource: "mcp",
    activityRunStatus: null,
    pendingBackgroundTasks: [],
    pendingRuntimeRequest: null,
    createdAt: DateTime.makeUnsafe(0),
    updatedAt: DateTime.makeUnsafe(0),
    ...rest,
  } as FamilyRow;
};

// SAFETY: only whether the request exists is read, never its fields.
const PENDING = { kind: "command" } as FamilyRow["pendingRuntimeRequest"];

const driverOf = (instanceId: string) => (instanceId === "claudeAgent" ? "claudeAgent" : null);

describe("an agent waiting on its children", () => {
  it.each([
    { name: "a background shell task", extra: { pendingBackgroundTasks: [{}] }, waiting: false },
    { name: "a wait on another thread", extra: { blockedOnThreadWait: true }, waiting: true },
  ])("Given $name, then waiting on children is $waiting", ({ extra, waiting }) => {
    // SAFETY: only the task count is read, never a task's fields.
    const row_ = row("th-a", "[T-1] task", extra as Partial<FamilyRow>);
    const model = joinBoard({
      tickets: [],
      family: [row_],
      cloudRuns: [],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
    expect(model.unassigned[0]?.waitingOnChildren).toBe(waiting);
  });
});

const tickets: ReadonlyArray<Ticket> = [
  {
    key: "T-1",
    title: "Login form",
    stage: "building",
    threads: [{ threadId: "th-a", role: "task", round: 2 }],
  },
  { key: "T-2", title: "Session store", stage: "building", dependsOn: ["T-1"] },
  { key: "T-3", title: "Docs", stage: "merged" },
];

const family = [
  row("th-orch", "board"),
  row("th-a", "[T-1] task", { status: "running", branch: "feat/login" }),
  row("th-b", "[T-2] scout", { pendingRuntimeRequest: PENDING }),
  row("th-c", "[T-1] reviewer"),
  row("th-d", "[board] scout"),
  row("th-e", "[T-9] wizard", { status: "failed" }),
  row("th-f", "[pre-pr] reviewer", { parent: "th-a" }),
  row("th-g", "[pre-pr] scout", { parent: "th-f" }),
  row("th-h", "[board] task", { parent: "th-d" }),
  row("th-x", "[loop] scout", { parent: "th-y" }),
  row("th-y", "[loop] scout", { parent: "th-x" }),
];

const cloudRun = (id: string, ticket: string): CloudRun => ({
  id,
  ticket,
  role: "task",
  state: "running",
  session: "cse_1",
  startedAt: "2026-12-10T10:00:00Z",
  checkedAt: "2026-12-10T10:00:00Z",
  activeAt: "2026-12-10T10:00:00Z",
});

describe("joining tickets with the thread family", () => {
  const model = joinBoard({
    tickets,
    family,
    cloudRuns: [cloudRun("T-1-task-2", "T-1"), cloudRun("T-9-task-1", "T-9")],
    orchestratorThreadId: ORCHESTRATOR,
    driverOf,
  });
  const summary = (lane: "building" | "merged") =>
    model.lanes[lane].map(({ ticket, agents }) => [
      ticket.key,
      agents.map((agent) => [agent.id, agent.role, agent.runState]),
    ]);

  it("Given a ticket that lists a thread, when joined, then the thread is its first agent, a title with the key or a claimed ancestor adds the others, and a cloud run joins the ticket its record names", () => {
    expect(summary("building")).toEqual([
      [
        "T-1",
        [
          ["th-a", "task", "working"],
          ["cloud:T-1-task-2", "task", "working"],
          ["th-c", "reviewer", "idle"],
          ["th-f", "reviewer", "idle"],
          ["th-g", "scout", "idle"],
        ],
      ],
      ["T-2", [["th-b", "scout", "idle"]]],
    ]);
    expect(summary("merged")).toEqual([["T-3", []]]);
    expect(model.lanes.planned).toEqual([]);
  });

  it("Given children no ticket claims, by key or through an ancestor, when joined, then they sit in unassigned", () => {
    expect(model.unassigned.map((agent) => [agent.threadId, agent.role, agent.registered])).toEqual(
      [
        ["th-d", "scout", true],
        ["th-e", "wizard", false],
        ["th-h", "task", true],
        ["th-x", "scout", true],
        ["th-y", "scout", true],
      ],
    );
  });

  it("Given children no ticket claims, started at different times, when joined, then the newest leads", () => {
    const started = joinBoard({
      tickets: [],
      family: [
        row("th-old", "[board] scout", { createdAt: DateTime.makeUnsafe(1) }),
        row("th-new", "[board] scout", { createdAt: DateTime.makeUnsafe(3) }),
        row("th-mid", "[board] scout", { createdAt: DateTime.makeUnsafe(2) }),
      ],
      cloudRuns: [],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
    expect(started.unassigned.map((agent) => agent.threadId)).toEqual([
      "th-new",
      "th-mid",
      "th-old",
    ]);
  });

  it("Given an agent's shell row, when joined, then the card fields come from it", () => {
    const [first] = model.lanes.building[0]?.agents ?? [];
    expect(first).toMatchObject({
      round: 2,
      branch: "feat/login",
      driver: "claudeAgent",
      model: "claude-sonnet-4-6",
      pendingRequest: false,
      registered: true,
    });
    expect(model.lanes.building[1]?.agents[0]?.pendingRequest).toBe(true);
  });

  it("Given cloud runs with and without model, when joined, then model is propagated or null", () => {
    const joined = joinBoard({
      tickets: [{ key: "T-1", title: "Models", stage: "building" }],
      family: [],
      cloudRuns: [
        { ...cloudRun("T-1-task-1", "T-1"), model: "claude-opus-5-5" },
        cloudRun("T-1-task-2", "T-1"),
      ],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
    expect(joined.lanes.building[0]?.agents.map((agent) => agent.model)).toEqual([
      "claude-opus-5-5",
      null,
    ]);
  });

  it("Given Claude and Antigravity cloud runs, when joined, then driver matches each run and both count toward one cap", () => {
    const conv = "11111111-2222-4333-8444-555555555555";
    const joined = joinBoard({
      tickets: [{ key: "T-1", title: "Multi", stage: "building" }],
      family: [],
      cloudRuns: [
        cloudRun("T-1-task-1", "T-1"),
        {
          id: "T-1-task-2",
          ticket: "T-1",
          role: "reviewer",
          driver: "antigravity",
          state: "running",
          conversation: conv,
          project: "13kparkin/t3code",
          startedAt: "2026-12-10T10:00:00Z",
          checkedAt: "2026-12-10T10:00:00Z",
          activeAt: "2026-12-10T10:00:00Z",
        },
      ],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
    const agents = joined.lanes.building[0]?.agents ?? [];
    expect(agents.map((agent) => agent.driver)).toEqual(["claudeAgent", "antigravity"]);
    expect(countCloud(joined, Date.parse("2026-12-10T10:05:00Z"))).toEqual({
      live: 2,
      unknown: 0,
    });
  });
});

describe("counting builders", () => {
  it("Given running agents in every role and one whose title is not a role name, plus an idle builder, when counted, then every running agent the orchestrator started counts and an agent's own child does not", () => {
    const model = joinBoard({
      tickets: [
        { key: "T-1", title: "a", stage: "building" },
        { key: "T-2", title: "b", stage: "verifying" },
      ],
      family: [
        row("th-a", "[T-1] task", { status: "running" }),
        row("th-b", "[T-2] sonic", { status: "running" }),
        row("th-c", "[T-1] poteto-agent", { status: "running" }),
        row("th-d", "[T-2] egm-bootstrap-orchestrator", { status: "waiting" }),
        row("th-e", "[T-2] scout", { status: "running" }),
        row("th-f", "[T-2] verifier", { status: "running" }),
        row("th-g", "[T-2] egm-synthesizer", { status: "running" }),
        row("th-h", "[T-1] task"),
        row("th-i", "[T-1] task A", { status: "running" }),
        row("th-j", "[T-1] reviewer", { status: "running", parent: "th-archived" }),
      ],
      cloudRuns: [cloudRun("T-1-task-1", "T-1")],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
    expect(countBuilders(model, ORCHESTRATOR)).toBe(8);
  });

  it("Given cloud runs in every state beside a running local builder, when counted, then each pool counts only its own, and an Unknown cloud run still holds a cloud slot", () => {
    const base = { ticket: "T-1", role: "task", startedAt: "2026-12-10T10:00:00Z" };
    const model = joinBoard({
      tickets: [{ key: "T-1", title: "a", stage: "building" }],
      family: [row("th-a", "[T-1] reviewer", { status: "running" })],
      cloudRuns: [
        cloudRun("T-1-task-1", "T-1"),
        { ...base, id: "T-1-task-2", state: "starting", checkedAt: "2026-12-10T10:00:00Z" },
        { ...cloudRun("T-1-task-3", "T-1"), checkedAt: "2026-12-10T09:00:00Z" },
        {
          ...base,
          id: "T-1-task-4",
          state: "blocked",
          reason: "x",
          checkedAt: "2026-12-10T10:00:00Z",
        },
        {
          ...base,
          id: "T-1-task-5",
          state: "done",
          checkedAt: "2026-12-10T10:00:00Z",
          finishedAt: "2026-12-10T10:05:00Z",
        },
        {
          ...base,
          id: "T-1-task-6",
          state: "failed",
          reason: "x",
          checkedAt: "2026-12-10T10:00:00Z",
        },
      ],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
    expect([
      countBuilders(model, ORCHESTRATOR),
      countCloud(model, Date.parse("2026-12-10T10:10:00Z")),
    ]).toEqual([1, { live: 3, unknown: 1 }]);
  });
});

describe("a cloud run while its orchestrator is", () => {
  it.each([
    { status: "idle", down: false },
    { status: "running", down: false },
    { status: "interrupted", down: true },
    { status: "failed", down: true },
  ] as const)("$status: nothing checks it is $down", ({ status, down }) => {
    const [agent] =
      joinBoard({
        tickets: [{ key: "T-1", title: "a", stage: "building" }],
        family: [row(ORCHESTRATOR, "board", { status })],
        cloudRuns: [cloudRun("T-1-task-1", "T-1")],
        orchestratorThreadId: ORCHESTRATOR,
        driverOf,
      }).lanes.building[0]?.agents ?? [];
    expect(agent).toMatchObject({ source: "cloud", orchestratorDown: down });
  });
});

describe("an agent's role", () => {
  const join = (title: string, role: string) =>
    joinBoard({
      tickets: [
        {
          key: "T-1",
          title: "a",
          stage: "building",
          threads: [{ threadId: "th-a", role, round: 1 }],
        },
      ],
      family: [row("th-a", title)],
      cloudRuns: [],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    }).lanes.building[0]?.agents[0];

  it("Given a title that carries the t3 role and a ticket that records the registry role, when joined, then the registry role names the agent", () => {
    expect(join("[T-1] implementation", "task")).toMatchObject({ role: "task", registered: true });
  });

  it("Given a title and a ticket entry that both name a role outside the registry, when joined, then the agent is flagged", () => {
    expect(join("[T-1] wizard", "wizard")).toMatchObject({ role: "wizard", registered: false });
  });
});

describe("an agent outside the role registry", () => {
  const flagged = (creationSource: FamilyRow["creationSource"], subagent = true) => {
    const child = row("th-a", "hello", { creationSource });
    return joinBoard({
      tickets: [],
      family: [
        subagent ? child : { ...child, lineage: { ...child.lineage, relationshipToParent: null } },
      ],
      cloudRuns: [],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    }).unassigned[0]?.outsideRegistry;
  };

  it("Given a child T3 made from the provider's own subagent call, when joined, then it is flagged", () => {
    expect(flagged("provider")).toBe(true);
  });

  it("Given a child started by delegate_task, when joined, then it is not flagged", () => {
    expect(flagged("mcp")).toBe(false);
  });

  it("Given a provider thread that is not a subagent, when joined, then it is not flagged", () => {
    expect(flagged("provider", false)).toBe(false);
  });
});

it("Given one agent whose status changed, when the board is shared with the last one, then only its ticket's view is new", () => {
  const joined = (status: FamilyRow["status"]) =>
    joinBoard({
      tickets: structuredClone(tickets),
      family: family.map((entry) => (entry.id === "th-b" ? { ...entry, status } : entry)),
      cloudRuns: [],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
    });
  const before = joined("idle");
  expect(shareBoard(before, joined("idle"))).toBe(before);
  const after = shareBoard(before, joined("running"));
  expect(after.lanes.building.map((view, at) => view === before.lanes.building[at])).toEqual([
    true,
    false,
  ]);
  expect(after.lanes.merged).toBe(before.lanes.merged);
  expect(after.unassigned).toBe(before.unassigned);
});

describe("supervised tickets, counts, and overlay", () => {
  it("overlays live stage, merges supervisor cloud runs under supervisorThreadId, and counts workers across supervisors without counting supervisors as builders", () => {
    const supCloudRun: CloudRun = {
      id: "T-10-reviewer-1",
      ticket: "T-10",
      role: "reviewer",
      state: "running",
      session: "cse_sup1",
      lab: "run/owner-repo/board/T-10/T-10-reviewer-1",
      startedAt: "2026-12-10T10:00:00Z",
      checkedAt: "2026-12-10T10:01:00Z",
      activeAt: "2026-12-10T10:01:00Z",
    };
    const parsed = parseSupervisorStatus(
      JSON.stringify({
        version: 1,
        ticket: "T-10",
        supervisorThreadId: "th-sup-1",
        phase: "reviewing",
        step: "Running review lanes (r1)",
        fixRound: 1,
        pr: 42,
        cloudRuns: [supCloudRun],
        updatedAt: "2026-12-10T10:02:00Z",
      }),
      "T-10",
    );
    if (parsed.kind !== "valid") throw new Error("expected valid status");
    const statuses = new Map([
      ["T-10", { status: parsed.status, unreadable: null, cloudProblems: [] }],
    ]);
    const model = joinBoard({
      tickets: [
        {
          key: "T-10",
          title: "Supervised",
          stage: "building",
          threads: [{ threadId: "th-sup-1", role: "supervisor" }],
        },
        { key: "T-11", title: "Direct", stage: "building" },
      ],
      family: [
        row("th-sup-1", "[T-10] supervisor", { status: "running" }),
        row("th-w1", "[T-10] task", { status: "running", parent: "th-sup-1" }),
        row("th-w2", "[T-10] verifier", { status: "waiting", parent: "th-sup-1" }),
        row("th-direct", "[T-11] task", { status: "running", parent: ORCHESTRATOR }),
      ],
      cloudRuns: [cloudRun("T-11-task-1", "T-11")],
      orchestratorThreadId: ORCHESTRATOR,
      driverOf,
      supervisorStatuses: statuses,
    });

    expect(model.lanes.building.map((v) => v.ticket.key)).toEqual(["T-11"]);
    expect(model.lanes.reviewing.map((v) => v.ticket.key)).toEqual(["T-10"]);
    const view = model.lanes.reviewing[0]!;
    expect(view.ticket.pr).toBe(42);
    expect(view.ticket.fixRounds).toBe(1);
    expect(view.supervisor?.rawStage).toBe("building");
    expect(view.supervisor?.status?.step).toBe("Running review lanes (r1)");
    const supCloudAgent = view.agents.find((a) => a.id === "cloud:T-10-reviewer-1");
    expect(supCloudAgent?.parentThreadId).toBe("th-sup-1");
    expect(supCloudAgent?.source === "cloud" && supCloudAgent.orchestratorDown).toBe(false);
    expect(countBuilders(model, ORCHESTRATOR)).toBe(3);
    expect(countSupervisors(model)).toBe(1);
    expect(countCloud(model, Date.parse("2026-12-10T10:05:00Z"))).toEqual({
      live: 2,
      unknown: 0,
    });
    expect(
      supervisorTicketKeysFromFamily([row("th-sup-1", "[T-10] supervisor", { status: "running" })]),
    ).toEqual(new Set(["T-10"]));
    expect(
      liveDescendantThreads(
        [
          row("th-sup-1", "[T-10] supervisor", { status: "running" }),
          row("th-w1", "[T-10] task", { status: "running", parent: "th-sup-1" }),
          row("th-gc", "[T-10] scout", { status: "running", parent: "th-w1" }),
        ],
        "th-sup-1",
      ).map((entry) => entry.threadId),
    ).toEqual(["th-w1", "th-gc"]);
  });
});
