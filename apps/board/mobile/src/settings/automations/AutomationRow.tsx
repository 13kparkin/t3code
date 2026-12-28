import {
  nextRunText,
  scheduleLabel,
  taskToDraft,
} from "@agent-board/app/automations/automationDraft";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { styles } from "../../styles";
import { Row } from "../ui/Row";
import { SettingSwitch } from "../ui/SettingSwitch";

export function AutomationRow({
  task,
  timeZone,
  nowMs,
  busy,
  first = false,
  onToggle,
  onRunNow,
  onEdit,
  onDelete,
}: {
  task: ScheduledTask;
  timeZone: string | undefined;
  nowMs: number;
  busy: boolean;
  first?: boolean;
  onToggle: (enabled: boolean) => void;
  onRunNow: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const editable = taskToDraft(task) !== null;
  const description = `${scheduleLabel(task.schedule, timeZone, task.nextRunAt)} · ${nextRunText(task, nowMs)}`;

  const confirmDelete = () => {
    Alert.alert("Delete automation?", task.title, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: onDelete },
    ]);
  };

  return (
    <Row
      title={task.title}
      description={description}
      first={first}
      control={
        <SettingSwitch
          label={`${task.title} enabled`}
          value={task.enabled}
          disabled={busy}
          onChange={onToggle}
        />
      }
    >
      <View style={rowStyles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={[styles.quietButton, rowStyles.compact, busy && styles.disabled]}
          onPress={onRunNow}
        >
          <AppText style={styles.small}>Run now</AppText>
        </Pressable>
        {editable ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            style={[styles.quietButton, rowStyles.compact, busy && styles.disabled]}
            onPress={onEdit}
          >
            <AppText style={styles.small}>Edit</AppText>
          </Pressable>
        ) : (
          <AppText style={[styles.small, styles.faint]}>Edit in T3</AppText>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={[styles.quietButton, rowStyles.compact, busy && styles.disabled]}
          onPress={confirmDelete}
        >
          <AppText style={[styles.small, styles.error]}>Delete</AppText>
        </Pressable>
      </View>
    </Row>
  );
}

const rowStyles = StyleSheet.create({
  actions: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 },
  compact: { paddingHorizontal: 10, paddingVertical: 6 },
});
