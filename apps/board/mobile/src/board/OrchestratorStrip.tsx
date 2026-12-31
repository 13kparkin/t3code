import { cloudSettings } from "@agent-board/app/domain/board";
import { isReviewTemplateOff } from "@agent-board/app/domain/reviewTemplate";
import { COLORS } from "@agent-board/app/theme/tokens";
import { RegistryContext } from "@effect/atom-react";
import { useContext, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { openBrowserTab } from "../browser";
import { IconBrowser, IconCollapse, IconExpand } from "../icons";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { BuilderControls } from "./BuilderControls";
import { useThreadAsking } from "./family";

export function OrchestratorStrip({
  choice,
  builders,
  cloud,
}: {
  choice: ShownBoard;
  builders: number;
  cloud: { readonly live: number; readonly unknown: number };
}) {
  const registry = useContext(RegistryContext);
  const [open, setOpen] = useState(false);
  const { board } = choice.listed;
  const asking = useThreadAsking(choice.project.environmentId, board.orchestratorThreadId);
  const settings = cloudSettings(board);
  const Chevron = open ? IconCollapse : IconExpand;
  return (
    <View style={styles.strip}>
      <View style={styles.browserHeaderRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Orchestrator builders"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={[styles.stripHeader, styles.fill]}
        >
          <AppText style={styles.bold}>Orchestrator</AppText>
          {asking && <AppText style={[styles.small, styles.warn]}>Waiting on you</AppText>}
          <AppText style={[styles.small, styles.muted, styles.fill]} numberOfLines={1}>
            Local {builders}/{board.builderCap} · Cloud {cloud.live}/{settings.cloudBuilderCap}
            {settings.preferCloud && " · Prefer cloud"}
            {isReviewTemplateOff(board.reviewTemplate) && " · Review: Off"}
          </AppText>
          <Chevron size={18} color={COLORS.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open agent browser"
          onPress={() => openBrowserTab(registry, null, false)}
          style={styles.browserStripButton}
        >
          <IconBrowser size={16} color={COLORS.fg} />
          <AppText style={[styles.small, styles.bold]}>Browser</AppText>
        </Pressable>
      </View>
      {open && <BuilderControls choice={choice} builders={builders} cloud={cloud} />}
    </View>
  );
}
