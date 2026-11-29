import type { BoardOpenItems, EngineRequest, ForYouCard, ForYouKind } from "./forYou";
import { isThreadWorking } from "./threadWork";

/** Every notification the board sends: its heading and the phone tab a tap opens. */
const PHONE_EVENTS = {
  merge: { title: "Merge ready", route: "foryou" },
  question: { title: "Question", route: "foryou" },
  for_you: { title: "For you", route: "foryou" },
  agent_finished: { title: "Finished", route: "agent" },
  agent_failed: { title: "Failed", route: "agent" },
} as const satisfies Record<string, { title: string; route: "foryou" | "agent" }>;
export type PhoneEventKind = keyof typeof PHONE_EVENTS;

/** Which event a new open card is. An engine secret is a question only the user can answer. */
const CARD_EVENT = {
  merge_approval: "merge",
  question: "question",
  secret: "question",
  ticket_draft: "for_you",
  tracker_write: "for_you",
  role_target: "for_you",
  gate: "for_you",
  read: "for_you",
  resume: "for_you",
  approval: "for_you",
} as const satisfies Record<ForYouKind | EngineRequest["kind"], PhoneEventKind>;

/** Which event a family thread that stopped working is. A thread the user stopped sends nothing. */
const STOPPED_EVENT = new Map<string, PhoneEventKind>([
  ["completed", "agent_finished"],
  ["failed", "agent_failed"],
]);

/** The part of a shell row the agent events read. */
export interface PhoneAgent {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly activityRunStatus?: string | null | undefined;
  readonly pendingBackgroundTasks?: ReadonlyArray<unknown> | undefined;
}

/** A board's open cards and its family threads, the orchestrator itself left out. */
export interface PhoneBoard extends BoardOpenItems {
  readonly agents: ReadonlyArray<PhoneAgent>;
}

export interface PhoneEvent {
  readonly kind: PhoneEventKind;
  readonly title: string;
  readonly body: string;
  /** What the phone routes a tap by: `project` is the engine's workspace root, passed through unchanged. */
  readonly data: { readonly route: string; readonly project: string };
}

/** What each board already showed: every card id it had open, and the threads working at the last look. */
interface BoardMemory {
  readonly seen: ReadonlySet<string>;
  readonly working: ReadonlySet<string>;
}
export type PhoneMemory = ReadonlyMap<string, BoardMemory>;
export const NO_PHONE_MEMORY: PhoneMemory = new Map();

const cardKind = (card: ForYouCard) =>
  card.origin === "file" ? card.item.kind : card.request.kind;

const subject = (card: ForYouCard, title: string) =>
  card.origin === "file" && card.item.kind === "merge_approval"
    ? (card.item.ticket ?? title)
    : title;

/**
 * The events since `previous`. A board's first loaded look only records what is there, so the
 * items and runs a restart finds stay quiet. Seen card ids are kept, so a card that comes back is
 * not sent twice.
 */
export function phoneEvents(previous: PhoneMemory, boards: ReadonlyArray<PhoneBoard>) {
  const memory = new Map<string, BoardMemory>(previous);
  const events: PhoneEvent[] = [];
  const event = (board: PhoneBoard, kind: PhoneEventKind, id: string, about: string) => {
    const { title, route } = PHONE_EVENTS[kind];
    events.push({
      kind,
      title: `${title}, ${about}`,
      body: board.boardName,
      data: { route: `${route}/${board.folder}/${id}`, project: board.workspaceRoot },
    });
  };
  for (const board of boards) {
    if (!board.loaded) continue;
    const known = previous.get(board.boardId);
    if (known !== undefined) {
      for (const item of board.open) {
        if (!known.seen.has(item.id)) {
          event(board, CARD_EVENT[cardKind(item.card)], item.id, subject(item.card, item.title));
        }
      }
      for (const agent of board.agents) {
        const stopped = STOPPED_EVENT.get(agent.status);
        if (known.working.has(agent.id) && !isThreadWorking(agent) && stopped !== undefined) {
          event(board, stopped, agent.id, agent.title);
        }
      }
    }
    memory.set(board.boardId, {
      seen: new Set([...(known?.seen ?? []), ...board.open.map((item) => item.id)]),
      working: new Set(board.agents.filter(isThreadWorking).map((agent) => agent.id)),
    });
  }
  return { memory, events };
}
