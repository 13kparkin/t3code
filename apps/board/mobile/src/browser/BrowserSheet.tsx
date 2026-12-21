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
import { IconExternal, IconPause, IconPlay } from "../icons";
import { styles } from "../styles";
import { BrowserStreamView } from "./BrowserStreamView";
import { BrowserTabList } from "./BrowserTabList";
import { ExternalUrlBar } from "./ExternalUrlBar";
import {
  browserSheetOpenAtom,
  closeBrowserSheet,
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
  const [paused, setPaused] = useState(false);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const [viewport, setViewport] = useState<PreviewStreamViewport | null>(null);

  if (!open || choice === null) return null;

  const activeTab =
    tabs.find(
      (tab) =>
        selected !== null && tab.threadId === selected.threadId && tab.tabId === selected.tabId,
    ) ??
    tabs[0] ??
    null;
  const safeExternalUrl = activeTab === null ? null : normalizeUrl(activeTab.url);
  const nextTab = tabs.find(
    (tab) =>
      activeTab === null || tab.threadId !== activeTab.threadId || tab.tabId !== activeTab.tabId,
  );
  const close = () => {
    setPaused(false);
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
              onSelect={(tab) => {
                setPaused(false);
                registry.set(selectedBrowserTabAtom, tab);
              }}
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
                key={`${activeTab.threadId}:${activeTab.tabId}`}
                environmentId={choice.project.environmentId}
                target={{ threadId: activeTab.threadId, tabId: activeTab.tabId }}
                active={active}
                paused={paused}
                onControl={setControl}
                onViewport={setViewport}
                onNextTab={
                  nextTab === undefined
                    ? undefined
                    : () => {
                        setPaused(false);
                        registry.set(selectedBrowserTabAtom, {
                          threadId: nextTab.threadId,
                          tabId: nextTab.tabId,
                        });
                      }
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
