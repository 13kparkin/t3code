import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { Instant, Text } from "./board";
import { CloudRun, UNKNOWN_AFTER_MS } from "./cloudRun";
import { SUPERVISOR_ROLE } from "./roleRegistry";
import { safeId, safeTicket, STOP_IN_FLIGHT } from "./supervisorStop";
import type { Ticket, TicketStage } from "./ticket";

export {
  mergeStoppedMaps,
  runStopSupervisor,
  STOP_IN_FLIGHT,
  stopResultKey,
  supervisorStoppedMessage,
  withSessionStop,
  type PostStopFamilyState,
  type StopSupervisorPorts,
  type StopSupervisorResult,
  type StopSupervisorTarget,
  type UnstoppedWorker,
} from "./supervisorStop";

export const SUPERVISOR_STATUS_FILE = "supervisor-status.json";
export const MAX_STATUS_BYTES = 64 * 1024;
export const MAX_SUPERVISOR_CLOUD_RUNS = 20;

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
const PrNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const HeadSha = Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,40}$/i));
const optional = Schema.optionalKey;

const SupervisorStatusCore = Schema.Struct({
  version: Schema.Literal(1),
  ticket: Text.check(Schema.isMaxLength(80)),
  supervisorThreadId: Text.check(Schema.isMaxLength(250)),
  phase: Schema.Literals(SUPERVISOR_PHASES),
  step: Text.check(Schema.isMaxLength(160)),
  fixRound: Count,
  pr: optional(PrNumber),
  headSha: optional(HeadSha),
  branch: optional(Text.check(Schema.isMaxLength(300))),
  worktreePath: optional(Text.check(Schema.isMaxLength(500))),
  blocker: optional(Text.check(Schema.isMaxLength(500))),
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
  /** The ticket's own stage from `tickets.json`, before the supervisor overlay. */
  readonly rawStage: TicketStage;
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
  if (text.length > MAX_STATUS_BYTES) {
    return {
      kind: "unreadable",
      reason: `${SUPERVISOR_STATUS_FILE} exceeds ${MAX_STATUS_BYTES} bytes`,
    };
  }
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
    } else if (rawRuns.length > MAX_SUPERVISOR_CLOUD_RUNS) {
      return {
        kind: "unreadable",
        reason: `${SUPERVISOR_STATUS_FILE} has more than ${MAX_SUPERVISOR_CLOUD_RUNS} cloudRuns`,
      };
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

export type SupervisorStatusRead =
  | { readonly ticketKey: string; readonly kind: "missing" }
  | { readonly ticketKey: string; readonly kind: "text"; readonly text: string }
  | { readonly ticketKey: string; readonly kind: "unreadable"; readonly reason: string };

/** Merges one poll batch of status-file reads into the retained per-ticket map, shared by desktop and phone. */
export function nextSupervisorRecords(
  prev: ReadonlyMap<string, SupervisorStatusRecord>,
  targets: ReadonlyArray<string>,
  reads: ReadonlyArray<SupervisorStatusRead>,
) {
  const next = new Map<string, SupervisorStatusRecord>();
  for (const ticketKey of targets) {
    const existing = prev.get(ticketKey);
    if (existing !== undefined) next.set(ticketKey, existing);
  }
  let changed = next.size !== prev.size;
  for (const read of reads) {
    const before = next.get(read.ticketKey);
    const parsed: ParsedSupervisorStatus | null =
      read.kind === "missing"
        ? null
        : read.kind === "unreadable"
          ? { kind: "unreadable", reason: read.reason }
          : parseSupervisorStatus(read.text, read.ticketKey);
    const merged = mergeSupervisorRecord(before, parsed);
    if (merged === null) {
      if (next.delete(read.ticketKey)) changed = true;
    } else {
      if (JSON.stringify(before) !== JSON.stringify(merged)) changed = true;
      next.set(read.ticketKey, merged);
    }
  }
  return { next: changed ? next : prev, changed };
}

export const supervisorStatusTargets = (
  tickets: ReadonlyArray<Pick<Ticket, "key" | "stage" | "threads">>,
  supervisorTicketKeys?: ReadonlySet<string>,
): ReadonlyArray<string> =>
  tickets
    .filter(
      (ticket) =>
        SUPERVISOR_OVERLAY_STAGES.has(ticket.stage) &&
        ((ticket.threads?.some((entry) => entry.role === SUPERVISOR_ROLE) ?? false) ||
          (supervisorTicketKeys?.has(ticket.key) ?? false)),
    )
    .map((ticket) => ticket.key);

/** Quiet limit matching a cloud run's Unknown threshold (25 minutes). */
export const SUPERVISOR_QUIET_MS = UNKNOWN_AFTER_MS;
/** Grace window after writing `handoff` before flagging that the ticket did not advance. */
export const SUPERVISOR_HANDOFF_GRACE_MS = 5 * 60_000;

/** Holds while `recorded` is `"*"` or matches `latestRunId`; a live supervisor is never stopped. */
export const isUserStoppedSupervisor = (
  stopped: ReadonlyMap<string, string>,
  supervisor: {
    readonly threadId: string;
    readonly runState: SupervisorStuckInput["supervisor"]["runState"];
    readonly latestRunId: string | null;
  },
): boolean => {
  if (supervisor.runState === "working" || supervisor.runState === "waiting") return false;
  const recorded = stopped.get(supervisor.threadId);
  if (recorded === undefined) return false;
  return recorded === STOP_IN_FLIGHT || recorded === (supervisor.latestRunId ?? "");
};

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
    if (isLiveState(supervisor.runState) || ticketStage === "pr") return null;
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
    // A t3_background_wait cloud waiter keeps pendingBackgroundTasks (runState === "working"), so idle with no local worker will not wake.
    if (!liveLocal) return `Ended at ${status.phase}${roundSuffix} without handoff`;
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
}) => {
  const ticket = safeTicket(params.ticketKey);
  const thread = safeId(params.threadId, "supervisor");
  return params.reason === SUPERVISOR_HANDOFF_LATE_REASON
    ? `Supervisor handoff pending: [${ticket}] supervisor (${thread}): ${params.reason}. Take the handoff now: check the evidence files and move the ticket.`
    : `Supervisor stuck: [${ticket}] supervisor (${thread}): ${params.reason}. Resume the same thread with t3_thread_send.`;
};
