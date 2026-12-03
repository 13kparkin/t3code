import { COLORS } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { useContext } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../AppText";
import { ProjectBoards } from "../board/ProjectBoards";
import { forYouOpenCountAtom } from "../foryou/forYouAtoms";
import { type Icon, IconFold, IconProjects, IconUnfold } from "../icons";
import { styles } from "../styles";
import { sidebarModeAtom } from "./sidebarMode";
import { WIDE_TABS } from "./tabs";

/** The desktop's left sidebar on a wide screen: the tabs, the boards by project, and the fold to its rail. */
export function PhoneSidebar({ state, navigation }: BottomTabBarProps) {
  const registry = useContext(RegistryContext);
  const mode = useAtomValue(sidebarModeAtom);
  const openCount = useAtomValue(forYouOpenCountAtom);
  const current = state.routes[state.index]?.name;
  const go = (name: string) => navigation.navigate(name);
  const setMode = (next: typeof mode) => registry.set(sidebarModeAtom, next);
  const icon = (TabIcon: Icon, active: boolean) => (
    <TabIcon color={COLORS.fg} size={16} strokeWidth={1.75} style={!active && styles.railIdle} />
  );

  if (mode === "rail") {
    return (
      <View style={styles.rail} accessibilityRole="menu" accessibilityLabel="Sidebar">
        {WIDE_TABS.map(({ name, icon: TabIcon }) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityLabel={name === "For you" ? `For you, ${openCount} open` : name}
            accessibilityState={{ selected: current === name }}
            onPress={() => go(name)}
            style={styles.railButton}
          >
            {icon(TabIcon, current === name)}
            {name === "For you" && openCount > 0 && <View style={styles.railDot} />}
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Projects"
          onPress={() => setMode("expanded")}
          style={styles.railButton}
        >
          {icon(IconProjects, false)}
        </Pressable>
        <View style={styles.fill} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Show the full sidebar"
          onPress={() => setMode("expanded")}
          style={styles.railButton}
        >
          {icon(IconUnfold, false)}
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.sidebar} accessibilityLabel="Sidebar">
      <View style={styles.brandRow}>
        <View style={styles.brandMark}>
          <AppText style={styles.brandMarkText}>ab</AppText>
        </View>
        <AppText style={styles.bold}>Agent Board</AppText>
      </View>
      {WIDE_TABS.map(({ name, icon: TabIcon }) => (
        <Pressable
          key={name}
          accessibilityRole="button"
          accessibilityState={{ selected: current === name }}
          onPress={() => go(name)}
          style={[styles.sidebarRow, current === name && styles.sidebarRowSelected]}
        >
          {icon(TabIcon, true)}
          <AppText style={styles.fill}>{name}</AppText>
          {name === "For you" && (
            <AppText style={openCount > 0 ? styles.countUrgent : styles.countQuiet}>
              {openCount}
            </AppText>
          )}
        </Pressable>
      ))}
      <AppText style={styles.sidebarSection}>Projects</AppText>
      <ScrollView style={styles.fill}>
        <ProjectBoards navigation={navigation} />
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fold the sidebar to icons"
        onPress={() => setMode("rail")}
        style={styles.sidebarRow}
      >
        {icon(IconFold, true)}
        <AppText style={styles.muted}>Fold</AppText>
      </Pressable>
    </View>
  );
}
