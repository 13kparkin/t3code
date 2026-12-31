import { timelineSource } from "@agent-board/app/chat/projectionSource";
import { isBrief, timelineRows } from "@agent-board/app/chat/timeline";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import { type NavigationProp, useNavigation } from "@react-navigation/native";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";
import { Modal, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { openBrowserTab, useThreadPreviewTabCount } from "../browser";
import { createDriverLookup, resolveAgentModelTag } from "@agent-board/app/providers/modelTag";
import { shouldRetryHistory } from "../chat/chat";
import { ChatRow } from "../chat/ChatRow";
import { KeyboardFrame } from "../chat/KeyboardFrame";
import { PendingQuestions } from "../chat/PendingQuestions";
import { engineProvidersAtom } from "../connection/engine";
import { useOnScreen } from "../notifications/routing";
import { useWide } from "../shell/useWide";
import { environmentThreads, loadEarlier } from "../state/threads";
import { AppText } from "../AppText";
import { styles } from "../styles";

export function ThreadActivity({
  environmentId,
  threadId,
  title,
  onClose,
  onOpenBrowser,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  /** A tapped notification knows only the thread, so the title then comes from the thread. */
  title?: string | undefined;
  onClose: () => void;
  onOpenBrowser?: (() => void) | undefined;
}) {
  const registry = useContext(RegistryContext);
  const wide = useWide();
  const navigation = useNavigation<NavigationProp<{ Browser: undefined }>>();
  const previewTabs = useThreadPreviewTabCount(environmentId, threadId, true);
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
            {previewTabs.count > 0 && previewTabs.firstTabId !== null && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open thread browser"
                onPress={() => {
                  const firstTabId = previewTabs.firstTabId;
                  if (firstTabId === null) return;
                  openBrowserTab(registry, { threadId, tabId: firstTabId }, wide);
                  if (wide) {
                    onClose();
                    navigation.navigate("Browser");
                  } else if (onOpenBrowser !== undefined) {
                    onOpenBrowser();
                  } else {
                    onClose();
                  }
                }}
              >
                <AppText style={styles.link}>
                  Browser{previewTabs.count > 1 ? ` (${previewTabs.count})` : ""}
                </AppText>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={onClose}>
              <AppText style={styles.link}>Close</AppText>
            </Pressable>
          </View>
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
