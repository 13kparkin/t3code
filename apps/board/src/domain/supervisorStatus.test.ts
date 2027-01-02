import { describe, expect, it } from "vite-plus/test";

import type { Ticket } from "./ticket";
import {
  applySupervisorOverlay,
  mergeSupervisorRecord,
  parseSupervisorStatus,
  supervisorStatusTargets,
} from "./supervisorStatus";

const VALID_RUN = {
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
