import { supervisorStopNote } from "@agent-board/app/board/ticketStatus";
import { timelineSource } from "@agent-board/app/chat/projectionSource";
import { isBrief, timelineRows } from "@agent-board/app/chat/timeline";
import { stopResultKey } from "@agent-board/app/domain/supervisorStatus";
import type { TicketView } from "@agent-board/app/state/boardModel";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { createDriverLookup, resolveAgentModelTag } from "@agent-board/app/providers/modelTag";
import { shouldRetryHistory } from "../chat/chat";
import { ChatRow } from "../chat/ChatRow";
import { KeyboardFrame } from "../chat/KeyboardFrame";
import { PendingQuestions } from "../chat/PendingQuestions";
import { engineProvidersAtom } from "../connection/engine";
import { useOnScreen } from "../notifications/routing";
import { environmentThreads, loadEarlier } from "../state/threads";
import { AppText } from "../AppText";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import {
  findSupervisorTicketForThread,
  phoneStopResultByTicketAtom,
  stopSupervisorOnPhone,
} from "./supervisorActions";

export function ThreadActivity({
  environmentId,
  threadId,
  title,
  board,
  onStopSupervisor,
  stopBanner,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  /** A tapped notification knows only the thread, so the title then comes from the thread. */
  title?: string | undefined;
  /** When opened from a board list or canvas, resolves supervisor Stop controls automatically. */
  board?:
    | {
        readonly choice: ShownBoard;
        readonly lanes: Readonly<Record<string, ReadonlyArray<TicketView>>> | null;
      }
    | undefined;
  onStopSupervisor?: (() => Promise<void>) | undefined;
  stopBanner?: string | null | undefined;
  onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const stopResults = useAtomValue(phoneStopResultByTicketAtom);
  const [stopError, setStopError] = useState<string | null>(null);
  const boardSup =
    board === undefined || board.lanes === null
      ? null
      : findSupervisorTicketForThread(board.lanes, threadId);
  const boardSupLive =
    boardSup !== null &&
    (boardSup.supervisor.runState === "working" || boardSup.supervisor.runState === "waiting");
  const resolvedStop =
    onStopSupervisor ??
    (board !== undefined && boardSup !== null && boardSupLive
      ? async () => {
          setStopError(null);
          const outcome = await stopSupervisorOnPhone(registry, {
            choice: board.choice,
            ticketKey: boardSup.view.ticket.key,
            supervisor: boardSup.supervisor,
            agents: boardSup.view.agents,
          });
          setStopError(outcome.stopSaveError ?? outcome.noticeError);
        }
      : undefined);
  const resolvedBanner =
    stopBanner ??
    (board !== undefined && boardSup !== null
      ? (stopError ??
        supervisorStopNote(
          stopResults.get(stopResultKey(board.choice.key, boardSup.view.ticket.key)),
        ))
      : null);
  useOnScreen("agent", threadId);
  const state = AsyncResult.getOrElse(
    useAtomValue(environmentThreads.stateAtom(environmentId, threadId)),
    () => EMPTY_ENVIRONMENT_THREAD_STATE,
  );
  const projection = Option.getOrNull(state.data);
  const providers = useAtomValue(engineProvidersAtom);
  const modelTag =
    projection === null
      ? null
      : resolveAgentModelTag({
          model: projection.thread.modelSelection.model,
          driver: createDriverLookup(providers)(projection.thread.providerInstanceId),
          providers,
        });
  const rows = projection === null ? [] : timelineRows(timelineSource(projection));
  const failure = Option.getOrNull(state.error);
  return (
    // A page sheet measures from its own top, which leaves the keyboard over the question card.
    <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet}>
          <View style={[styles.header, styles.sheetTop]}>
            <View style={styles.headerTitleBox}>
              <AppText style={styles.bold} numberOfLines={1}>
                {title ?? projection?.thread.title ?? "Agent"}
              </AppText>
              {modelTag !== null && (
                <AppText style={[styles.small, styles.muted]} numberOfLines={1}>
                  {modelTag.full}
                </AppText>
              )}
            </View>
            {resolvedStop !== undefined && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop supervisor"
                onPress={() => void resolvedStop()}
              >
                <AppText style={[styles.error, styles.bold]}>Stop</AppText>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setStopError(null);
                onClose();
              }}
            >
              <AppText style={styles.link}>Close</AppText>
            </Pressable>
          </View>
          {resolvedBanner != null && (
            <View style={styles.notice}>
              <AppText style={[styles.small, styles.warn, styles.fill]}>{resolvedBanner}</AppText>
            </View>
          )}
          <KeyboardFrame>
            <LegendList
              data={rows}
              keyExtractor={(row) => row.id}
              estimatedItemSize={40}
              maintainScrollAtEnd
              maintainVisibleContentPosition
              onStartReached={() => void loadEarlier(registry, environmentId, threadId)}
              onScrollBeginDrag={({ nativeEvent }) => {
                if (
                  shouldRetryHistory(
                    state.history,
                    nativeEvent.contentOffset.y,
                    nativeEvent.layoutMeasurement.height,
                  )
                )
                  void loadEarlier(registry, environmentId, threadId);
              }}
              style={styles.fill}
              contentContainerStyle={styles.body}
              ListEmptyComponent={
                <AppText
                  style={projection === null && failure !== null ? styles.error : styles.muted}
                >
                  {projection === null ? (failure ?? "Reading the thread") : "Nothing yet"}
                </AppText>
              }
              renderItem={({ item, index }) => (
                <ChatRow
                  row={item}
                  brief={isBrief(item, index, state.history.hasMoreHistory)}
                  environmentId={environmentId}
                  threadId={threadId}
                />
              )}
            />
            <PendingQuestions
              environmentId={environmentId}
              threadId={threadId}
              projection={projection}
            />
          </KeyboardFrame>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
