import { COLORS } from "@agent-board/app/theme/tokens";
import { previewStreamControlLabel } from "@t3tools/client-runtime/preview/server-browser-stream";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { Modal, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../AppText";
import { appActiveAtom, shownBoardAtom } from "../board/files";
import { IconExternal, IconPause, IconPlay, IconRefresh } from "../icons";
import { styles } from "../styles";
import { BrowserStreamView } from "./BrowserStreamView";
import { BrowserTabList } from "./BrowserTabList";
import { ExternalUrlBar } from "./ExternalUrlBar";
import { browserSheetOpenAtom, closeBrowserSheet } from "./previewAtoms";
import { useBrowserViewerState } from "./useBrowserViewerState";

export function BrowserSheet() {
  const registry = useContext(RegistryContext);
  const open = useAtomValue(browserSheetOpenAtom);
  const appActive = useAtomValue(appActiveAtom);
  const shown = useAtomValue(shownBoardAtom);
  const choice = shown !== null && shown.listed.ok ? { ...shown, listed: shown.listed } : null;
  const active = open && appActive && choice !== null;
  const viewer = useBrowserViewerState(choice, active);

  if (!open || choice === null) return null;

  const close = () => {
    viewer.reset();
    closeBrowserSheet(registry);
  };
  const PauseIcon = viewer.paused ? IconPlay : IconPause;

  return (
    <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet}>
          <View style={[styles.header, styles.sheetTop]}>
            <View style={styles.headerTitleBox}>
              <AppText style={styles.bold} numberOfLines={1}>
                {viewer.activeTab?.pageTitle ?? "Browser"}
              </AppText>
              {viewer.activeTab !== null && viewer.activeTab.url !== "" && (
                <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
                  {viewer.activeTab.url}
                </AppText>
              )}
            </View>
            {viewer.activeTab !== null && (
              <View style={styles.browserHeaderRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={viewer.paused ? "Resume stream" : "Pause stream"}
                  onPress={viewer.togglePaused}
                  style={styles.browserIconButton}
                >
                  <PauseIcon size={16} color={COLORS.fg} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reconnect stream"
                  onPress={viewer.reconnect}
                  style={styles.browserIconButton}
                >
                  <IconRefresh size={16} color={COLORS.fg} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open in system browser"
                  disabled={viewer.externalUrl === null}
                  onPress={viewer.openExternally}
                  style={[styles.browserIconButton, viewer.externalUrl === null && styles.disabled]}
                >
                  <IconExternal size={16} color={COLORS.fg} />
                </Pressable>
              </View>
            )}
            <Pressable accessibilityRole="button" onPress={close}>
              <AppText style={styles.link}>Close</AppText>
            </Pressable>
          </View>
          {viewer.tabs.length > 1 && (
            <BrowserTabList
              tabs={viewer.tabs}
              selected={
                viewer.activeTab === null
                  ? null
                  : { threadId: viewer.activeTab.threadId, tabId: viewer.activeTab.tabId }
              }
              layout="strip"
              onSelect={viewer.selectTab}
            />
          )}
          {viewer.activeTab === null ? (
            <View style={styles.browserEmptyPane}>
              <AppText style={styles.bold}>No agent browser tabs open</AppText>
              <AppText style={[styles.small, styles.muted]}>
                Tabs appear here as soon as an agent opens a page.
              </AppText>
              <View style={styles.browserEmptyUrlBox}>
                <ExternalUrlBar />
              </View>
            </View>
          ) : (
            <>
              {active ? (
                <BrowserStreamView
                  key={`${viewer.activeTab.threadId}:${viewer.activeTab.tabId}:${viewer.reconnectKey}`}
                  environmentId={choice.project.environmentId}
                  target={{ threadId: viewer.activeTab.threadId, tabId: viewer.activeTab.tabId }}
                  active
                  paused={viewer.paused}
                  tabGone={viewer.missingSelected}
                  onControl={viewer.setControl}
                  onViewport={viewer.setViewport}
                  onNextTab={
                    viewer.nextTab === undefined
                      ? undefined
                      : () => {
                          const next = viewer.nextTab;
                          if (next !== undefined) {
                            viewer.selectTab({ threadId: next.threadId, tabId: next.tabId });
                          }
                        }
                  }
                />
              ) : (
                <View style={styles.browserStreamFrame} />
              )}
              <View style={styles.browserFooter}>
                <AppText style={[styles.small, styles.muted]}>
                  {previewStreamControlLabel(viewer.control)}
                </AppText>
                {viewer.viewport !== null && (
                  <AppText style={[styles.small, styles.faint]}>
                    {viewer.viewport.width}×{viewer.viewport.height}
                  </AppText>
                )}
              </View>
            </>
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
