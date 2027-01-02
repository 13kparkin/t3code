import { describe, expect, it } from "vite-plus/test";

import type { CloudRun } from "./cloudRun";
import type { Ticket } from "./ticket";
import {
  applySupervisorOverlay,
  isUserStoppedSupervisor,
  mergeSupervisorRecord,
  parseSupervisorStatus,
  runStopSupervisor,
  SUPERVISOR_HANDOFF_GRACE_MS,
  SUPERVISOR_QUIET_MS,
  supervisorStatusTargets,
  supervisorStuckKey,
  supervisorStuckMessage,
  supervisorStuckReason,
  userStoppedKey,
} from "./supervisorStatus";

const VALID_RUN: CloudRun = {
  id: "T-288-task-1",
  ticket: "T-288",
  role: "task",
  state: "running",
  session: "cse_abc123",
  startedAt: "2027-01-02T10:00:00Z",
  checkedAt: "2027-01-02T10:05:00Z",
  activeAt: "2027-01-02T10:04:00Z",
};

const VALID_STATUS = {
  version: 1,
  ticket: "T-288",
  supervisorThreadId: "th-sup-1",
  phase: "reviewing",
  step: "Running review lanes (r1)",
  fixRound: 1,
  pr: 210,
  headSha: "abcdef1234",
  branch: "feat/supervisor",
  worktreePath: "/work/wt-288",
  cloudRuns: [VALID_RUN],
  updatedAt: "2027-01-02T10:06:00Z",
};

describe("parseSupervisorStatus", () => {
  it("decodes a valid status file including cloudRuns", () => {
    const parsed = parseSupervisorStatus(JSON.stringify(VALID_STATUS), "T-288");
    expect(parsed).toEqual({
      kind: "valid",
      status: VALID_STATUS,
      cloudProblems: [],
    });
  });

  it("rejects non-JSON, wrong version, and ticket mismatch", () => {
    expect(parseSupervisorStatus("{bad", "T-288").kind).toBe("unreadable");
    expect(
      parseSupervisorStatus(JSON.stringify({ ...VALID_STATUS, version: 2 }), "T-288").kind,
    ).toBe("unreadable");
    const mismatch = parseSupervisorStatus(JSON.stringify(VALID_STATUS), "T-999");
    expect(mismatch.kind).toBe("unreadable");
    if (mismatch.kind === "unreadable") expect(mismatch.reason).toContain("expected T-999");
  });

  it("isolates invalid, duplicate, or cross-ticket cloudRuns without dropping the status", () => {
    const parsed = parseSupervisorStatus(
      JSON.stringify({
        ...VALID_STATUS,
        cloudRuns: [
          VALID_RUN,
          VALID_RUN,
          { ...VALID_RUN, id: "T-999-task-1", ticket: "T-999" },
          { id: "broken", state: "running" },
        ],
      }),
      "T-288",
    );
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid") {
      expect(parsed.status.cloudRuns).toEqual([VALID_RUN]);
      expect(parsed.cloudProblems).toHaveLength(3);
    }
  });

  it("retains last good status when a subsequent read is unreadable", () => {
    const first = mergeSupervisorRecord(
      undefined,
      parseSupervisorStatus(JSON.stringify(VALID_STATUS), "T-288"),
    );
    const afterBad = mergeSupervisorRecord(
      first ?? undefined,
      parseSupervisorStatus("{truncated", "T-288"),
    );
    expect(afterBad?.status).toEqual(VALID_STATUS);
    expect(afterBad?.unreadable).toContain("not a JSON object");
  });
});

