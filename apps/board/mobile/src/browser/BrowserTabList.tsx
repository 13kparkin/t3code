import { Pressable, ScrollView } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import type { AgentTabRef, BoardBrowserTab } from "./boardPreviewThreads";

export function BrowserTabList({
  tabs,
  selected,
  layout,
  onSelect,
}: {
  tabs: ReadonlyArray<BoardBrowserTab>;
  selected: AgentTabRef | null;
  layout: "vertical" | "strip";
  onSelect: (tab: AgentTabRef) => void;
}) {
  const isSelected = (tab: BoardBrowserTab) =>
    selected !== null && selected.threadId === tab.threadId && selected.tabId === tab.tabId;

  if (layout === "strip") {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.browserTabStrip}
        contentContainerStyle={styles.browserTabStripContent}
      >
        {tabs.map((tab) => {
          const active = isSelected(tab);
          return (
            <Pressable
              key={`${tab.threadId}:${tab.tabId}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onSelect({ threadId: tab.threadId, tabId: tab.tabId })}
              style={[styles.browserTabPill, active && styles.browserTabPillSelected]}
            >
              <AppText style={styles.small} numberOfLines={1}>
                {tab.pageTitle}
              </AppText>
              <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
                {tab.threadTitle}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.fill}>
      {tabs.map((tab) => {
        const active = isSelected(tab);
        return (
          <Pressable
            key={`${tab.threadId}:${tab.tabId}`}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect({ threadId: tab.threadId, tabId: tab.tabId })}
            style={[styles.browserTabRow, active && styles.browserTabRowSelected]}
          >
            <AppText style={[styles.small, styles.bold]} numberOfLines={1}>
              {tab.pageTitle}
            </AppText>
            <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
              {tab.threadTitle}
            </AppText>
            {tab.url !== "" && (
              <AppText style={[styles.small, styles.muted]} numberOfLines={1}>
                {tab.url}
              </AppText>
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
