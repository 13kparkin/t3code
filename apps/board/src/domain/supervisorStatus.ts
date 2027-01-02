import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { Instant, Text } from "./board";
import { CloudRun, cloudRunDriver, cloudRunLink, UNKNOWN_AFTER_MS } from "./cloudRun";
import { SUPERVISOR_ROLE } from "./roleRegistry";
import type { Ticket, TicketStage } from "./ticket";

export const SUPERVISOR_STATUS_FILE = "supervisor-status.json";

export const SUPERVISOR_PHASES = [
  "planning",
  "building",
  "reviewing",
  "fixing",
  "verifying",
  "handoff",
  "blocked",
] as const;
export type SupervisorPhase = (typeof SUPERVISOR_PHASES)[number];

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const optional = Schema.optionalKey;

const SupervisorStatusCore = Schema.Struct({
  version: Schema.Literal(1),
  ticket: Text,
  supervisorThreadId: Text,
  phase: Schema.Literals(SUPERVISOR_PHASES),
  step: Text.check(Schema.isMaxLength(160)),
  fixRound: Count,
  pr: optional(Schema.Union([Count, Text])),
  headSha: optional(Text),
  branch: optional(Text),
  worktreePath: optional(Text),
  blocker: optional(Text),
  updatedAt: Instant,
});

export const SupervisorStatus = Schema.Struct({
  ...SupervisorStatusCore.fields,
  cloudRuns: optional(Schema.Array(CloudRun)),
});
export type SupervisorStatus = typeof SupervisorStatus.Type;

export type ParsedSupervisorStatus =
  | {
      readonly kind: "valid";
      readonly status: SupervisorStatus;
      readonly cloudProblems: ReadonlyArray<string>;
    }
  | {
      readonly kind: "unreadable";
      readonly reason: string;
    };

/** What the board retains per ticket across polls: the latest readable status plus any current parse error. */
export interface SupervisorStatusRecord {
  readonly status: SupervisorStatus | null;
  readonly unreadable: string | null;
  readonly cloudProblems: ReadonlyArray<string>;
}

/** Supervisor summary exposed on `TicketView` for desktop and phone screens. */
export interface SupervisorSummary {
  readonly threadId: string;
  readonly status: SupervisorStatus | null;
  readonly unreadable: string | null;
}

const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
const decodeJsonObject = Schema.decodeUnknownResult(Schema.fromJsonString(JsonObject));
const decodeCore = Schema.decodeUnknownResult(SupervisorStatusCore);
const decodeCloudRun = Schema.decodeUnknownResult(CloudRun);
const decodeRunId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();
const MAX_CLOUD_PROBLEMS = 5;

const formatError = (error: Schema.SchemaError) =>
  formatIssues(error.issue)
    .issues.map((issue) => `${issue.path?.join(".") || "(file)"} ${issue.message}`)
    .join("; ");

/** Safely decodes `artifacts/<ticket>/supervisor-status.json`. One bad cloud run hides only itself. */
export function parseSupervisorStatus(
  text: string,
  expectedTicket?: string,
): ParsedSupervisorStatus {
  const object = decodeJsonObject(text);
  if (Result.isFailure(object)) {
    return { kind: "unreadable", reason: `${SUPERVISOR_STATUS_FILE} is not a JSON object` };
  }
  const { cloudRuns: rawRuns, ...coreInput } = object.success;
  const decodedCore = decodeCore(coreInput, { errors: "all" });
  if (Result.isFailure(decodedCore)) {
    return {
      kind: "unreadable",
      reason: `${SUPERVISOR_STATUS_FILE} is invalid: ${formatError(decodedCore.failure)}`,
    };
  }
  const core = decodedCore.success;
  if (expectedTicket !== undefined && core.ticket !== expectedTicket) {
    return {
      kind: "unreadable",
      reason: `${SUPERVISOR_STATUS_FILE} names ticket ${core.ticket}, expected ${expectedTicket}`,
    };
  }

  const cloudProblems: string[] = [];
  let cloudRuns: ReadonlyArray<CloudRun> | undefined;
  if (rawRuns !== undefined) {
    if (!Array.isArray(rawRuns)) {
      cloudProblems.push(`${SUPERVISOR_STATUS_FILE} cloudRuns is not an array`);
    } else {
      const validRuns: CloudRun[] = [];
      rawRuns.forEach((entry, index) => {
        const id = Option.match(decodeRunId(entry), {
          onNone: () => `#${index}`,
          onSome: (named) => named.id.slice(0, 40),
        });
        const recordProblem = (why: string) => {
          if (cloudProblems.length < MAX_CLOUD_PROBLEMS) {
            cloudProblems.push(`${SUPERVISOR_STATUS_FILE} cloudRuns "${id}" ${why}`);
          }
        };
        const decoded = decodeCloudRun(entry, { errors: "all" });
        if (Result.isFailure(decoded)) {
          recordProblem(formatError(decoded.failure));
        } else if (decoded.success.ticket !== core.ticket) {
          recordProblem(`names ticket ${decoded.success.ticket}, expected ${core.ticket}`);
        } else if (validRuns.some((run) => run.id === decoded.success.id)) {
          recordProblem("id is used by an earlier record");
        } else {
          validRuns.push(decoded.success);
        }
      });
      cloudRuns = validRuns;
    }
  }

  return {
    kind: "valid",
    status: cloudRuns === undefined ? core : { ...core, cloudRuns },
    cloudProblems,
  };
}

