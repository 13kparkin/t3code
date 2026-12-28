import { failureText } from "@agent-board/app/settings/failureText";
import { useUsageClock } from "@agent-board/app/usage/useUsageClock";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { serverEnvironment } from "../../connection/engine";
import { styles } from "../../styles";
import { AutomationEditor } from "../automations/AutomationEditor";
import { AutomationRow } from "../automations/AutomationRow";
import type { EnginePageProps } from "../pageProps";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

export function AutomationsPage({ environmentId }: EnginePageProps) {
  const registry = useContext(RegistryContext);
  const tasksResult = useAtomValue(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const nowMs = useUsageClock();
  const list = AsyncResult.getOrElse(tasksResult, () => null);
  const tasks = list?.tasks ?? [];
  const [editing, setEditing] = useState<{ task: ScheduledTask | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (id: string, work: () => Promise<{ _tag: string; cause?: unknown }>) => {
    setBusyId(id);
    setError(null);
    const result = await work();
    setBusyId(null);
    return result;
  };

  const toggle = async (task: ScheduledTask, enabled: boolean) => {
    await act(task.id, async () => {
      const result = await runAtomCommand(
        registry,
        serverEnvironment.setScheduledTaskEnabled,
        { environmentId, input: { id: task.id, enabled } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") setError(failureText(result));
      return result;
    });
  };

  const runNow = async (task: ScheduledTask) => {
    await act(task.id, async () => {
      const result = await runAtomCommand(
        registry,
        serverEnvironment.runScheduledTaskNow,
        { environmentId, input: { id: task.id } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") setError(failureText(result));
      return result;
    });
  };

  const remove = async (task: ScheduledTask) => {
    await act(task.id, async () => {
      const result = await runAtomCommand(
        registry,
        serverEnvironment.deleteScheduledTask,
        { environmentId, input: { id: task.id } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") setError(failureText(result));
      return result;
    });
  };

  return (
    <View style={pageStyles.container}>
      <Section title="Automations">
        <Row
          title="Scheduled tasks"
          description="Live list from your engine."
          first
          control={
            <Pressable
              accessibilityRole="button"
              style={[styles.button, pageStyles.compact]}
              onPress={() => setEditing({ task: null })}
            >
              <AppText style={[styles.small, styles.buttonText]}>New</AppText>
            </Pressable>
          }
        >
          {error !== null && (
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              {error}
            </AppText>
          )}
        </Row>
        {tasks.length === 0 ? (
          <Row
            title="No automations yet"
            description="Create a scheduled task to run a board agent automatically."
          />
        ) : (
          tasks.map((task) => (
            <AutomationRow
              key={task.id}
              task={task}
              timeZone={list?.timeZone}
              nowMs={nowMs}
              busy={busyId === task.id}
              onToggle={(enabled) => void toggle(task, enabled)}
              onRunNow={() => void runNow(task)}
              onEdit={() => setEditing({ task })}
              onDelete={() => void remove(task)}
            />
          ))
        )}
      </Section>

      {editing !== null && (
        <AutomationEditor
          key={editing.task?.id ?? "new"}
          environmentId={environmentId}
          task={editing.task}
          visible
          onClose={() => setEditing(null)}
        />
      )}
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
  compact: { paddingHorizontal: 12, paddingVertical: 6 },
});
