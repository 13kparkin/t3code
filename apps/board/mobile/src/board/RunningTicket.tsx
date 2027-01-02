import { groupAgents } from "@agent-board/app/board/activeAgent";
import { supervisorStepLine, ticketCardStatus } from "@agent-board/app/board/ticketStatus";
import { ago } from "@agent-board/app/domain/ago";
import { missingPlan } from "@agent-board/app/domain/ticket";
import type { TicketView } from "@agent-board/app/state/boardModel";
import { useAtomValue } from "@effect/atom-react";
import { memo } from "react";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { CardLine } from "./CardLine";
import { phoneUserStoppedAtom } from "./supervisorActions";
import { cardStatus } from "./useBoardModel";

export const RunningTicket = memo(function RunningTicket({
  view,
  waiting,
  now,
}: {
  view: TicketView;
  /** The unmerged tickets this one waits on, or an empty string. */
  waiting: string;
  now: number;
}) {
  const userStopped = useAtomValue(phoneUserStoppedAtom);
  const { ticket } = view;
  const card = cardStatus(view.agents, now);
  const status = ticketCardStatus(view, userStopped, now);
  const supAgent = groupAgents(view.agents).supervisor;
  const supStatus = view.supervisor?.status ?? null;
  const agentLine =
    supAgent !== null && supStatus !== null
      ? `supervisor · ${supervisorStepLine(supStatus)}`
      : card.newest === undefined
        ? "No agents"
        : `${card.newest.role} · ${ago(card.newest.updatedAt, now)}`;
  return (
    <CardLine
      tag={ticket.key}
      stage={ticket.stage}
      title={ticket.title}
      status={status}
      detail={
        <>
          {waiting !== "" && <AppText style={styles.warn}>{`Waiting on ${waiting} · `}</AppText>}
          {missingPlan(ticket) && <AppText style={styles.warn}>No plan · </AppText>}
          {agentLine}
        </>
      }
    />
  );
});
