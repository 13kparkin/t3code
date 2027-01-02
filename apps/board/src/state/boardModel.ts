import {
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";

import { cloudRunDriver, type CloudRun, isUnknown } from "../domain/cloudRun";
import { withMoves } from "../domain/cloudWatch";
import {
  applySupervisorOverlay,
  type StopSupervisorTarget,
  type SupervisorStatusRecord,
  type SupervisorSummary,
} from "../domain/supervisorStatus";
import { isThreadWorking } from "../domain/threadWork";
import { type Ticket, TICKET_STAGES, type TicketStage } from "../domain/ticket";
import { ROLE_SPECS, SUPERVISOR_ROLE } from "../orchestrator/roleSpecs";

/** What the board reads of a thread in the orchestrator's family, from the family read and the shell stream. */
export type FamilyRow = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "title"
  | "providerInstanceId"
  | "modelSelection"
  | "status"
  | "branch"
  | "lineage"
  | "creationSource"
  | "activityRunStatus"
  | "blockedOnThreadWait"
  | "latestRunId"
  | "pendingBackgroundTasks"
  | "pendingRuntimeRequest"
  | "pullRequests"
  | "createdAt"
  | "updatedAt"
>;

export type RunState = "working" | "waiting" | "idle" | "failed" | "stopped";

export const RUN_STATE_LABEL = {
  working: "Working",
  waiting: "Waiting",
  idle: "Idle",
  failed: "Failed",
  stopped: "Stopped",
} as const satisfies Record<RunState, string>;

interface AgentBase {
  /** The thread id, or `cloud:<run id>` for a cloud run. It is unique on the board, and lists and panels key on it. */
  readonly id: string;
  readonly title: string;
  /** The role in a `[<ticket key>] <role>` title, or the whole title when it has no such prefix. */
  readonly role: string;
  /** Whether the role is one of the registry's. An agent the orchestrator started outside it is flagged. */
  readonly registered: boolean;
  /** T3 made this thread from the provider's own subagent call, not from `delegate_task`, so no registry role started it. */
  readonly outsideRegistry: boolean;
  readonly ticketKey: string | null;
  readonly driver: string | null;
  readonly model: string | null;
  readonly runState: RunState;
  /** The agent waits on a question or an approval from the user. */
  readonly pendingRequest: boolean;
  /** The agent waits on another thread, such as a child it delegated to. */
  readonly waitingOnChildren: boolean;
  /** The thread's latest run, or null before its first. */
  readonly latestRunId: string | null;
  readonly branch: string | null;
  readonly parentThreadId: string | null;
  readonly round: number | null;
  /** When the thread last changed, as ISO text. */
  readonly updatedAt: string;
}

/** An agent with a T3 thread, which the board can subscribe to and stop. */
export interface ThreadAgentView extends AgentBase {
  readonly source: "thread";
  readonly threadId: string;
}

/** A cloud run. It has no T3 thread, only its record and the files the orchestrator copies back. */
export interface CloudAgentView extends AgentBase {
  readonly source: "cloud";
  readonly run: CloudRun;
  /** Nothing checks the run while the board's orchestrator is stopped or failed. */
  readonly orchestratorDown: boolean;
}

export type AgentView = ThreadAgentView | CloudAgentView;

export interface TicketView {
  readonly ticket: Ticket;
  /** The ticket's place in `tickets.json`. The orchestrator appends, so a higher one is newer. */
  readonly position: number;
  readonly agents: ReadonlyArray<AgentView>;
  /** Present when the ticket has a `supervisor` thread, whether the board's switch is still on or not. */
  readonly supervisor?: SupervisorSummary | null;
}

export interface BoardModel {
  readonly lanes: Readonly<Record<TicketStage, ReadonlyArray<TicketView>>>;
  /** Agents no ticket claims, newest first. Every cloud run names its ticket, so these are threads. */
  readonly unassigned: ReadonlyArray<ThreadAgentView>;
}

const ROLE_NAMES: ReadonlySet<string> = new Set(ROLE_SPECS.map((role) => role.name));
const TITLE = /^\[([^\]]+)\]\s*(.+)$/;
const LIVE_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

