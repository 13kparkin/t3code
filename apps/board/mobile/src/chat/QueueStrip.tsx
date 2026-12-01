import type { QueueRow } from "@agent-board/app/chat/queue";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";

const LABEL = { sending: "Sending", queued: "Queued", steering: "Steering" } as const;

/** Messages waiting for the running turn, with the desktop's Steer now and Delete. */
export function QueueStrip({
  rows,
  canSteer,
  onDelete,
  onSteer,
}: {
  rows: ReadonlyArray<QueueRow>;
  canSteer: boolean;
  onDelete: (row: QueueRow) => void;
  onSteer: (row: QueueRow) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <View style={styles.queue} accessibilityLabel="Messages waiting to be sent">
      {rows.map((row) => (
        <View key={row.key} style={styles.cardRow}>
          <AppText style={[styles.small, row.delivery === "steering" ? null : styles.faint]}>
            {LABEL[row.delivery]}
          </AppText>
          <AppText style={styles.queueText} numberOfLines={1}>
            {row.text}
          </AppText>
          {row.delivery === "queued" && canSteer && row.runId !== null && (
            <Pressable accessibilityRole="button" onPress={() => onSteer(row)} hitSlop={8}>
              <AppText style={[styles.small, styles.link]}>Steer now</AppText>
            </Pressable>
          )}
          {row.delivery === "queued" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete queued message"
              onPress={() => onDelete(row)}
              hitSlop={8}
            >
              <AppText style={[styles.small, styles.link]}>Delete</AppText>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}
