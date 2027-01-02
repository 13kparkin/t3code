import { LANE_HEAD, type LaneBox } from "@agent-board/app/board/layout";
import { toneStyle } from "@agent-board/app/theme/tokens";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";

/** A lane at the desktop's place and size, its cards scrolling inside it as on the desktop. */
export function CanvasLane({
  lane,
  count,
  children,
}: {
  lane: LaneBox;
  count: number;
  children: ReactNode;
}) {
  return (
    <View
      accessibilityLabel={`${lane.label} lane`}
      style={[
        styles.canvasFrame,
        { left: lane.x, top: lane.y, width: lane.width, height: lane.height },
      ]}
    >
      <View style={[styles.laneHead, { height: LANE_HEAD }]}>
        <AppText style={[styles.laneTag, styles.shrink, toneStyle(lane.tone)]} numberOfLines={1}>
          {lane.label}
        </AppText>
        <AppText style={[styles.small, styles.faint, styles.noShrink]}>{count}</AppText>
      </View>
      <ScrollView nestedScrollEnabled style={styles.fill}>
        {children}
      </ScrollView>
    </View>
  );
}