/** Run state from the shell row. An orchestrator's own run ends while its delegated tasks keep going, so those count as working. */
function runStateOf(row: FamilyRow): RunState {
  if (row.status === "waiting") return "waiting";
  if (
    LIVE_STATUSES.has(row.status) ||
    row.activityRunStatus != null ||
    (row.pendingBackgroundTasks?.length ?? 0) > 0
  ) {
    return "working";
  }
  if (row.status === "failed") return "failed";
  return row.status === "interrupted" || row.status === "cancelled" ? "stopped" : "idle";
}

export function agentOf(
  row: FamilyRow,
  driverOf: (instanceId: string) => string | null,
  entry: { readonly role: string; readonly round?: number | null } | null,
): ThreadAgentView {
  const parts = TITLE.exec(row.title);
  const titled = parts?.[2]?.trim() ?? row.title;
  // A title can carry the delegate_task `role` argument, such as `implementation`, in place of the
  // registry role. The role the orchestrator recorded on the ticket then names the agent.
  const role =
    !ROLE_NAMES.has(titled) && entry !== null && ROLE_NAMES.has(entry.role) ? entry.role : titled;
  return {
    source: "thread",
    id: row.id,
    threadId: row.id,
    title: row.title,
    role,
    registered: ROLE_NAMES.has(role),
    outsideRegistry: isProviderNativeSubagentThread(row),
    ticketKey: parts?.[1] ?? null,
    driver: driverOf(row.providerInstanceId),
    model: row.modelSelection.model.trim() || null,
    runState: runStateOf(row),
    pendingRequest: row.pendingRuntimeRequest !== null,
    waitingOnChildren: row.blockedOnThreadWait === true,
    latestRunId: row.latestRunId,
    branch: row.branch,
    parentThreadId: row.lineage.parentThreadId,
    round: entry?.round ?? null,
    updatedAt: DateTime.formatIso(row.updatedAt),
  };
}

const CLOUD_RUN_STATE = {
  blocked: "waiting",
  starting: "waiting",
  running: "working",
  done: "idle",
  failed: "failed",
} as const satisfies Record<CloudRun["state"], RunState>;

function cloudAgentOf(
  run: CloudRun,
  orchestratorDown: boolean,
  parentThreadId: string | null = null,
): CloudAgentView {
  return {
    source: "cloud",
    id: `cloud:${run.id}`,
    run,
    orchestratorDown,
    title: `[${run.ticket}] ${run.role}`,
    role: run.role,
    registered: ROLE_NAMES.has(run.role),
    outsideRegistry: false,
    ticketKey: run.ticket,
    driver: cloudRunDriver(run),
    model: run.model?.trim() || null,
    runState: CLOUD_RUN_STATE[run.state],
    pendingRequest: false,
    waitingOnChildren: false,
    latestRunId: null,
    branch: run.branch ?? null,
    parentThreadId,
    round: run.round ?? null,
    updatedAt: run.state === "running" ? run.activeAt : run.checkedAt,
  };
}

const isLiveRunState = (state: RunState) => state === "working" || state === "waiting";

/** The ticket's active or newest supervisor thread, if any. */
export function supervisorThreadOf(agents: ReadonlyArray<AgentView>): ThreadAgentView | null {
  const supervisors = agents.filter(
    (agent): agent is ThreadAgentView =>
      agent.source === "thread" && agent.role === SUPERVISOR_ROLE,
  );
  if (supervisors.length === 0) return null;
  return (
    supervisors.toSorted(
      (a, b) =>
        Number(isLiveRunState(b.runState)) - Number(isLiveRunState(a.runState)) ||
        b.updatedAt.localeCompare(a.updatedAt),
    )[0] ?? null
  );
}

/**
 * Joins the orchestrator's tickets with its thread family and cloud runs. A ticket claims an agent
 * through its `threads`, or the key in the agent's title, there before the orchestrator writes the
 * file. An unclaimed agent joins its nearest claimed ancestor's ticket, so a builder's reviewers sit
 * under it. A cloud run sits on the ticket its record names.
 */
