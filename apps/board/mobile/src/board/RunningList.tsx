import { supervisorStopNote } from "@agent-board/app/board/ticketStatus";
import { isReviewTemplateOff } from "@agent-board/app/domain/reviewTemplate";
import { waitingOn } from "@agent-board/app/domain/ticketOverlay";
import { resolveAgentModelTag } from "@agent-board/app/providers/modelTag";
import type { ThreadAgentView } from "@agent-board/app/state/boardModel";
import { findTicketView, type RunningItem, runningItems } from "@agent-board/app/state/cardStates";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useContext, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../AppText";
import { engineProvidersAtom } from "../connection/engine";
import { clearRoute, useRoutedId } from "../notifications/routing";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { OrchestratorStrip } from "./OrchestratorStrip";
import { RunningTicket } from "./RunningTicket";
import {
  findSupervisorTicketForThread,
  mergePhoneStopped,
  phoneSessionStoppedAtom,
  phoneStopResultByTicketAtom,
  phoneStopResultKey,
  stopSupervisorOnPhone,
} from "./supervisorActions";
import { ThreadActivity } from "./ThreadActivity";
import { TicketSheet } from "./TicketSheet";
import { StoreSizeBanner } from "./StoreSizeBanner";
import { TicketsBanner } from "./TicketsBanner";
import { useBoardModel } from "./useBoardModel";

const itemKey = (item: RunningItem) =>
  item.kind === "agent" ? item.agent.threadId : item.view.ticket.key;

export function RunningList({ choice }: { choice: ShownBoard }) {
  const { files, failure, tickets, stages, split, builders, supervisors, cloud, now } =
    useBoardModel(choice);
  const [open, setOpen] = useState<string | null>(null);
  const [agent, setAgent] = useState<ThreadAgentView | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  const registry = useContext(RegistryContext);
  const providers = useAtomValue(engineProvidersAtom);
  const sessionStopped = useAtomValue(phoneSessionStoppedAtom);
  const stopResults = useAtomValue(phoneStopResultByTicketAtom);
  const userStopped = useMemo(
    () => mergePhoneStopped(choice.listed.board, sessionStopped, choice.key),
    [choice.listed.board, sessionStopped, choice.key],
  );
  const routedTicket = useRoutedId(choice, "ticket");
  const routedAgent = useRoutedId(choice, "agent");
  if (files === null) return <AppText style={styles.body}>Reading the board</AppText>;
  const strip = (
    <OrchestratorStrip
      choice={choice}
      builders={builders}
      supervisors={supervisors}
      cloud={cloud}
    />
  );
  if (choice.listed.board.orchestratorThreadId === null) {
    return (
      <>
        {strip}
        <AppText style={styles.body}>This board's orchestrator has not started.</AppText>
      </>
    );
  }
  const items = split === null ? [] : runningItems(split, now, userStopped);
  const shownAgent = routedAgent === null ? agent : { threadId: routedAgent, title: undefined };
  const shownSup =
    shownAgent === null || split === null
      ? null
      : findSupervisorTicketForThread(split.model.lanes, shownAgent.threadId);
  const shownSupLive =
    shownSup !== null &&
    (shownSup.supervisor.runState === "working" || shownSup.supervisor.runState === "waiting");
  const shownStopNote =
    shownSup === null
      ? null
      : supervisorStopNote(
          stopResults.get(phoneStopResultKey(choice.key, shownSup.view.ticket.key)),
        );
  const openView =
    split === null
      ? undefined
      : (findTicketView(split.model, routedTicket) ?? findTicketView(split.model, open));
  return (
    <>
      {strip}
      <TicketsBanner failure={failure} />
      <StoreSizeBanner files={files} />
      <ScrollView style={styles.readable} contentContainerStyle={styles.body}>
        {items.length === 0 && (
          <AppText style={styles.muted}>
            {split === null ? "Reading the agents" : "Nothing is running."}
          </AppText>
        )}
        {items.map((item) => {
          if (item.kind !== "agent") {
            return (
              <Pressable
                key={itemKey(item)}
                accessibilityRole="button"
                accessibilityLabel={`${item.view.ticket.key} ${item.view.ticket.title}`}
                onPress={() => setOpen(item.view.ticket.key)}
                style={styles.card}
              >
                <RunningTicket
                  view={item.view}
                  waiting={waitingOn(item.view.ticket, stages).join(", ")}
                  stoppedSupervisors={userStopped}
                  now={now}
                />
              </Pressable>
            );
          }
          const tag = resolveAgentModelTag({
            model: item.agent.model,
            driver: item.agent.driver,
            providers,
          });
          return (
            <Pressable
              key={itemKey(item)}
              accessibilityRole="button"
              onPress={() => setAgent(item.agent)}
              style={styles.card}
            >
              <AppText style={[styles.bold, styles.cardTitle]} numberOfLines={1}>
                {item.agent.title}
              </AppText>
              <View style={styles.cardRow}>
                <AppText style={[styles.small, styles.working, styles.noShrink]}>
                  {item.agent.role} · Working
                </AppText>
                {tag !== null && (
                  <AppText style={[styles.tag, styles.muted, styles.shrink]} numberOfLines={1}>
                    {tag.short}
                  </AppText>
                )}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {openView !== undefined && (
        <TicketSheet
          choice={choice}
          ticket={openView.ticket}
          tickets={tickets}
          decisions={files.decisions ?? null}
          agents={openView.agents}
          supervisor={openView.supervisor}
          now={now}
          environmentId={choice.project.environmentId}
          reviewEnabled={!isReviewTemplateOff(choice.listed.board.reviewTemplate)}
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
          onStopSupervisor={
            shownSup !== null && shownSupLive
              ? async () => {
                  setStopError(null);
                  const outcome = await stopSupervisorOnPhone(registry, {
                    choice,
                    ticketKey: shownSup.view.ticket.key,
                    supervisor: shownSup.supervisor,
                    agents: shownSup.view.agents,
                  });
                  setStopError(outcome.stopSaveError ?? outcome.noticeError);
                }
              : undefined
          }
          stopBanner={shownSup !== null ? (stopError ?? shownStopNote) : null}
          onClose={() => {
            setAgent(null);
            setStopError(null);
            clearRoute(registry);
          }}
        />
      )}
    </>
  );
}
