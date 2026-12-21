import { COLORS } from "@agent-board/app/theme/tokens";
import { previewStreamControlLabel } from "@t3tools/client-runtime/preview/server-browser-stream";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import type { ShownBoard } from "../board/BoardFrame";
import { appActiveAtom } from "../board/files";
import { IconExternal, IconPause, IconPlay, IconRefresh } from "../icons";
import { styles } from "../styles";
import { BrowserStreamView } from "./BrowserStreamView";
import { BrowserTabList } from "./BrowserTabList";
import { ExternalUrlBar } from "./ExternalUrlBar";
import { useBrowserViewerState } from "./useBrowserViewerState";

export function BrowserPane({ choice }: { choice: ShownBoard }) {
  const appActive = useAtomValue(appActiveAtom);
  const isFocused = useIsFocused();
  const active = appActive && isFocused;
  const viewer = useBrowserViewerState(choice, active);
  const PauseIcon = viewer.paused ? IconPlay : IconPause;

  return (
    <View style={styles.browserSplit}>
      <View style={styles.browserSidebar}>
        <AppText style={styles.browserTabListHeader}>Agent tabs ({viewer.tabs.length})</AppText>
        {viewer.tabs.length === 0 ? (
          <View style={styles.body}>
            <AppText style={[styles.small, styles.faint]}>No agent browser tabs open.</AppText>
          </View>
        ) : (
          <BrowserTabList
            tabs={viewer.tabs}
            selected={
              viewer.activeTab === null
                ? null
                : { threadId: viewer.activeTab.threadId, tabId: viewer.activeTab.tabId }
            }
            layout="vertical"
            onSelect={viewer.selectTab}
          />
        )}
        <ExternalUrlBar />
      </View>
      <View style={styles.browserPane}>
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
            <View style={styles.browserToolbar}>
              <View style={styles.headerTitleBox}>
                <AppText style={styles.bold} numberOfLines={1}>
                  {viewer.activeTab.pageTitle}
                </AppText>
                {viewer.activeTab.url !== "" && (
                  <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
                    {viewer.activeTab.url}
                  </AppText>
                )}
              </View>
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
      </View>
    </View>
  );
}