export function joinBoard(input: {
  readonly tickets: ReadonlyArray<Ticket>;
  readonly family: ReadonlyArray<FamilyRow>;
  readonly cloudRuns: ReadonlyArray<CloudRun>;
  readonly orchestratorThreadId: string;
  readonly driverOf: (instanceId: string) => string | null;
  readonly supervisorStatuses?: ReadonlyMap<string, SupervisorStatusRecord>;
  readonly cloudMoves?: ReadonlyMap<string, string>;
}): BoardModel {
  const rows = new Map<string, FamilyRow>(
    input.family.filter((row) => row.id !== input.orchestratorThreadId).map((row) => [row.id, row]),
  );
  const claimed = new Set<string>();
  const byTicket = new Map<string, AgentView[]>();
  const keyOf = new Map<string, string>();
  for (const ticket of input.tickets) {
    const agents: AgentView[] = [];
    for (const entry of ticket.threads ?? []) {
      const row = rows.get(entry.threadId);
      if (row === undefined || claimed.has(row.id)) continue;
      claimed.add(row.id);
      keyOf.set(row.id, ticket.key);
      agents.push(agentOf(row, input.driverOf, entry));
    }
    byTicket.set(ticket.key, agents);
  }
  const orchestrator = input.family.find((row) => row.id === input.orchestratorThreadId);
  const orchestratorState = orchestrator === undefined ? null : runStateOf(orchestrator);
  const orchestratorDown =
    input.orchestratorThreadId === "" ||
    orchestratorState === "stopped" ||
    orchestratorState === "failed";
  for (const run of input.cloudRuns) {
    byTicket.get(run.ticket)?.push(cloudAgentOf(run, orchestratorDown));
  }
  const loose = [...rows.values()]
    .filter((row) => !claimed.has(row.id))
    .map((row) => ({
      agent: agentOf(row, input.driverOf, null),
      createdAt: DateTime.toEpochMillis(row.createdAt),
    }));
  for (const { agent } of loose) {
    if (agent.ticketKey !== null && byTicket.has(agent.ticketKey)) {
      keyOf.set(agent.threadId, agent.ticketKey);
    }
  }
  // Walks up the parents; the orchestrator is not in `rows`, so the walk ends there, and `seen` ends a cycle.
  const inherited = (agent: ThreadAgentView) => {
    const seen = new Set([agent.threadId]);
    let parent = agent.parentThreadId;
    while (parent !== null && !seen.has(parent)) {
      const key = keyOf.get(parent);
      if (key !== undefined) return key;
      seen.add(parent);
      parent = rows.get(parent)?.lineage.parentThreadId ?? null;
    }
    return undefined;
  };
  const unassigned: Array<{ readonly agent: ThreadAgentView; readonly createdAt: number }> = [];
  for (const entry of loose) {
    const key = keyOf.get(entry.agent.threadId) ?? inherited(entry.agent);
    const owner = key === undefined ? undefined : byTicket.get(key);
    if (owner === undefined) unassigned.push(entry);
    else owner.push(entry.agent);
  }

  const rendered = input.tickets.map((ticket, position): TicketView => {
    const agents = byTicket.get(ticket.key) ?? [];
    const supervisorThread = supervisorThreadOf(agents);
    if (supervisorThread === null) {
      return { ticket, position, agents, supervisor: null };
    }
    const record = input.supervisorStatuses?.get(ticket.key);
    const matchingStatus =
      record?.status !== undefined &&
      record.status !== null &&
      record.status.supervisorThreadId === supervisorThread.threadId
        ? record.status
        : null;
    const overlaid = applySupervisorOverlay(ticket, matchingStatus, supervisorThread.threadId);
    const rawSupRuns = matchingStatus?.cloudRuns ?? [];
    const supRuns =
      input.cloudMoves !== undefined && rawSupRuns.length > 0
        ? withMoves(rawSupRuns, input.cloudMoves)
        : rawSupRuns;
    if (supRuns.length > 0) {
      const existingCloudIds = new Set(
        agents.flatMap((agent) => (agent.source === "cloud" ? [agent.run.id] : [])),
      );
      for (const run of supRuns) {
        if (existingCloudIds.has(run.id)) continue;
        existingCloudIds.add(run.id);
        const supervisorDown = !isLiveRunState(supervisorThread.runState);
        agents.push(cloudAgentOf(run, supervisorDown, supervisorThread.threadId));
      }
    }
    const supervisor: SupervisorSummary = {
      threadId: supervisorThread.threadId,
      rawStage: ticket.stage,
      status: matchingStatus,
      unreadable: record?.unreadable ?? null,
    };
    return { ticket: overlaid, position, agents, supervisor };
  });

  const lane = (stage: TicketStage): ReadonlyArray<TicketView> =>
    rendered.filter((view) => view.ticket.stage === stage);
  return {
    lanes: {
      todo: lane("todo"),
      planned: lane("planned"),
      building: lane("building"),
      reviewing: lane("reviewing"),
      verifying: lane("verifying"),
      pr: lane("pr"),
      awaiting_approval: lane("awaiting_approval"),
      merged: lane("merged"),
      off_path: lane("off_path"),
    },
    unassigned: unassigned.toSorted((a, b) => b.createdAt - a.createdAt).map(({ agent }) => agent),
  };
}