/** Merges a new parse result with the last kept record so an unreadable write never drops last good state. */
export function mergeSupervisorRecord(
  previous: SupervisorStatusRecord | undefined,
  parsed: ParsedSupervisorStatus | null,
): SupervisorStatusRecord | null {
  if (parsed === null) return null;
  if (parsed.kind === "valid") {
    return { status: parsed.status, unreadable: null, cloudProblems: parsed.cloudProblems };
  }
  return {
    status: previous?.status ?? null,
    unreadable: parsed.reason,
    cloudProblems: previous?.cloudProblems ?? [],
  };
}

/** Stages in `tickets.json` where `supervisor-status.json` may overlay live display state. */
export const SUPERVISOR_OVERLAY_STAGES: ReadonlySet<TicketStage> = new Set([
  "planned",
  "building",
  "reviewing",
  "verifying",
  "pr",
]);

export const SUPERVISOR_PHASE_STAGE = {
  planning: "planned",
  building: "building",
  reviewing: "reviewing",
  fixing: "building",
  verifying: "verifying",
  handoff: "pr",
} as const satisfies Record<Exclude<SupervisorPhase, "blocked">, TicketStage>;

/**
 * Lays a matching supervisor's live progress over its ticket for display. Never moves a ticket
 * into `awaiting_approval`, `merged`, `todo`, or `off_path`, and never overrides those stages
 * once `tickets.json` holds them.
 */
export function applySupervisorOverlay(
  ticket: Ticket,
  status: SupervisorStatus | null,
  supervisorThreadId: string | null,
): Ticket {
  if (
    status === null ||
    supervisorThreadId === null ||
    !SUPERVISOR_OVERLAY_STAGES.has(ticket.stage) ||
    status.ticket !== ticket.key ||
    status.supervisorThreadId !== supervisorThreadId
  ) {
    return ticket;
  }
  const stage: TicketStage =
    status.phase === "blocked" ? ticket.stage : SUPERVISOR_PHASE_STAGE[status.phase];
  const fixRounds = Math.max(ticket.fixRounds ?? 0, status.fixRound);
  return {
    ...ticket,
    stage,
    ...(status.pr === undefined ? {} : { pr: status.pr }),
    ...(status.headSha === undefined ? {} : { headSha: status.headSha }),
    ...(status.branch === undefined ? {} : { branch: status.branch }),
    ...(status.worktreePath === undefined ? {} : { worktreePath: status.worktreePath }),
    ...(fixRounds > 0 || ticket.fixRounds !== undefined ? { fixRounds } : {}),
  };
}

export const supervisorStatusRelativePath = (ticketKey: string) =>
  `artifacts/${ticketKey}/${SUPERVISOR_STATUS_FILE}`;

export const supervisorStatusTargets = (
  tickets: ReadonlyArray<Pick<Ticket, "key" | "stage" | "threads">>,
  supervisorsEnabled: boolean,
  supervisorTicketKeys?: ReadonlySet<string>,
): ReadonlyArray<string> =>
  tickets
    .filter(
      (ticket) =>
        SUPERVISOR_OVERLAY_STAGES.has(ticket.stage) &&
        (supervisorsEnabled ||
          (ticket.threads?.some((entry) => entry.role === SUPERVISOR_ROLE) ?? false) ||
          (supervisorTicketKeys?.has(ticket.key) ?? false)),
    )
    .map((ticket) => ticket.key);

/** Quiet limit matching a cloud run's Unknown threshold (25 minutes). */
export const SUPERVISOR_QUIET_MS = UNKNOWN_AFTER_MS;
/** Grace window after writing `handoff` before flagging that the ticket did not advance. */
export const SUPERVISOR_HANDOFF_GRACE_MS = 5 * 60_000;

export const userStoppedKey = (threadId: string, latestRunId: string | null) =>
  `${threadId}:${latestRunId ?? ""}`;

