import { isUnknown } from "../domain/cloudRun";
import { SUPERVISOR_ROLE } from "../domain/roleRegistry";
import type { TicketStage } from "../domain/ticket";
import type { AgentView } from "../state/boardModel";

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
