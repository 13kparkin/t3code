import { normalizeUrl } from "@agent-board/app/browser/tabs";
import { COLORS } from "@agent-board/app/theme/tokens";
import {
  type PreviewStreamControl,
  previewStreamControlLabel,
  type PreviewStreamViewport,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";
import { Linking, Modal, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../AppText";
import { appActiveAtom, shownBoardAtom } from "../board/files";
import { IconExternal, IconPause, IconPlay, IconRefresh } from "../icons";
import { styles } from "../styles";
import type { BoardBrowserTab } from "./boardPreviewThreads";
import { BrowserStreamView } from "./BrowserStreamView";
import { BrowserTabList } from "./BrowserTabList";
import { ExternalUrlBar } from "./ExternalUrlBar";
import {
  browserSheetOpenAtom,
  closeBrowserSheet,
  previewStreamAccessAtom,
  selectedBrowserTabAtom,
  useBoardPreviewTabs,
} from "./previewAtoms";

export function BrowserSheet() {
  const registry = useContext(RegistryContext);
  const open = useAtomValue(browserSheetOpenAtom);
  const appActive = useAtomValue(appActiveAtom);
  const shown = useAtomValue(shownBoardAtom);
  const choice = shown !== null && shown.listed.ok ? { ...shown, listed: shown.listed } : null;
  const active = open && appActive && choice !== null;
  const tabs = useBoardPreviewTabs(choice, active);
  const selected = useAtomValue(selectedBrowserTabAtom);
  const [watched, setWatched] = useState<BoardBrowserTab | null>(null);
  const [paused, setPaused] = useState(false);
  const [reconnectKey, setReconnectKey] = useState(0);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const [viewport, setViewport] = useState<PreviewStreamViewport | null>(null);

  if (!open || choice === null) return null;

  const liveTab =
    selected !== null
      ? (tabs.find((tab) => tab.threadId === selected.threadId && tab.tabId === selected.tabId) ??
        null)
      : watched !== null
        ? (tabs.find((tab) => tab.threadId === watched.threadId && tab.tabId === watched.tabId) ??
          null)
        : (tabs[0] ?? null);
  if (
    liveTab !== null &&
    (watched?.threadId !== liveTab.threadId || watched?.tabId !== liveTab.tabId)
  ) {
    setWatched(liveTab);
  }
  const matchesWatched =
    selected === null ||
    (watched !== null &&
      watched.threadId === selected.threadId &&
      watched.tabId === selected.tabId);
  const missingSelected = liveTab === null && watched !== null && matchesWatched;
  const activeTab = liveTab ?? (missingSelected ? watched : (tabs[0] ?? null));
  const safeExternalUrl = activeTab === null ? null : normalizeUrl(activeTab.url);
  const nextTab = tabs.find(
    (tab) =>
      activeTab === null || tab.threadId !== activeTab.threadId || tab.tabId !== activeTab.tabId,
  );
  const selectTab = (tab: { readonly threadId: string; readonly tabId: string }) => {
    setPaused(false);
    setWatched(null);
    registry.set(selectedBrowserTabAtom, tab);
  };
  const close = () => {
    setPaused(false);
    setWatched(null);
    closeBrowserSheet(registry);
  };
  const PauseIcon = paused ? IconPlay : IconPause;

  return (
    <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet}>
          <View style={[styles.header, styles.sheetTop]}>
            <View style={styles.headerTitleBox}>
              <AppText style={styles.bold} numberOfLines={1}>
                {activeTab?.pageTitle ?? "Browser"}
              </AppText>
              {activeTab !== null && activeTab.url !== "" && (
                <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
                  {activeTab.url}
                </AppText>
              )}
            </View>
            {activeTab !== null && (
              <View style={styles.browserHeaderRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={paused ? "Resume stream" : "Pause stream"}
                  onPress={() => setPaused((current) => !current)}
                  style={styles.browserIconButton}
                >
                  <PauseIcon size={16} color={COLORS.fg} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reconnect stream"
                  onPress={() => {
                    setPaused(false);
                    setWatched(null);
                    registry.refresh(previewStreamAccessAtom(choice.project.environmentId));
                    setReconnectKey((key) => key + 1);
                  }}
                  style={styles.browserIconButton}
                >
                  <IconRefresh size={16} color={COLORS.fg} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open in system browser"
                  disabled={safeExternalUrl === null}
                  onPress={() => {
                    if (safeExternalUrl !== null) {
                      void Linking.openURL(safeExternalUrl).catch(() => undefined);
                    }
                  }}
                  style={[styles.browserIconButton, safeExternalUrl === null && styles.disabled]}
                >
                  <IconExternal size={16} color={COLORS.fg} />
                </Pressable>
              </View>
            )}
            <Pressable accessibilityRole="button" onPress={close}>
              <AppText style={styles.link}>Close</AppText>
            </Pressable>
          </View>
          {tabs.length > 1 && (
            <BrowserTabList
              tabs={tabs}
              selected={
                activeTab === null ? null : { threadId: activeTab.threadId, tabId: activeTab.tabId }
              }
              layout="strip"
              onSelect={selectTab}
            />
          )}
          {activeTab === null ? (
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
              <BrowserStreamView
                key={`${activeTab.threadId}:${activeTab.tabId}:${reconnectKey}`}
                environmentId={choice.project.environmentId}
                target={{ threadId: activeTab.threadId, tabId: activeTab.tabId }}
                active={active}
                paused={paused}
                tabGone={missingSelected}
                onControl={setControl}
                onViewport={setViewport}
                onNextTab={
                  nextTab === undefined
                    ? undefined
                    : () => selectTab({ threadId: nextTab.threadId, tabId: nextTab.tabId })
                }
              />
              <View style={styles.browserFooter}>
                <AppText style={[styles.small, styles.muted]}>
                  {previewStreamControlLabel(control)}
                </AppText>
                {viewport !== null && (
                  <AppText style={[styles.small, styles.faint]}>
                    {viewport.width}×{viewport.height}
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
