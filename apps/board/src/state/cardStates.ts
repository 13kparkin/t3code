import * as Record from "effect/Record";

import { laneTickets, type StageLane } from "../board/layout";
import { agentActivity, isWorking, ticketStuckReason } from "../board/ticketStatus";
import type { CallEvent, CardState, FreeAgent } from "../domain/board";
import { TICKET_STAGES } from "../domain/ticket";
import type { BoardModel, ThreadAgentView, TicketView } from "./boardModel";

export interface ArchivedCard {
  readonly key: string;
  readonly label: string;
  /** What Unarchive saves, where deleting the saved state would send the card back to Archived. */
  readonly restoreTo?: CardState;
}

export interface CardSplit {
  /** The model without archived tickets. */
  readonly model: BoardModel;
  /** Ticketless agents by the lane `agentLane` gives them. */
  readonly agents: Readonly<Record<StageLane, ReadonlyArray<ThreadAgentView>>>;
  /** Free agents still on the canvas. */
  readonly free: ReadonlyArray<FreeAgent>;
  /** Free agents the user moved to Done. */
  readonly doneFree: ReadonlyArray<FreeAgent>;
  readonly archived: ReadonlyArray<ArchivedCard>;
}

export const freeAgentLabel = (threadId: string) => `Agent ${threadId.slice(-8)}`;

/** Whether a ticketless agent has ended, by success, failure or cancel, and waits on no question or child. A provider-native subagent never has a run, so it counts once it is no longer working. */
const isFinishedStray = (agent: ThreadAgentView, now: number) => {
  const activity = agentActivity(agent, now);
  return (
    (activity === "stopped" || activity === "failed") &&
    (agent.latestRunId !== null || agent.outsideRegistry)
  );
};

/** A ticketless agent's lane. Done or archived by the user wins, and an agent that has ended goes to Archived unless the user moved it out. */
export function agentLane(
  agent: ThreadAgentView,
  state: CardState | undefined,
  now: number,
): StageLane | "archived" {
  if (state === "done" || state === "archived") return state;
  if (isWorking([agent], now)) return "running";
  if (state === undefined && isFinishedStray(agent, now)) return "archived";
  return agent.latestRunId === null && !agent.pendingRequest ? "todo" : "waiting";
}

/** Sorts the board's cards by the state the user gave them in `board.json`, and ticketless agents by `agentLane`. */
export function splitCards(
  model: BoardModel,
  freeAgents: ReadonlyArray<FreeAgent>,
  states: Readonly<{ [key: string]: CardState }>,
  now: number,
): CardSplit {
  const inLane = (lane: StageLane | "archived") => (agent: ThreadAgentView) =>
    agentLane(agent, states[agent.threadId], now) === lane;
  const tickets = Object.values(model.lanes).flat();
  const archived: ArchivedCard[] = [
    ...tickets
      .filter((view) => states[view.ticket.key] === "archived")
      .map((view) => ({ key: view.ticket.key, label: `${view.ticket.key} ${view.ticket.title}` })),
    ...model.unassigned.filter(inLane("archived")).map((agent) => ({
      key: agent.threadId,
      label: agent.title,
      ...(isFinishedStray(agent, now) && { restoreTo: "done" as const }),
    })),
    ...freeAgents
      .filter((agent) => states[agent.threadId] === "archived")
      .map((agent) => ({ key: agent.threadId, label: freeAgentLabel(agent.threadId) })),
  ];
  return {
    model: {
      ...model,
      lanes: Record.map(model.lanes, (views) =>
        views.filter((view) => states[view.ticket.key] !== "archived"),
      ),
    },
    agents: {
      todo: model.unassigned.filter(inLane("todo")),
      running: model.unassigned.filter(inLane("running")),
      waiting: model.unassigned.filter(inLane("waiting")),
      done: model.unassigned.filter(inLane("done")),
    },
    free: freeAgents.filter((agent) => states[agent.threadId] === undefined),
    doneFree: freeAgents.filter((agent) => states[agent.threadId] === "done"),
    archived,
  };
}

/** Each lane's agent rows. Done also lists the free agents moved there. */
export const agentRowCounts = ({ agents, doneFree }: Pick<CardSplit, "agents" | "doneFree">) => ({
  ...Record.map(agents, (rows) => rows.length),
  done: agents.done.length + doneFree.length,
});

/** Archived calls, and the files, folders, and take files archived from the Artifacts area, each by its name. */
export const archivedBesideLanes = (
  calls: ReadonlyArray<CallEvent>,
  states: { readonly [key: string]: CardState },
): ReadonlyArray<ArchivedCard> => [
  ...calls
    .filter((call) => states[call.id] === "archived")
    .map((call) => ({ key: call.id, label: call.title })),
  ...Object.keys(states)
    .filter((key) => states[key] === "archived" && /^(file|dir|take):/.test(key))
    .map((key) => ({
      key,
      label: key.slice(Math.max(key.indexOf(":"), key.lastIndexOf("/")) + 1),
    })),
];

/** Whether a folder, or a folder it sits in, was archived from the Artifacts area, which hides its section. */
export const folderArchived = (states: { readonly [key: string]: CardState }, path: string) =>
  path
    .split("/")
    .some((_, at, parts) => states[`dir:${parts.slice(0, at + 1).join("/")}`] === "archived");

export type RunningItem =
  | { readonly kind: "agent"; readonly agent: ThreadAgentView }
  | { readonly kind: "ticket"; readonly view: TicketView };

const NO_STOPPED: ReadonlyMap<string, string> = new Map();

/** What the desktop's Running lane holds, in its order: ticketless agents running now, tickets with a live agent, and stuck supervised tickets (in waiting or todo) so the user can resume them on a phone. */
export function runningItems(
  { model, agents }: Pick<CardSplit, "model" | "agents">,
  now: number,
  userStopped: ReadonlyMap<string, string> = NO_STOPPED,
): ReadonlyArray<RunningItem> {
  const running = laneTickets(model, "running", now);
  const stuck = [...laneTickets(model, "waiting", now), ...laneTickets(model, "todo", now)].filter(
    (view) => ticketStuckReason(view, userStopped, now) !== null,
  );
  return [
    ...agents.running.map((agent) => ({ kind: "agent" as const, agent })),
    ...running.map((view) => ({ kind: "ticket" as const, view })),
    ...stuck.map((view) => ({ kind: "ticket" as const, view })),
  ];
}

/** A ticket's view in whichever lane it sits, so a sheet opened from Running stays open when the ticket leaves it. */
export const findTicketView = (model: BoardModel, key: string | null) =>
  TICKET_STAGES.flatMap((stage) => model.lanes[stage]).find((view) => view.ticket.key === key);
