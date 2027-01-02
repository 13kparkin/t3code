import {
  BOARD_SECTIONS,
  type LaneTag,
  ORCHESTRATOR_BOX,
  sectionFilterId,
} from "@agent-board/app/board/layout";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { BuilderControls } from "./BuilderControls";
import { useThreadAsking } from "./family";

/** The desktop's orchestrator card: the board, its section toggles, the tags that show or hide lanes, and the builder controls. */
export function CanvasOrchestratorCard({
  choice,
  builders,
  supervisors,
  cloud,
  name,
  started,
  tags,
  hidden,
  onToggle,
  onHeight,
}: {
  choice: ShownBoard;
  builders: number;
  supervisors: number;
  cloud: { readonly live: number; readonly unknown: number };
  name: string;
  started: boolean;
  tags: ReadonlyArray<LaneTag>;
  hidden: ReadonlySet<string>;
  onToggle: (filterId: string) => void;
  onHeight?: (height: number) => void;
}) {
  const asking = useThreadAsking(
    choice.project.environmentId,
    choice.listed.board.orchestratorThreadId,
  );
  return (
    <View
      accessibilityLabel="Orchestrator card"
      onLayout={
        onHeight === undefined ? undefined : (event) => onHeight(event.nativeEvent.layout.height)
      }
      style={[
        styles.orchestratorCard,
        { left: ORCHESTRATOR_BOX.x, top: ORCHESTRATOR_BOX.y, width: ORCHESTRATOR_BOX.width },
      ]}
    >
      <View style={styles.cardRow}>
        <AppText style={[styles.bold, styles.fill]} numberOfLines={1}>
          {name}
        </AppText>
        <AppText style={[styles.cardStatus, asking && styles.warn]}>
          {asking ? "Waiting on you" : started ? "Started" : "Not started"}
        </AppText>
      </View>
      <View style={styles.cardRow}>
        <AppText style={[styles.small, styles.faint, styles.fill]}>Orchestrator</AppText>
        {BOARD_SECTIONS.map(({ id, label }) => {
          const on = !hidden.has(sectionFilterId(id));
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onToggle(sectionFilterId(id))}
              style={[styles.sectionToggle, on && styles.sectionToggleOn]}
            >
              <AppText style={[styles.small, on ? undefined : styles.muted]}>{label}</AppText>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.tagRow}>
        {tags.map(({ id, label, count }) => {
          const on = !hidden.has(id);
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onToggle(id)}
              style={[styles.tagChip, on && styles.tagChipOn]}
            >
              <AppText style={[styles.small, on ? undefined : styles.faint]}>
                {label} {count}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      <BuilderControls
        choice={choice}
        builders={builders}
        supervisors={supervisors}
        cloud={cloud}
      />
    </View>
  );
}
