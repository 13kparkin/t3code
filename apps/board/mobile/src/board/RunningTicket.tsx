import { ago } from "@agent-board/app/domain/ago";
import { missingPlan } from "@agent-board/app/domain/ticket";
import type { TicketView } from "@agent-board/app/state/boardModel";
import { memo } from "react";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { CardLine } from "./CardLine";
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
  const { ticket } = view;
  const card = cardStatus(view.agents, now);
  return (
    <CardLine
      tag={ticket.key}
      stage={ticket.stage}
      title={ticket.title}
      status={card.status}
      detail={
        <>
          {waiting !== "" && <AppText style={styles.warn}>{`Waiting on ${waiting} · `}</AppText>}
          {missingPlan(ticket) && <AppText style={styles.warn}>No plan · </AppText>}
          {card.newest === undefined
            ? "No agents"
            : `${card.newest.role} · ${ago(card.newest.updatedAt, now)}`}
        </>
      }
    />
  );
});
