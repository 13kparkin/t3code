import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { Instant, Text } from "./board";
import { CloudRun } from "./cloudRun";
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

/** Active tickets whose `supervisor-status.json` should be read. Returns empty on off boards with no supervisors. */
export function supervisorStatusTargets(
  tickets: ReadonlyArray<Pick<Ticket, "key" | "stage" | "threads">>,
  supervisorsEnabled: boolean,
  supervisorTicketKeys?: ReadonlySet<string>,
): ReadonlyArray<string> {
  return tickets
    .filter(
      (ticket) =>
        SUPERVISOR_OVERLAY_STAGES.has(ticket.stage) &&
        (supervisorsEnabled ||
          (ticket.threads?.some((entry) => entry.role === SUPERVISOR_ROLE) ?? false) ||
          (supervisorTicketKeys?.has(ticket.key) ?? false)),
    )
    .map((ticket) => ticket.key);
}
