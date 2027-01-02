import { cloudSettings } from "@agent-board/app/domain/board";
import { isReviewTemplateOff } from "@agent-board/app/domain/reviewTemplate";
import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { IconCollapse, IconExpand } from "../icons";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { BuilderControls } from "./BuilderControls";
import { useThreadAsking } from "./family";

export function OrchestratorStrip({
  choice,
  builders,
  supervisors,
  cloud,
}: {
  choice: ShownBoard;
  builders: number;
  supervisors: number;
  cloud: { readonly live: number; readonly unknown: number };
}) {
  const [open, setOpen] = useState(false);
  const { board } = choice.listed;
  const asking = useThreadAsking(choice.project.environmentId, board.orchestratorThreadId);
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
        {asking && <AppText style={[styles.small, styles.warn]}>Waiting on you</AppText>}
        <AppText style={[styles.small, styles.muted, styles.fill]} numberOfLines={1}>
          Local {builders}/{board.builderCap}
          {supervisors > 0 && ` · ${supervisors} sup`} · Cloud {cloud.live}/
          {settings.cloudBuilderCap}
          {settings.preferCloud && " · Prefer cloud"}
          {board.supervisors === true && " · Supervisors"}
          {isReviewTemplateOff(board.reviewTemplate) && " · Review: Off"}
        </AppText>
        <Chevron size={18} color={COLORS.muted} />
      </Pressable>
      {open && (
        <BuilderControls
          choice={choice}
          builders={builders}
          supervisors={supervisors}
          cloud={cloud}
        />
      )}
    </View>
  );
}