export const isUserStoppedSupervisor = (
  stopped: ReadonlySet<string>,
  threadId: string,
  latestRunId: string | null,
): boolean => stopped.has(userStoppedKey(threadId, latestRunId));

export interface SupervisorStuckInput {
  readonly ticketStage: TicketStage;
  readonly supervisor: {
    readonly threadId: string;
    readonly runState: "working" | "waiting" | "idle" | "failed" | "stopped";
    readonly pendingRequest: boolean;
    readonly updatedAt: string;
  };
  readonly workers: ReadonlyArray<{
    readonly source: "thread" | "cloud";
    readonly runState: "working" | "waiting" | "idle" | "failed" | "stopped";
    readonly unknown?: boolean;
    readonly updatedAt: string;
  }>;
  readonly status: SupervisorStatus | null;
  readonly userStopped: boolean;
  readonly now: number;
}

const isLiveState = (state: SupervisorStuckInput["supervisor"]["runState"]) =>
  state === "working" || state === "waiting";

export const SUPERVISOR_HANDOFF_LATE_REASON = "Handoff did not move the ticket after 5m";

/**
 * Returns why a supervisor is stuck, or null when it is healthy, waiting on the user, blocked,
 * or explicitly stopped by the user. Engine interruptions (`stopped` without `userStopped`)
 * still count as stuck.
 */
export function supervisorStuckReason(input: SupervisorStuckInput): string | null {
  const { ticketStage, supervisor, workers, status, userStopped, now } = input;
  if (userStopped) return null;
  if (!SUPERVISOR_OVERLAY_STAGES.has(ticketStage)) return null;
  if (supervisor.pendingRequest) return null;
  if (status?.phase === "blocked") return null;

  if (status?.phase === "handoff") {
    const handoffAgeMs = now - Date.parse(status.updatedAt);
    return handoffAgeMs > SUPERVISOR_HANDOFF_GRACE_MS ? SUPERVISOR_HANDOFF_LATE_REASON : null;
  }

  const liveLocal = workers.some((w) => w.source === "thread" && isLiveState(w.runState));
  const freshCloud = workers.some(
    (w) => w.source === "cloud" && isLiveState(w.runState) && w.unknown !== true,
  );
  const lastActivityMs = Math.max(
    Date.parse(supervisor.updatedAt) || 0,
    status === null ? 0 : Date.parse(status.updatedAt) || 0,
    ...workers.map((w) => Date.parse(w.updatedAt) || 0),
  );
  const quiet = now - lastActivityMs > SUPERVISOR_QUIET_MS;

  if (!isLiveState(supervisor.runState)) {
    if (status === null) return "Stopped before writing supervisor-status.json";
    const roundSuffix = status.fixRound > 0 ? ` (r${status.fixRound})` : "";
    if (supervisor.runState === "failed" || supervisor.runState === "stopped") {
      return `Stopped at ${status.phase}${roundSuffix} without handoff`;
    }
    if (!liveLocal && !freshCloud) {
      return `Ended at ${status.phase}${roundSuffix} without handoff`;
    }
    return quiet ? `Quiet for 25m+ after ending at ${status.phase}${roundSuffix}` : null;
  }

  if (!liveLocal && !freshCloud && quiet) {
    return status === null
      ? "Never wrote supervisor-status.json (25m+)"
      : `No update for 25m+ at ${status.phase}`;
  }
  return null;
}

export const supervisorStuckKey = (params: {
  readonly threadId: string;
  readonly latestRunId: string | null;
  readonly statusUpdatedAt: string | null;
  readonly reason: string;
}) =>
  `${params.threadId}|${params.latestRunId ?? ""}|${params.statusUpdatedAt ?? ""}|${params.reason}`;

export const supervisorStuckMessage = (params: {
  readonly ticketKey: string;
  readonly threadId: string;
  readonly reason: string;
}) =>
  params.reason === SUPERVISOR_HANDOFF_LATE_REASON
    ? `Supervisor handoff pending: [${params.ticketKey}] supervisor (${params.threadId}): ${params.reason}. Take the handoff now: check the evidence files and move the ticket.`
    : `Supervisor stuck: [${params.ticketKey}] supervisor (${params.threadId}): ${params.reason}. Resume the same thread with t3_thread_send.`;

export interface UnstoppedWorker {
  readonly id: string;
  readonly role: string;
  readonly kind: "local" | "cloud";
  readonly driver?: string | null;
  readonly url?: string | null;
  readonly reason: string;
}

export interface StopSupervisorResult {
  readonly ticketKey: string;
  readonly supervisorThreadId: string;
  readonly stoppedLocalCount: number;
  readonly unstopped: ReadonlyArray<UnstoppedWorker>;
  readonly stopSaveError: string | null;
  readonly noticeError: string | null;
}

