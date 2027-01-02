import { describe, expect, it } from "vite-plus/test";

import type { CloudRun } from "../domain/cloudRun";
import type { AgentView, ThreadAgentView, RunState } from "../state/boardModel";
import {
  newestAgent,
  orchestratorStatus,
  shouldAutoStop,
  supervisorStepLine,
  supervisorStopNote,
  ticketCardStatus,
  ticketStatus,
} from "./ticketStatus";

const agent = (
  threadId: string,
  runState: RunState,
  extra: Partial<ThreadAgentView> = {},
): ThreadAgentView => ({
  source: "thread",
  id: threadId,
  threadId,
  title: threadId,
  role: "builder",
  registered: true,
  outsideRegistry: false,
  ticketKey: null,
  driver: null,
  model: null,
  runState,
  pendingRequest: false,
  waitingOnChildren: false,
  latestRunId: null,
  branch: null,
  parentThreadId: null,
  round: null,
  updatedAt: "2026-11-20T10:00:00.000Z",
  ...extra,
});

const LATER = "2026-11-21T10:00:00.000Z";

const cloud = (run: CloudRun, orchestratorDown: boolean): AgentView => {
  const { threadId: _thread, ...fields } = agent(
    run.id,
    run.state === "running" ? "working" : "waiting",
  );
  return { ...fields, source: "cloud", run, orchestratorDown };
};
const cloudBase = {
  id: "T-1-task-1",
  ticket: "T-1",
  role: "task",
  startedAt: LATER,
  checkedAt: LATER,
};

describe("a card's status", () => {
  it.each([
    [[], null],
    [[agent("a", "idle"), agent("b", "stopped")], "Stopped"],
    [[agent("a", "idle"), agent("b", "working")], "Working"],
    [[agent("a", "idle"), agent("b", "waiting")], "Working"],
    [[agent("a", "working"), agent("b", "failed")], "Working"],
    [[agent("a", "failed"), agent("b", "idle", { updatedAt: LATER })], "Stopped"],
    [[agent("a", "idle"), agent("b", "failed", { updatedAt: LATER })], "Failed"],
    [[agent("a", "failed"), agent("b", "idle", { pendingRequest: true })], "Waiting on you"],
    [[cloud({ ...cloudBase, state: "blocked", reason: "usage limit" }, false)], "Idle"],
    [[cloud({ ...cloudBase, state: "running", session: "cse_1", activeAt: LATER }, true)], "Idle"],
  ])(
    "Given agents %#, when read, then a live state wins, else the newest agent's",
    (agents, word) => {
      expect(ticketStatus(agents, 0)?.word ?? null).toBe(word);
    },
  );

  it("Given agents updated at different times, when read, then the newest is named", () => {
    const later = agent("b", "idle", { updatedAt: "2026-11-21T10:00:00.000Z" });
    expect(newestAgent([agent("a", "idle"), later, agent("c", "idle")])).toBe(later);
    expect(newestAgent([])).toBeUndefined();
  });
});

describe("which agents the board stops", () => {
  const now = Date.parse("2026-11-20T10:10:00.000Z");
  const ran = { latestRunId: "run-1", updatedAt: "2026-11-20T10:09:00.000Z" };
  it.each([
    { name: "a finished run", agent: agent("a", "idle", ran), stop: true },
    { name: "a failed run", agent: agent("a", "failed", ran), stop: true },
    { name: "the orchestrator", agent: agent("orch", "idle", ran), stop: false },
    { name: "a working run", agent: agent("a", "working", ran), stop: false },
    {
      name: "a question",
      agent: agent("a", "idle", { ...ran, pendingRequest: true }),
      stop: false,
    },
    {
      name: "children",
      agent: agent("a", "idle", { ...ran, waitingOnChildren: true }),
      stop: false,
    },
    { name: "no run yet", agent: agent("a", "idle"), stop: false },
    {
      name: "a run the engine already released",
      agent: agent("a", "idle", { latestRunId: "run-1", updatedAt: "2026-11-20T09:30:00.000Z" }),
      stop: false,
    },
  ])("Given $name, then stop is $stop", ({ agent: subject, stop }) => {
    expect(shouldAutoStop(subject, "orch", now)).toBe(stop);
  });

  it("never auto-stops a supervisor on an unfinished ticket or before its stage is known, and allows auto-stop once finished", () => {
    const sup = agent("sup-1", "idle", { ...ran, role: "supervisor", ticketKey: "T-288" });
    expect(shouldAutoStop(sup, "orch", now)).toBe(false);
    expect(shouldAutoStop(sup, "orch", now, null)).toBe(false);
    expect(shouldAutoStop(sup, "orch", now, "building")).toBe(false);
    expect(shouldAutoStop(sup, "orch", now, "reviewing")).toBe(false);
    expect(shouldAutoStop(sup, "orch", now, "pr")).toBe(false);
    expect(shouldAutoStop(sup, "orch", now, "awaiting_approval")).toBe(true);
    expect(shouldAutoStop(sup, "orch", now, "merged")).toBe(true);
  });
});

