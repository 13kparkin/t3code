import { COLORS } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { IconBoard } from "../icons";
import { useWide } from "../shell/useWide";
import { styles } from "../styles";
import { boardListAtom, chooseBoard, shownBoardAtom } from "./files";

/** The boards by project with the shown one marked, for the wide sidebar and the Projects tab. */
export function ProjectBoards({ navigation }: { navigation: Parameters<typeof chooseBoard>[1] }) {
  const registry = useContext(RegistryContext);
  const list = useAtomValue(boardListAtom);
  const shown = useAtomValue(shownBoardAtom);
  const wide = useWide();
  const boards = list === null || list instanceof Error ? [] : list.boards;
  const projects = [...new Set(boards.map((choice) => choice.project.title))];
  return projects.map((title) => (
    <View key={title}>
      <AppText style={[styles.sidebarRow, styles.bold]}>{title}</AppText>
      {boards
        .filter((choice) => choice.project.title === title)
        .map((choice) => (
          <Pressable
            key={choice.key}
            accessibilityRole="button"
            accessibilityState={{ selected: shown?.key === choice.key }}
            onPress={() => chooseBoard(registry, navigation, choice.key)}
            style={[
              styles.sidebarRow,
              styles.sidebarBoard,
              !wide && styles.touchRow,
              shown?.key === choice.key && styles.sidebarRowSelected,
            ]}
          >
            <IconBoard color={COLORS.fg} size={16} strokeWidth={1.75} />
            <AppText style={styles.fill} numberOfLines={1}>
              {choice.listed.ok ? choice.listed.board.name : choice.listed.folder}
            </AppText>
          </Pressable>
        ))}
    </View>
  ));
}