describe("applySupervisorOverlay", () => {
  const baseTicket: Ticket = {
    key: "T-288",
    title: "Supervisor mode",
    stage: "building",
    fixRounds: 0,
  };

  it.each([
    ["planning", "planned"],
    ["building", "building"],
    ["fixing", "building"],
    ["reviewing", "reviewing"],
    ["verifying", "verifying"],
    ["handoff", "pr"],
    ["blocked", "building"],
  ] as const)("maps phase %s to display stage %s", (phase, expectedStage) => {
    const parsed = parseSupervisorStatus(JSON.stringify({ ...VALID_STATUS, phase }), "T-288");
    if (parsed.kind !== "valid") throw new Error("expected valid status");
    const overlaid = applySupervisorOverlay(baseTicket, parsed.status, "th-sup-1");
    expect(overlaid.stage).toBe(expectedStage);
    expect(overlaid.pr).toBe(210);
    expect(overlaid.headSha).toBe("abcdef1234");
    expect(overlaid.fixRounds).toBe(1);
  });

  it.each(["todo", "awaiting_approval", "merged", "off_path"] as const)(
    "never overrides protected stage %s in tickets.json",
    (stage) => {
      const parsed = parseSupervisorStatus(JSON.stringify(VALID_STATUS), "T-288");
      if (parsed.kind !== "valid") throw new Error("expected valid status");
      const ticket: Ticket = { ...baseTicket, stage };
      expect(applySupervisorOverlay(ticket, parsed.status, "th-sup-1")).toBe(ticket);
    },
  );

  it("ignores status files whose supervisorThreadId does not match the ticket's supervisor", () => {
    const parsed = parseSupervisorStatus(JSON.stringify(VALID_STATUS), "T-288");
    if (parsed.kind !== "valid") throw new Error("expected valid status");
    expect(applySupervisorOverlay(baseTicket, parsed.status, "th-sup-other")).toBe(baseTicket);
  });
});

describe("supervisorStatusTargets", () => {
  const tickets: ReadonlyArray<Pick<Ticket, "key" | "stage" | "threads">> = [
    { key: "T-1", stage: "building" },
    { key: "T-2", stage: "reviewing", threads: [{ threadId: "th-sup", role: "supervisor" }] },
    {
      key: "T-3",
      stage: "awaiting_approval",
      threads: [{ threadId: "th-sup2", role: "supervisor" }],
    },
    { key: "T-4", stage: "merged", threads: [{ threadId: "th-sup3", role: "supervisor" }] },
  ];

  it("watches no tickets on an off board without supervisor threads and keeps watching mid-ticket supervisors", () => {
    expect(supervisorStatusTargets([{ key: "T-1", stage: "building" }], false)).toEqual([]);
    expect(supervisorStatusTargets(tickets, false)).toEqual(["T-2"]);
    expect(supervisorStatusTargets(tickets, true)).toEqual(["T-1", "T-2"]);
  });
});

describe("supervisorStuckReason", () => {
  const baseNow = Date.parse("2027-01-02T10:30:00Z");
  const parsedValid = parseSupervisorStatus(JSON.stringify(VALID_STATUS), "T-288");
  if (parsedValid.kind !== "valid") throw new Error("expected valid status");
  const status = parsedValid.status;

  it("flags a supervisor that ended with no handoff, never wrote status, or stalled in handoff > 5m", () => {
    expect(
      supervisorStuckReason({
        ticketStage: "reviewing",
        supervisor: {
          threadId: "th-sup-1",
          runState: "idle",
          pendingRequest: false,
          updatedAt: "2027-01-02T10:20:00Z",
        },
        workers: [],
        status,
        userStopped: false,
        now: baseNow,
      }),
    ).toContain("Ended at reviewing (r1) without handoff");

    expect(
      supervisorStuckReason({
        ticketStage: "building",
        supervisor: {
          threadId: "th-sup-1",
          runState: "failed",
          pendingRequest: false,
          updatedAt: "2027-01-02T10:20:00Z",
        },
        workers: [],
        status: null,
        userStopped: false,
        now: baseNow,
      }),
    ).toContain("Stopped before writing supervisor-status.json");

    expect(
      supervisorStuckReason({
        ticketStage: "pr",
        supervisor: {
          threadId: "th-sup-1",
          runState: "idle",
          pendingRequest: false,
          updatedAt: "2027-01-02T10:06:00Z",
        },
        workers: [],
        status: { ...status, phase: "handoff", updatedAt: "2027-01-02T10:06:00Z" },
        userStopped: false,
        now: Date.parse("2027-01-02T10:06:00Z") + SUPERVISOR_HANDOFF_GRACE_MS + 1_000,
      }),
    ).toContain("Handoff did not move the ticket");
  });

  it("treats engine interruption as stuck but never flags a user-stopped supervisor", () => {
    const interrupted = {
      ticketStage: "reviewing" as const,
      supervisor: {
        threadId: "th-sup-1",
        runState: "stopped" as const,
        pendingRequest: false,
        updatedAt: "2027-01-02T10:20:00Z",
      },
      workers: [],
      status,
      now: baseNow,
    };
    expect(supervisorStuckReason({ ...interrupted, userStopped: false })).toContain("Stopped at");
    expect(supervisorStuckReason({ ...interrupted, userStopped: true })).toBeNull();
  });

  it("uses 25 minutes as the quiet limit for a live supervisor with no active workers", () => {
    const quietAt = Date.parse("2027-01-02T10:06:00Z") + SUPERVISOR_QUIET_MS;
    const base = {
      ticketStage: "reviewing" as const,
      supervisor: {
        threadId: "th-sup-1",
        runState: "working" as const,
        pendingRequest: false,
        updatedAt: "2027-01-02T10:06:00Z",
      },
      workers: [],
      status,
      userStopped: false,
    };
    expect(supervisorStuckReason({ ...base, now: quietAt })).toBeNull();
    expect(supervisorStuckReason({ ...base, now: quietAt + 1_000 })).toContain("25m+");
  });

  it("builds stable dedupe keys and resume messages", () => {
    const key = supervisorStuckKey({
      threadId: "th-sup-1",
      latestRunId: "run-2",
      statusUpdatedAt: status.updatedAt,
      reason: "Ended without handoff",
    });
    expect(key).toContain("th-sup-1|run-2|");
    expect(
      supervisorStuckMessage({ ticketKey: "T-288", threadId: "th-sup-1", reason: "Ended" }),
    ).toBe(
      "Supervisor stuck: [T-288] supervisor (th-sup-1): Ended. Resume the same thread with t3_thread_send.",
    );
  });
});

