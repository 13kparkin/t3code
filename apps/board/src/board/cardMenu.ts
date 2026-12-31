import { agentFile, cardFile } from "../chat/cardAttachment";
import type { CardState } from "../domain/board";
import type { BoardModel } from "../state/boardModel";
import type { splitCards } from "../state/cardStates";
import type { PopMenuItem } from "../ui/MenuList";

/** The right-click menu of a ticket or an agent on the canvas. */
export function cardMenuItems({
  key,
  ticket,
  model,
  cards,
  saveCard,
  send,
}: {
  key: string;
  ticket: boolean;
  /** Every card of the board, archived ones too. */
  model: BoardModel;
  cards: ReturnType<typeof splitCards>;
  saveCard: (key: string, state: CardState | null) => void;
  send: (file: File) => void;
}): ReadonlyArray<PopMenuItem> {
  const view = ticket
    ? Object.values(model.lanes)
        .flat()
        .find((entry) => entry.ticket.key === key)
    : undefined;
  const agent = model.unassigned.find((entry) => entry.threadId === key);
  const inDone = [...cards.agents.done, ...cards.doneFree].some((entry) => entry.threadId === key);
  const done = inDone
    ? {
        label: "Move out of Done",
        onSelect: () => saveCard(key, agent === undefined ? null : "todo"),
      }
    : { label: "Move to Done", onSelect: () => saveCard(key, "done") };
  return [
    {
      label: "Send to chat",
      onSelect: () =>
        send(view === undefined ? agentFile(agent ?? { threadId: key }) : cardFile(view.ticket)),
    },
    ...(ticket ? [] : [done]),
    { label: "Archive", onSelect: () => saveCard(key, "archived") },
  ];
}