describe("the orchestrator's status", () => {
  const now = Date.parse("2026-11-20T10:10:00.000Z");
  it.each([
    { threadId: null, row: undefined, word: "Not started" },
    { threadId: "orch", row: undefined, word: "Connecting" },
    { threadId: "orch", row: agent("orch", "idle"), word: "Stopped" },
    { threadId: "orch", row: agent("orch", "working"), word: "Working" },
    { threadId: "orch", row: agent("orch", "idle", { waitingOnChildren: true }), word: "Idle" },
  ])("Given thread $threadId, then it reads $word", ({ threadId, row, word }) => {
    expect(orchestratorStatus(threadId, row, now)).toBe(word);
  });
});

describe("supervised card presentation", () => {
  const now = Date.parse("2026-11-20T10:40:00.000Z");

  it("shows Stuck on a card when a supervisor stops early on an unfinished ticket, and keeps Stopped when user-stopped", () => {
    const sup = agent("sup-1", "stopped", {
      role: "supervisor",
      ticketKey: "T-288",
      latestRunId: "run-1",
      updatedAt: "2026-11-20T10:10:00.000Z",
    });
    const view = {
      ticket: { key: "T-288", title: "Supervisor", stage: "building" as const },
      agents: [sup],
    };
    expect(ticketCardStatus(view, new Map(), now)).toEqual({
      word: "Stuck",
      tone: "bg-amber-400",
    });
    expect(ticketCardStatus(view, new Map([["sup-1", "run-1"]]), now)).toEqual({
      word: "Stopped",
      tone: "bg-faint",
    });
  });

  it("formats step with optional fix round and formats the unstopped workers note", () => {
    expect(supervisorStepLine({ step: "reviewing", fixRound: 0 })).toBe("reviewing");
    expect(supervisorStepLine({ step: "fixing P1 findings", fixRound: 2 })).toBe(
      "fixing P1 findings · r2",
    );
    expect(
      supervisorStopNote({
        ticketKey: "T-288",
        supervisorThreadId: "sup-1",
        stoppedLocalCount: 1,
        unstopped: [],
        stopSaveError: null,
        noticeError: null,
      }),
    ).toBeNull();
    expect(
      supervisorStopNote({
        ticketKey: "T-288",
        supervisorThreadId: "sup-1",
        stoppedLocalCount: 0,
        unstopped: [{ id: "sup-1", role: "supervisor", kind: "local", reason: "rpc offline" }],
        stopSaveError: null,
        noticeError: null,
      }),
    ).toBe("Could not stop supervisor: rpc offline.");
    expect(
      supervisorStopNote({
        ticketKey: "T-288",
        supervisorThreadId: "sup-1",
        stoppedLocalCount: 2,
        unstopped: [
          {
            id: "T-288-rev-1",
            role: "review-security",
            kind: "cloud",
            reason: "cloud runs cannot be cancelled from the board",
          },
          { id: "child-9", role: "builder", kind: "local", reason: "stop failed" },
        ],
        stopSaveError: null,
        noticeError: null,
      }),
    ).toBe(
      "Stopped supervisor & 2 local workers. Could not stop: T-288-rev-1 (review-security), child-9 (builder).",
    );
  });
});
