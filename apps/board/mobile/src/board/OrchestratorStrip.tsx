import { cloudSettings } from "@agent-board/app/domain/board";
import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { IconCollapse, IconExpand } from "../icons";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { BuilderControls } from "./BuilderControls";

/** The orchestrator card's builder controls on a narrow phone: one line that opens to Prefer cloud and both caps. */
export function OrchestratorStrip({
  choice,
  builders,
  cloud,
}: {
  choice: ShownBoard;
  builders: number;
  cloud: { readonly live: number; readonly unknown: number };
}) {
  const [open, setOpen] = useState(false);
  const { board } = choice.listed;
  const settings = cloudSettings(board);
  const Chevron = open ? IconCollapse : IconExpand;
  return (
    <View style={styles.strip}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Orchestrator builders"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.stripHeader}
      >
        <AppText style={styles.bold}>Orchestrator</AppText>
        <AppText style={[styles.small, styles.muted, styles.fill]} numberOfLines={1}>
          Local {builders}/{board.builderCap} · Cloud {cloud.live}/{settings.cloudBuilderCap}
          {settings.preferCloud && " · Prefer cloud"}
        </AppText>
        <Chevron size={18} color={COLORS.muted} />
      </Pressable>
      {open && <BuilderControls choice={choice} builders={builders} cloud={cloud} />}
    </View>
  );
}
