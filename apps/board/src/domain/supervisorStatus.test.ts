import { describe, expect, it } from "vite-plus/test";

import type { CloudRun } from "./cloudRun";
import {
  evaluateReadiness,
  missingKeys,
  parseReviewEvidence,
  reviewEvidenceFileInfo,
  type PrLive,
} from "./readiness";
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

describe("supervised merge gate review evidence (AC10)", () => {
  const greenLive: PrLive = {
    state: "open",
    checksState: "passing",
    mergeability: "mergeable",
    headSha: "abcdef1234567",
    checks: [
      {
        name: "test",
        status: "success",
        description: null,
        url: null,
        required: false,
        placeholder: false,
        runningSince: null,
      },
    ],
    url: "https://github.com/acme/app/pull/42",
    size: null,
  };
  const baseTicket: Ticket = {
    key: "T-288",
    title: "Supervised",
    stage: "pr",
    pr: 42,
    headSha: "abcdef1234567",
    threads: [{ threadId: "th-sup-1", role: "supervisor" }],
    verdicts: [{ role: "reviewer", p0: 0, p1: 0 }],
    fixRounds: 1,
  };
  const evalSupervised = (fields: Partial<Parameters<typeof evaluateReadiness>[0]>) =>
    evaluateReadiness({
      ticket: baseTicket,
      tickets: [baseTicket],
      evidence: ["artifacts/T-288/readme-check.txt", "artifacts/T-288/review-ponytail-r1.md"],
      live: greenLive,
      ciLocal: null,
      smoke: { kind: "read", surface: "T3 browser", flagged: [] },
      reviewEnabled: true,
      supervised: true,
      reviewEvidence: [],
      mergeOrderNote: null,
      reviewRoles: new Set(["reviewer", "security-reviewer"]),
      now: Date.parse("2027-01-02T12:00:00Z"),
      ...fields,
    });

  it("parses review-<lane>-r<n>.md headers and ignores cloud copies", () => {
    expect(reviewEvidenceFileInfo("artifacts/T-288/review-ponytail-review-r1.md")).toEqual({
      lane: "ponytail-review",
      round: 1,
    });
    expect(
      reviewEvidenceFileInfo("artifacts/T-288/cloud/T-288-rev-1/files/review-ponytail-r1.md"),
    ).toBeNull();
    expect(
      parseReviewEvidence(
        "ponytail-review",
        "Head: abcdef1234567\nRound: 1\nFindings: P0=0 P1=0 P2=2 P3=1\n\nAll clear.",
      ),
    ).toEqual({
      kind: "read",
      lane: "ponytail-review",
      headSha: "abcdef1234567",
      round: 1,
      p0: 0,
      p1: 0,
      p2: 2,
      p3: 1,
    });
    expect(parseReviewEvidence("ponytail-review", "No header here").kind).toBe("unreadable");
  });

  it("blocks merge when a supervised ticket lacks review files, has stale head, or has unresolved P1", () => {
    expect(missingKeys(evalSupervised({ reviewEvidence: [] }))).toEqual([
      "reviews_fixed",
      "delta_rereviewed",
    ]);
    const stale = parseReviewEvidence(
      "ponytail-review",
      "Head: 1111111\nRound: 1\nFindings: P0=0 P1=0",
    );
    expect(missingKeys(evalSupervised({ reviewEvidence: [stale] }))).toEqual([
      "reviews_fixed",
      "delta_rereviewed",
    ]);
    const dirty = parseReviewEvidence(
      "ponytail-review",
      "Head: abcdef1234567\nRound: 1\nFindings: P0=0 P1=1",
    );
    expect(missingKeys(evalSupervised({ reviewEvidence: [dirty] }))).toEqual(["reviews_fixed"]);
  });

  it("passes with clean review files at PR head even when another lane was skipped and when fix round was cloud-reviewed", () => {
    // Only ponytail-review ran (e.g. security-audit and test-evidence-review were skipped by rule); r0 had P1, r1 is clean at PR head.
    const r0 = parseReviewEvidence(
      "ponytail-review",
      "Head: 9999999\nRound: 0\nFindings: P0=0 P1=1",
    );
    const r1 = parseReviewEvidence(
      "ponytail-review",
      "Head: abcdef1234567\nRound: 1\nFindings: P0=0 P1=0 P2=1",
    );
    expect(missingKeys(evalSupervised({ reviewEvidence: [r0, r1] }))).toEqual([]);
  });

  it("omits reviews_fixed, delta_rereviewed, and quality_passes on a supervised ticket when review templates are off, while still checking smoke_named", () => {
    const conditions = evalSupervised({
      ticket: { ...baseTicket, verdicts: [], fixRounds: 0 },
      reviewEnabled: false,
      checks: ["crap", "blind"],
      quality: null,
      blind: null,
      reviewEvidence: [],
    });
    expect(conditions.map((c) => c.key)).toEqual([
      "ci_green",
      "readmes_pass",
      "parent_ready",
      "smoke_named",
    ]);
    expect(missingKeys(conditions)).toEqual([]);

    const noSmoke = evalSupervised({
      ticket: { ...baseTicket, verdicts: [], fixRounds: 0 },
      reviewEnabled: false,
      reviewEvidence: [],
      smoke: null,
    });
    expect(missingKeys(noSmoke)).toEqual(["smoke_named"]);
  });

  it("tells the orchestrator to take a late handoff instead of resuming the finished supervisor", () => {
    const lateMessage = supervisorStuckMessage({
      ticketKey: "T-288",
      threadId: "sup-1",
      reason: "Handoff did not move the ticket after 5m",
    });
    expect(lateMessage).toContain("Take the handoff now");
    expect(lateMessage).not.toContain("t3_thread_send");
  });

  it("reports a board.json write failure in stopSaveError while still stopping the supervisor", async () => {
    const stopped: string[] = [];
    const result = await runStopSupervisor(
      {
        stopThread: async (id) => void stopped.push(id),
        listLiveChildren: async () => [],
        markUserStopped: async () => "disk full",
      },
      {
        ticketKey: "T-288",
        supervisorThreadId: "sup-1",
        latestRunId: "run-1",
        initialLocalChildren: [],
        liveCloudRuns: [],
      },
    );
    expect([stopped, result.stopSaveError]).toEqual([["sup-1"], "disk full"]);
  });
});