export const supervisorStoppedMessage = (params: {
  readonly ticketKey: string;
  readonly threadId: string;
  readonly unstopped: ReadonlyArray<UnstoppedWorker>;
}) => {
  const extra =
    params.unstopped.length === 0
      ? ""
      : ` Could not stop: ${params.unstopped.map((worker) => `${worker.id} (${worker.role}, ${worker.kind})`).join(", ")}.`;
  return `Supervisor stopped: [${params.ticketKey}] supervisor (${params.threadId}) was stopped by the user. Do not auto-resume.${extra}`;
};

export interface StopSupervisorPorts {
  readonly stopThread: (threadId: string) => Promise<void>;
  readonly listLiveChildren: (
    supervisorThreadId: string,
  ) => Promise<ReadonlyArray<{ readonly threadId: string; readonly role: string }>>;
  readonly listScheduledTasks?: (threadIds: ReadonlySet<string>) => Promise<ReadonlyArray<string>>;
  readonly deleteScheduledTask?: (taskId: string) => Promise<void>;
  readonly markUserStopped: (
    threadId: string,
    latestRunId: string | null,
  ) => Promise<string | null> | string | null | Promise<void> | void;
  readonly notifyOrchestrator?: (message: string) => Promise<string | null>;
}

export interface StopSupervisorTarget {
  readonly ticketKey: string;
  readonly supervisorThreadId: string;
  readonly latestRunId: string | null;
  readonly initialLocalChildren: ReadonlyArray<{
    readonly threadId: string;
    readonly role: string;
  }>;
  readonly liveCloudRuns: ReadonlyArray<CloudRun>;
}

/**
 * Stops a supervisor and its local workers, cleans bound schedules, retries any straggler local
 * workers, names every worker it could not stop, and records the user stop so auto-resume skips it.
 */
export async function runStopSupervisor(
  ports: StopSupervisorPorts,
  target: StopSupervisorTarget,
): Promise<StopSupervisorResult> {
  let stopSaveError: string | null = null;
  try {
    const saved = await ports.markUserStopped(target.supervisorThreadId, target.latestRunId);
    if (saved != null && saved !== "") stopSaveError = saved;
  } catch (error) {
    stopSaveError = error instanceof Error ? error.message : String(error);
  }
  const unstopped: UnstoppedWorker[] = [];
  let stoppedLocalCount = 0;

  const initialChildren = new Map(
    target.initialLocalChildren.map((child) => [child.threadId, child]),
  );

  try {
    await ports.stopThread(target.supervisorThreadId);
  } catch (error) {
    unstopped.push({
      id: target.supervisorThreadId,
      role: SUPERVISOR_ROLE,
      kind: "local",
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  if (ports.listScheduledTasks !== undefined && ports.deleteScheduledTask !== undefined) {
    const familyIds = new Set([target.supervisorThreadId, ...initialChildren.keys()]);
    const taskIds = await ports.listScheduledTasks(familyIds).catch(() => []);
    for (const taskId of taskIds) {
      await ports.deleteScheduledTask(taskId).catch(() => undefined);
    }
  }

  const remaining = await ports.listLiveChildren(target.supervisorThreadId).catch(() => []);
  const remainingIds = new Set(remaining.map((child) => child.threadId));
  for (const childId of initialChildren.keys()) {
    if (!remainingIds.has(childId)) stoppedLocalCount += 1;
  }

  for (const straggler of remaining) {
    try {
      await ports.stopThread(straggler.threadId);
      stoppedLocalCount += 1;
    } catch (error) {
      unstopped.push({
        id: straggler.threadId,
        role: straggler.role,
        kind: "local",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  for (const run of target.liveCloudRuns) {
    if (run.state !== "starting" && run.state !== "running") continue;
    unstopped.push({
      id: run.id,
      role: run.role,
      kind: "cloud",
      driver: cloudRunDriver(run),
      url: cloudRunLink(run)?.url ?? null,
      reason: "External cloud run cannot be stopped from the board",
    });
  }

  let noticeError: string | null = null;
  if (ports.notifyOrchestrator !== undefined) {
    try {
      noticeError = await ports.notifyOrchestrator(
        supervisorStoppedMessage({
          ticketKey: target.ticketKey,
          threadId: target.supervisorThreadId,
          unstopped,
        }),
      );
    } catch (error) {
      noticeError = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    ticketKey: target.ticketKey,
    supervisorThreadId: target.supervisorThreadId,
    stoppedLocalCount,
    unstopped,
    stopSaveError,
    noticeError,
  };
}
