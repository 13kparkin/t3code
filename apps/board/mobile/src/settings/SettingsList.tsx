import { COLORS } from "@agent-board/app/theme/tokens";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "../AppText";
import { IconForward } from "../icons";
import { styles } from "../styles";
import type { PageEntry } from "./pages";
import type { PhoneSettingsPage } from "./settingsNav";

export function SettingsList({
  pages,
  selected,
  chevrons = false,
  width,
  onSelect,
}: {
  pages: ReadonlyArray<PageEntry>;
  selected?: PhoneSettingsPage | null;
  chevrons?: boolean;
  width?: number;
  onSelect: (page: PhoneSettingsPage) => void;
}) {
  return (
    <ScrollView
      style={[
        listStyles.panel,
        width !== undefined
          ? {
              flexGrow: 0,
              flexShrink: 0,
              width,
              borderRightColor: COLORS.line,
              borderRightWidth: StyleSheet.hairlineWidth,
            }
          : styles.fill,
      ]}
      contentContainerStyle={listStyles.content}
    >
      <AppText style={listStyles.heading}>Settings</AppText>
      {pages.map((entry) => {
        const PageIcon = entry.icon;
        const active = selected === entry.id;
        return (
          <Pressable
            key={entry.id}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(entry.id)}
            style={[styles.sidebarRow, styles.touchRow, active && styles.sidebarRowSelected]}
          >
            <PageIcon size={16} color={COLORS.muted} strokeWidth={1.75} />
            <AppText style={listStyles.title} numberOfLines={1}>
              {entry.title}
            </AppText>
            {chevrons && <IconForward size={16} color={COLORS.faint} strokeWidth={1.75} />}
          </Pressable>
        );
      })}
      <View style={listStyles.footer} />
    </ScrollView>
  );
}

const listStyles = StyleSheet.create({
  panel: { backgroundColor: COLORS.bg },
  content: { gap: 2, paddingHorizontal: 10, paddingVertical: 12 },
  heading: {
    color: COLORS.muted,
    fontSize: 13,
    fontWeight: "500",
    paddingHorizontal: 8,
    paddingBottom: 6,
  },
  title: { flex: 1, fontSize: 14 },
  footer: { height: 24 },
});