const sharedList = <T>(
  last: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
  share: (entry: T) => T,
): ReadonlyArray<T> => {
  const kept = next.map(share);
  return kept.length === last.length && kept.every((entry, at) => entry === last[at]) ? last : kept;
};

const sharedAgents = <A extends AgentView>(last: ReadonlyArray<A>, next: ReadonlyArray<A>) => {
  const before = new Map(last.map((agent) => [agent.id, agent]));
  return sharedList(last, next, (agent) => {
    const old = before.get(agent.id);
    return old !== undefined && Equal.equals(old, agent) ? old : agent;
  });
};

/** `next` with every agent, ticket and lane that did not change taken from `last`, so only a changed card renders. */
export function shareBoard(last: BoardModel, next: BoardModel): BoardModel {
  const views = new Map(
    Object.values(last.lanes).flatMap((lane) => lane.map((view) => [view.ticket.key, view])),
  );
  const lane = (stage: TicketStage) =>
    sharedList(last.lanes[stage], next.lanes[stage], (view) => {
      const old = views.get(view.ticket.key);
      if (old === undefined) return view;
      const ticket = Equal.equals(old.ticket, view.ticket) ? old.ticket : view.ticket;
      const agents = sharedAgents(old.agents, view.agents);
      const supervisor = Equal.equals(old.supervisor, view.supervisor)
        ? old.supervisor
        : view.supervisor;
      return ticket === old.ticket &&
        agents === old.agents &&
        supervisor === old.supervisor &&
        view.position === old.position
        ? old
        : {
            ticket,
            position: view.position,
            agents,
            ...(supervisor === undefined ? {} : { supervisor }),
          };
    });
  const lanes = {
    todo: lane("todo"),
    planned: lane("planned"),
    building: lane("building"),
    reviewing: lane("reviewing"),
    verifying: lane("verifying"),
    pr: lane("pr"),
    awaiting_approval: lane("awaiting_approval"),
    merged: lane("merged"),
    off_path: lane("off_path"),
  };
  const unassigned = sharedAgents(last.unassigned, next.unassigned);
  return unassigned === last.unassigned &&
    TICKET_STAGES.every((stage) => lanes[stage] === last.lanes[stage])
    ? last
    : { lanes, unassigned };
}

export const allAgents = (model: BoardModel): ReadonlyArray<AgentView> => [
  ...Object.values(model.lanes)
    .flat()
    .flatMap((view) => view.agents),
  ...model.unassigned,
];

