import type { ThreadAgentView } from "@agent-board/app/state/boardModel";
import { findTicketView, type RunningItem, runningItems } from "@agent-board/app/state/cardStates";
import { RegistryContext } from "@effect/atom-react";
import { ThreadId } from "@t3tools/contracts";
import { useContext, useState } from "react";
import { Pressable, ScrollView } from "react-native";

import { AppText } from "../AppText";
import { clearRoute, useRoutedId } from "../notifications/routing";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { OrchestratorStrip } from "./OrchestratorStrip";
import { RunningTicket } from "./RunningTicket";
import { ThreadActivity } from "./ThreadActivity";
import { TicketSheet } from "./TicketSheet";
import { TicketsBanner } from "./TicketsBanner";
import { useBoardModel } from "./useBoardModel";

const itemKey = (item: RunningItem) =>
  item.kind === "agent" ? item.agent.threadId : item.view.ticket.key;

export function RunningList({ choice }: { choice: ShownBoard }) {
  const { files, failure, tickets, split, builders, cloud, now } = useBoardModel(choice);
  const [open, setOpen] = useState<string | null>(null);
  const [agent, setAgent] = useState<ThreadAgentView | null>(null);
  const registry = useContext(RegistryContext);
  const routedTicket = useRoutedId(choice, "ticket");
  const routedAgent = useRoutedId(choice, "agent");
  if (files === null) return <AppText style={styles.body}>Reading the board</AppText>;
  const strip = <OrchestratorStrip choice={choice} builders={builders} cloud={cloud} />;
  if (choice.listed.board.orchestratorThreadId === null) {
    return (
      <>
        {strip}
        <AppText style={styles.body}>This board's orchestrator has not started.</AppText>
      </>
    );
  }
  const items = split === null ? [] : runningItems(split, now);
  const shownAgent = routedAgent === null ? agent : { threadId: routedAgent, title: undefined };
  const openView =
    split === null
      ? undefined
      : (findTicketView(split.model, routedTicket) ?? findTicketView(split.model, open));
  return (
    <>
      {strip}
      <TicketsBanner failure={failure} />
      <ScrollView style={styles.readable} contentContainerStyle={styles.body}>
        {items.length === 0 && (
          <AppText style={styles.muted}>
            {split === null ? "Reading the agents" : "Nothing is running."}
          </AppText>
        )}
        {items.map((item) =>
          item.kind === "agent" ? (
            <Pressable
              key={itemKey(item)}
              accessibilityRole="button"
              onPress={() => setAgent(item.agent)}
              style={styles.card}
            >
              <AppText style={[styles.bold, styles.cardTitle]} numberOfLines={1}>
                {item.agent.title}
              </AppText>
              <AppText style={[styles.small, styles.working]}>{item.agent.role} · Working</AppText>
            </Pressable>
          ) : (
            <Pressable
              key={itemKey(item)}
              accessibilityRole="button"
              accessibilityLabel={`${item.view.ticket.key} ${item.view.ticket.title}`}
              onPress={() => setOpen(item.view.ticket.key)}
              style={styles.card}
            >
              <RunningTicket view={item.view} tickets={tickets} now={now} />
            </Pressable>
          ),
        )}
      </ScrollView>
      {openView !== undefined && (
        <TicketSheet
          ticket={openView.ticket}
          tickets={tickets}
          decisions={files.decisions ?? null}
          agents={openView.agents}
          now={now}
          environmentId={choice.project.environmentId}
          onClose={() => {
            setOpen(null);
            clearRoute(registry);
          }}
        />
      )}
      {shownAgent !== null && (
        <ThreadActivity
          environmentId={choice.project.environmentId}
          threadId={ThreadId.make(shownAgent.threadId)}
          title={shownAgent.title}
          onClose={() => {
            setAgent(null);
            clearRoute(registry);
          }}
        />
      )}
    </>
  );
}
