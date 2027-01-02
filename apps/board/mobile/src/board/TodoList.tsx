import { isReviewTemplateOff } from "@agent-board/app/domain/reviewTemplate";
import { waitingOn } from "@agent-board/app/domain/ticketOverlay";
import { laneTickets } from "@agent-board/app/board/layout";
import { findTicketView } from "@agent-board/app/state/cardStates";
import { useAtomValue } from "@effect/atom-react";
import { useMemo, useState } from "react";
import { Pressable, ScrollView } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { RunningTicket } from "./RunningTicket";
import { mergePhoneStopped, phoneSessionStoppedAtom } from "./supervisorActions";
import { TicketSheet } from "./TicketSheet";
import { StoreSizeBanner } from "./StoreSizeBanner";
import { TicketsBanner } from "./TicketsBanner";
import { useBoardModel } from "./useBoardModel";

export function TodoList({ choice }: { choice: ShownBoard }) {
  const { files, failure, tickets, stages, split, now } = useBoardModel(choice);
  const [open, setOpen] = useState<string | null>(null);
  const sessionStopped = useAtomValue(phoneSessionStoppedAtom);
  const userStopped = useMemo(
    () => mergePhoneStopped(choice.listed.board, sessionStopped, choice.key),
    [choice.listed.board, sessionStopped, choice.key],
  );
  if (files === null) return <AppText style={styles.body}>Reading the board</AppText>;
  const views = split === null ? [] : laneTickets(split.model, "todo", now);
  const openView = split === null ? undefined : findTicketView(split.model, open);
  return (
    <>
      <TicketsBanner failure={failure} />
      <StoreSizeBanner files={files} />
      <ScrollView style={styles.readable} contentContainerStyle={styles.body}>
        {views.length === 0 && (
          <AppText style={styles.muted}>
            {split === null ? "Reading the agents" : "Nothing is queued."}
          </AppText>
        )}
        {views.map((view) => (
          <Pressable
            key={view.ticket.key}
            accessibilityRole="button"
            accessibilityLabel={`${view.ticket.key} ${view.ticket.title}`}
            onPress={() => setOpen(view.ticket.key)}
            style={styles.card}
          >
            <RunningTicket
              view={view}
              waiting={waitingOn(view.ticket, stages).join(", ")}
              stoppedSupervisors={userStopped}
              now={now}
            />
          </Pressable>
        ))}
      </ScrollView>
      {openView !== undefined && (
        <TicketSheet
          choice={choice}
          ticket={openView.ticket}
          tickets={tickets}
          decisions={files.decisions}
          agents={openView.agents}
          supervisor={openView.supervisor}
          now={now}
          environmentId={choice.project.environmentId}
          reviewEnabled={!isReviewTemplateOff(choice.listed.board.reviewTemplate)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
