import { isUnknown } from "../domain/cloudRun";
import { SUPERVISOR_ROLE } from "../domain/roleRegistry";
import {
  isUserStoppedSupervisor,
  type StopSupervisorResult,
  type SupervisorStatus,
  supervisorStuckReason,
} from "../domain/supervisorStatus";
import type { TicketStage } from "../domain/ticket";
import type { AgentView, TicketView } from "../state/boardModel";
import { groupAgents } from "./activeAgent";

export interface CardStatus {
  readonly word: string;
  /** The dot's colour class. */
  readonly tone: string;
}

/** An agent waiting on its children this long with no change reads as Idle. */
const IDLE_AFTER_MS = 3 * 60_000;

type AgentActivity = "asking" | "working" | "idle" | "failed" | "stopped";

/** What one agent is doing at `now`. */
export function agentActivity(agent: AgentView, now: number): AgentActivity {
  // A blocked run waits on the operator's card, and an unknown one may have ended long ago.
  if (
    agent.source === "cloud" &&
    (agent.run.state === "blocked" || isUnknown(agent.run, now, agent.orchestratorDown))
  ) {
    return "idle";
  }
  if (agent.pendingRequest) return "asking";
  if (agent.waitingOnChildren) {
    return now - Date.parse(agent.updatedAt) > IDLE_AFTER_MS ? "idle" : "working";
  }
  if (agent.runState === "working" || agent.runState === "waiting") return "working";
  return agent.runState === "failed" ? "failed" : "stopped";
}

/** T3 releases an idle provider session after this long by itself, so an older agent needs no stop. */
const ENGINE_IDLE_RELEASE_MS = 30 * 60_000;

/** Whether the agent's latest run ended, by success, failure or cancel, and it waits on no question or child. */
export function hasFinished(agent: AgentView, now: number): boolean {
  const activity = agentActivity(agent, now);
  return agent.latestRunId !== null && (activity === "stopped" || activity === "failed");
}

const FINISHED_TICKET_STAGES: ReadonlySet<TicketStage> = new Set([
  "awaiting_approval",
  "merged",
  "off_path",
]);

/** Whether the board ends this agent's session: a finished run, never the orchestrator's or an unfinished ticket's supervisor. */
export function shouldAutoStop(
  agent: AgentView,
  orchestratorThreadId: string | null,
  now: number,
  ticketStage?: TicketStage | null,
): boolean {
  if (
    agent.role === SUPERVISOR_ROLE &&
    (ticketStage == null || !FINISHED_TICKET_STAGES.has(ticketStage))
  ) {
    return false;
  }
  return (
    agent.id !== orchestratorThreadId &&
    hasFinished(agent, now) &&
    now - Date.parse(agent.updatedAt) <= ENGINE_IDLE_RELEASE_MS
  );
}

/**
 * What a card's agents are doing: a question for the user, then live work, then waiting on
 * children, then the newest agent's state, so a failed agent that another agent has since
 * replaced does not mark the ticket.
 */
export function ticketStatus(agents: ReadonlyArray<AgentView>, now: number): CardStatus | null {
  if (agents.length === 0) return null;
  const activities = new Set(agents.map((agent) => agentActivity(agent, now)));
  if (activities.has("asking")) return { word: "Waiting on you", tone: "bg-amber-400" };
  if (activities.has("working")) return { word: "Working", tone: "bg-sky-400" };
  if (activities.has("idle")) return { word: "Idle", tone: "bg-faint" };
  if (newestAgent(agents)?.runState === "failed") {
    return { word: "Failed", tone: "bg-red-400" };
  }
  return { word: "Stopped", tone: "bg-faint" };
}

/** The orchestrator's word, by the same rule as a card's, or "Not started" before its thread exists. */
export function orchestratorStatus(
  threadId: string | null,
  row: AgentView | undefined,
  now: number,
): string {
  if (threadId === null) return "Not started";
  return row === undefined ? "Connecting" : (ticketStatus([row], now)?.word ?? "Connecting");
}

/** Whether a card belongs in Running: one of its agents is working. */
export const isWorking = (agents: ReadonlyArray<AgentView>, now: number) =>
  agents.some((agent) => agentActivity(agent, now) === "working");

/** The agent that changed last, which the card's second line names. */
export const newestAgent = (agents: ReadonlyArray<AgentView>): AgentView | undefined =>
  agents.reduce<AgentView | undefined>(
    (newest, agent) =>
      newest === undefined || agent.updatedAt > newest.updatedAt ? agent : newest,
    undefined,
  );

/** Why a ticket's supervisor reads as Stuck, or null when healthy, finished, or unsupervised. */
export function ticketStuckReason(
  view: Pick<TicketView, "ticket" | "agents" | "supervisor">,
  userStopped: ReadonlyMap<string, string>,
  now: number,
): string | null {
  const { supervisor } = groupAgents(view.agents);
  if (supervisor === null) return null;
  return supervisorStuckReason({
    ticketStage: view.supervisor?.rawStage ?? view.ticket.stage,
    supervisor,
    workers: view.agents
      .filter((entry) => entry.id !== supervisor.id)
      .map((entry) => ({
        source: entry.source,
        runState: entry.runState,
        unknown: entry.source === "cloud" && isUnknown(entry.run, now, entry.orchestratorDown),
        updatedAt: entry.updatedAt,
      })),
    status: view.supervisor?.status ?? null,
    userStopped: isUserStoppedSupervisor(userStopped, supervisor),
    now,
  });
}

/** A ticket card's status, surfacing Stuck when a supervised ticket's supervisor stalls or stops early. */
export function ticketCardStatus(
  view: Pick<TicketView, "ticket" | "agents" | "supervisor">,
  userStopped: ReadonlyMap<string, string>,
  now: number,
): CardStatus | null {
  if (ticketStuckReason(view, userStopped, now) !== null) {
    return { word: "Stuck", tone: "bg-amber-400" };
  }
  return ticketStatus(view.agents, now);
}

/** One short line for a supervisor's step and fix round. */
export function supervisorStepLine(status: Pick<SupervisorStatus, "step" | "fixRound">): string {
  return status.fixRound > 0 ? `${status.step} · r${status.fixRound}` : status.step;
}

/** The note shown after Stop when the supervisor or any worker could not be stopped. */
export function supervisorStopNote(result: StopSupervisorResult | undefined): string | null {
  if (result === undefined || result.unstopped.length === 0) return null;
  const supFailed = result.unstopped.find((worker) => worker.id === result.supervisorThreadId);
  if (supFailed !== undefined) {
    return `Could not stop supervisor: ${supFailed.reason}.`;
  }
  const local =
    result.stoppedLocalCount > 0
      ? ` & ${result.stoppedLocalCount} local worker${result.stoppedLocalCount === 1 ? "" : "s"}`
      : "";
  const named = result.unstopped.map((worker) => `${worker.id} (${worker.role})`).join(", ");
  return `Stopped supervisor${local}. Could not stop: ${named}.`;
}
