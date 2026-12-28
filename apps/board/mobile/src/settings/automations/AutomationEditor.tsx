import {
  type AutomationDraft,
  EMPTY_DRAFT,
  runAtFromText,
  runAtText,
  scheduleFromDraft,
  type ScheduleMode,
  taskToDraft,
  weekdayLabel,
} from "@agent-board/app/automations/automationDraft";
import type { PickerValue } from "@agent-board/app/domain/picker";
import {
  defaultPick,
  modelSelectionOf,
  pickableInstances,
  pickOf,
} from "@agent-board/app/providers/providers";
import { failureText } from "@agent-board/app/settings/failureText";
import { COLORS } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { useContext, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../AppText";
import { AppTextInput } from "../../AppTextInput";
import { boardListAtom } from "../../board/files";
import {
  engineProvidersAtom,
  environmentProjects,
  serverEnvironment,
} from "../../connection/engine";
import { styles } from "../../styles";
import { ModelPickerSheet } from "../ui/ModelPickerSheet";
import { SelectSheet } from "../ui/SelectSheet";

const SCHEDULE_MODES: ReadonlyArray<{ value: ScheduleMode; title: string }> = [
  { value: "fixed", title: "Daily or weekly at a time" },
  { value: "interval", title: "Every N minutes" },
  { value: "once", title: "Once" },
];

const WEEKDAY_INDICES = [0, 1, 2, 3, 4, 5, 6] as const;

export function AutomationEditor({
  environmentId,
  task,
  visible,
  onClose,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask | null;
  visible: boolean;
  onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const providers = useAtomValue(engineProvidersAtom);
  const allProjects = useAtomValue(environmentProjects.projectsAtom);
  const projects = allProjects.filter((entry) => entry.archivedAt == null);
  const boardList = useAtomValue(boardListAtom);
  const boards =
    boardList !== null && !(boardList instanceof Error)
      ? boardList.boards.flatMap((entry) =>
          entry.listed.ok
            ? [{ key: entry.key, project: entry.project, board: entry.listed.board }]
            : [],
        )
      : [];
  const instances = pickableInstances(providers);
  const preset = defaultPick(instances);

  const [draft, setDraft] = useState<AutomationDraft>(
    () => (task === null ? null : taskToDraft(task)) ?? EMPTY_DRAFT,
  );
  const [runAtInput, setRunAtInput] = useState(() => runAtText(draft));
  const [pick, setPick] = useState<PickerValue | null>(null);
  const shownPick = pick ?? (task === null ? preset.value : pickOf(instances, task.modelSelection));
  const [projectId, setProjectId] = useState(task?.projectId ?? projects[0]?.id ?? "");
  const projectBoards = boards.filter((entry) => entry.project.id === projectId);
  const [boardKey, setBoardKey] = useState(projectBoards[0]?.key ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const zone = scheduleTimeZoneLabel(undefined);

  const change = (patch: Partial<AutomationDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setProblem(null);
  };

  const toggleDay = (day: number) => {
    setDraft((prev) => {
      const next = new Set(prev.weekdays);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return { ...prev, weekdays: next };
    });
    setProblem(null);
  };

  const save = async () => {
    const nextDraft: AutomationDraft =
      draft.scheduleMode === "once" ? { ...draft, runAt: runAtFromText(runAtInput) } : draft;
    const schedule = scheduleFromDraft(nextDraft);
    if ("problem" in schedule) {
      setProblem(schedule.problem);
      return;
    }
    const modelSelection =
      pick === null && task !== null ? task.modelSelection : modelSelectionOf(instances, shownPick);
    if (modelSelection === null) {
      setProblem("Pick a model.");
      return;
    }
    const shared = {
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      schedule,
      modelSelection,
    };

    let input: ScheduledTaskUpsertInput;
    if (task !== null) {
      input = {
        ...shared,
        id: task.id,
        requireExisting: true,
        enabled: task.enabled,
        projectId: task.projectId,
        workspaceStrategy: task.workspaceStrategy,
        runtimeMode: task.runtimeMode,
        interactionMode: task.interactionMode,
      };
    } else {
      const project = projects.find((entry) => entry.id === projectId);
      if (project === undefined) {
        setProblem("Pick a project.");
        return;
      }
      const chosenBoard = projectBoards.find((entry) => entry.key === boardKey) ?? projectBoards[0];
      const threadId = chosenBoard?.board.orchestratorThreadId ?? null;
      if (threadId === null) {
        setProblem("Pick a board with a running orchestrator.");
        return;
      }
      input = {
        ...shared,
        enabled: true,
        projectId: project.id,
        threadId: ThreadId.make(threadId),
        threadMode: "continue",
        workspaceStrategy: { type: "root" },
        runtimeMode: "full-access",
        interactionMode: "default",
      };
    }

    setSaving(true);
    setProblem(null);
    const result = await runAtomCommand(
      registry,
      serverEnvironment.upsertScheduledTask,
      { environmentId, input },
      { reportFailure: false },
    );
    setSaving(false);
    if (result._tag === "Success") onClose();
    else setProblem(failureText(result));
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet}>
          <View style={[styles.header, styles.sheetTop]}>
            <Pressable accessibilityRole="button" onPress={onClose}>
              <AppText style={styles.muted}>Cancel</AppText>
            </Pressable>
            <AppText style={[styles.headerText, editorStyles.center]}>
              {task === null ? "New automation" : "Edit automation"}
            </AppText>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()}>
              <AppText style={[styles.link, saving && styles.disabled]}>
                {saving ? "Saving…" : "Save"}
              </AppText>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={editorStyles.body} keyboardShouldPersistTaps="handled">
            <View style={editorStyles.field}>
              <AppText style={editorStyles.label}>Name</AppText>
              <AppTextInput
                accessibilityLabel="Automation name"
                value={draft.title}
                onChangeText={(title) => change({ title })}
                placeholder="Weekly sync"
              />
            </View>

            <View style={editorStyles.field}>
              <AppText style={editorStyles.label}>Prompt</AppText>
              <AppTextInput
                accessibilityLabel="Automation prompt"
                value={draft.prompt}
                onChangeText={(prompt) => change({ prompt })}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
                placeholder="What should the agent do?"
                style={editorStyles.multiline}
              />
            </View>

            <View style={editorStyles.field}>
              <AppText style={editorStyles.label}>Schedule</AppText>
              <SelectSheet
                label="Schedule"
                value={draft.scheduleMode}
                options={SCHEDULE_MODES}
                onChange={(scheduleMode) => change({ scheduleMode })}
              />
            </View>

            {draft.scheduleMode === "interval" && (
              <View style={editorStyles.field}>
                <AppText style={editorStyles.label}>Every N minutes</AppText>
                <AppTextInput
                  accessibilityLabel="Interval minutes"
                  value={draft.intervalMinutes}
                  onChangeText={(intervalMinutes) => change({ intervalMinutes })}
                  keyboardType="number-pad"
                  placeholder="60"
                />
              </View>
            )}

            {draft.scheduleMode === "fixed" && (
              <>
                <View style={editorStyles.field}>
                  <AppText style={editorStyles.label}>
                    Time of day (HH:MM{zone ? `, ${zone}` : ""})
                  </AppText>
                  <AppTextInput
                    accessibilityLabel="Time of day"
                    value={draft.timeOfDay}
                    onChangeText={(timeOfDay) => change({ timeOfDay })}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="09:00"
                  />
                </View>
                <View style={editorStyles.field}>
                  <AppText style={editorStyles.label}>Days</AppText>
                  <View style={editorStyles.days}>
                    {WEEKDAY_INDICES.map((day) => {
                      const active = draft.weekdays.has(day);
                      return (
                        <Pressable
                          key={day}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => toggleDay(day)}
                          style={[editorStyles.dayChip, active && editorStyles.dayChipActive]}
                        >
                          <AppText
                            style={[
                              styles.small,
                              active ? editorStyles.dayTextActive : styles.muted,
                            ]}
                          >
                            {weekdayLabel(day)}
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </>
            )}

            {draft.scheduleMode === "once" && (
              <View style={editorStyles.field}>
                <AppText style={editorStyles.label}>
                  Run at (YYYY-MM-DD HH:MM{zone ? `, ${zone}` : ""})
                </AppText>
                <AppTextInput
                  accessibilityLabel="Run at"
                  value={runAtInput}
                  onChangeText={(value) => {
                    setRunAtInput(value);
                    setProblem(null);
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="2026-12-25 09:00"
                />
              </View>
            )}

            {task === null && (
              <>
                <View style={editorStyles.field}>
                  <AppText style={editorStyles.label}>Project</AppText>
                  <SelectSheet
                    label="Project"
                    value={projectId}
                    options={projects.map((project) => ({
                      value: project.id,
                      title: project.title,
                    }))}
                    onChange={(next) => {
                      setProjectId(next);
                      setBoardKey("");
                    }}
                  />
                </View>
                <View style={editorStyles.field}>
                  <AppText style={editorStyles.label}>Board</AppText>
                  <SelectSheet
                    label="Board"
                    value={
                      projectBoards.find((entry) => entry.key === boardKey)?.key ??
                      projectBoards[0]?.key ??
                      ""
                    }
                    options={projectBoards.map((entry) => ({
                      value: entry.key,
                      title: entry.board.name,
                    }))}
                    onChange={setBoardKey}
                  />
                </View>
              </>
            )}

            <View style={editorStyles.field}>
              <AppText style={editorStyles.label}>Model</AppText>
              <ModelPickerSheet
                label="Automation model"
                instances={instances}
                value={shownPick}
                onChange={setPick}
              />
            </View>

            {problem !== null && (
              <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                {problem}
              </AppText>
            )}
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const editorStyles = StyleSheet.create({
  center: { textAlign: "center" },
  body: { gap: 16, padding: 16, paddingBottom: 40 },
  field: { gap: 6 },
  label: { color: COLORS.muted, fontSize: 12, fontWeight: "500" },
  multiline: { minHeight: 96 },
  days: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  dayChip: {
    alignItems: "center",
    borderColor: COLORS.line,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 10,
  },
  dayChipActive: { backgroundColor: COLORS.hover, borderColor: COLORS.focus },
  dayTextActive: { color: COLORS.fg, fontWeight: "600" },
});