describe("runStopSupervisor", () => {
  it("stops the supervisor, retries straggler local workers, deletes schedules, names unstopped cloud runs, marks userStopped, and notifies orchestrator", async () => {
    const stoppedThreads: string[] = [];
    const deletedTasks: string[] = [];
    const marked = new Set<string>();
    const notices: string[] = [];

    const result = await runStopSupervisor(
      {
        stopThread: async (id) => {
          stoppedThreads.push(id);
          if (id === "th-stubborn") throw new Error("timeout");
        },
        listLiveChildren: async () => [
          { threadId: "th-retry-ok", role: "task" },
          { threadId: "th-stubborn", role: "verifier" },
        ],
        listScheduledTasks: async (ids) => (ids.has("th-sup-1") ? ["sched-1"] : []),
        deleteScheduledTask: async (id) => {
          deletedTasks.push(id);
        },
        markUserStopped: (threadId, runId) => {
          marked.add(userStoppedKey(threadId, runId));
        },
        notifyOrchestrator: async (msg) => {
          notices.push(msg);
          return null;
        },
      },
      {
        ticketKey: "T-288",
        supervisorThreadId: "th-sup-1",
        latestRunId: "run-9",
        initialLocalChildren: [
          { threadId: "th-cascaded", role: "reviewer" },
          { threadId: "th-retry-ok", role: "task" },
          { threadId: "th-stubborn", role: "verifier" },
        ],
        liveCloudRuns: [VALID_RUN],
      },
    );

    expect(isUserStoppedSupervisor(marked, "th-sup-1", "run-9")).toBe(true);
    expect(isUserStoppedSupervisor(marked, "th-sup-1", "run-10")).toBe(false);
    expect(stoppedThreads).toEqual(["th-sup-1", "th-retry-ok", "th-stubborn"]);
    expect(deletedTasks).toEqual(["sched-1"]);
    expect(result.stoppedLocalCount).toBe(2);
    expect(result.unstopped).toEqual([
      { id: "th-stubborn", role: "verifier", kind: "local", reason: "timeout" },
      {
        id: "T-288-task-1",
        role: "task",
        kind: "cloud",
        driver: "claudeAgent",
        url: "https://claude.ai/code/session_abc123",
        reason: "External cloud run cannot be stopped from the board",
      },
    ]);
    expect(notices[0]).toContain("Do not auto-resume.");
    expect(notices[0]).toContain("T-288-task-1");
  });
});