/** Live local workers under the orchestrator or any supervisor; supervisors themselves take no worker slot. */
export function countBuilders(model: BoardModel, orchestratorThreadId: string): number {
  const agents = allAgents(model);
  const supervisors = new Set(
    agents
      .filter(
        (agent): agent is ThreadAgentView =>
          agent.source === "thread" && agent.role === SUPERVISOR_ROLE,
      )
      .map((agent) => agent.threadId),
  );
  return agents.filter(
    (agent) =>
      agent.source === "thread" &&
      agent.role !== SUPERVISOR_ROLE &&
      isLiveRunState(agent.runState) &&
      (agent.parentThreadId === orchestratorThreadId ||
        (agent.parentThreadId !== null && supervisors.has(agent.parentThreadId))),
  ).length;
}

/** Live supervisor threads on the board, shown beside the local worker count. */
export function countSupervisors(model: BoardModel): number {
  return allAgents(model).filter(
    (agent) =>
      agent.source === "thread" && agent.role === SUPERVISOR_ROLE && isLiveRunState(agent.runState),
  ).length;
}

/** Cloud runs starting or running, which the cloud cap limits, Unknown ones too, since they may still run. */
export function countCloud(model: BoardModel, now: number) {
  const live = allAgents(model).filter(
    (agent): agent is CloudAgentView =>
      agent.source === "cloud" && (agent.run.state === "starting" || agent.run.state === "running"),
  );
  const unknown = live.filter((agent) => isUnknown(agent.run, now, agent.orchestratorDown)).length;
  return { live: live.length, unknown };
}

/** Single shared definition of which local and cloud workers a supervisor Stop covers. */
export function supervisorStopTarget(
  ticketKey: string,
  supervisor: Pick<ThreadAgentView, "threadId">,
  agents: ReadonlyArray<AgentView>,
): StopSupervisorTarget {
  return {
    ticketKey,
    supervisorThreadId: supervisor.threadId,
    initialLocalChildren: agents
      .filter(
        (a): a is ThreadAgentView =>
          a.source === "thread" &&
          a.threadId !== supervisor.threadId &&
          a.parentThreadId === supervisor.threadId &&
          isLiveRunState(a.runState),
      )
      .map((a) => ({ threadId: a.threadId, role: a.role })),
    liveCloudRuns: agents
      .filter(
        (a): a is CloudAgentView =>
          a.source === "cloud" &&
          (a.run.state === "starting" || a.run.state === "running") &&
          (a.parentThreadId === supervisor.threadId || a.parentThreadId === null),
      )
      .map((a) => a.run),
  };
}

/** Live non-archived descendant threads under a supervisor, walking all nesting levels. */
export function liveDescendantThreads(
  family: ReadonlyArray<
    FamilyRow & { readonly archivedAt?: unknown; readonly deletedAt?: unknown }
  >,
  supervisorThreadId: string,
): ReadonlyArray<{ readonly threadId: string; readonly role: string }> {
  const live = family.filter((row) => row.archivedAt == null && row.deletedAt == null);
  const seen = new Set<string>([supervisorThreadId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of live) {
      if (
        row.lineage.parentThreadId !== null &&
        seen.has(row.lineage.parentThreadId) &&
        !seen.has(row.id)
      ) {
        seen.add(row.id);
        grew = true;
      }
    }
  }
  return live
    .filter((row) => row.id !== supervisorThreadId && seen.has(row.id) && isThreadWorking(row))
    .map((row) => {
      const role = TITLE.exec(row.title)?.[2]?.trim();
      return {
        threadId: row.id,
        role: role !== undefined && ROLE_NAMES.has(role) ? role : "worker",
      };
    });
}

/** Ticket keys claimed by non-archived `supervisor` threads in a board's thread family. */
export function supervisorTicketKeysFromFamily(
  family: ReadonlyArray<
    Pick<FamilyRow, "title"> & { readonly archivedAt?: unknown; readonly deletedAt?: unknown }
  >,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const row of family) {
    if (row.archivedAt != null || row.deletedAt != null) continue;
    const match = TITLE.exec(row.title);
    if (match?.[1] !== undefined && match[2]?.trim() === SUPERVISOR_ROLE) keys.add(match[1]);
  }
  return keys;
}
