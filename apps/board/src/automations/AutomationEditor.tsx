import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { useContext, useState } from "react";

import { ModelPicker } from "../chat/ModelPicker";
import type { PickerValue } from "../domain/picker";
import {
  modelSelectionOf,
  orchestratorPreset,
  pickableInstances,
  pickOf,
} from "../providers/providers";
import { buttonClass } from "../settings/controls/buttonClass";
import { fieldClass } from "../settings/controls/fieldClass";
import { Select } from "../settings/controls/Select";
import { failureText } from "../settings/failureText";
import { projectBoardsAtom } from "../state/boards";
import { defaultOrchestratorAtom } from "../state/defaultOrchestrator";
import { engineProvidersAtom, serverEnvironment } from "../state/server";
import { automationBoards, boardThread, pickedBoard } from "./automationBoard";
import {
  type AutomationDraft,
  EMPTY_DRAFT,
  scheduleFromDraft,
  type ScheduleMode,
  taskToDraft,
  weekdayLabel,
} from "./automationDraft";

const SCHEDULE_MODES = [
  { value: "fixed", title: "At a time of day" },
  { value: "interval", title: "On an interval" },
  { value: "once", title: "Once" },
] as const satisfies ReadonlyArray<{ value: ScheduleMode; title: string }>;

const label = "flex flex-col gap-1 text-xs text-muted";

/**
 * A new automation runs in a board's orchestrator thread, which picks its own model. An edit
 * changes the name, prompt, schedule and model. Other fields keep what the engine stored.
 */
export function AutomationEditor({
  environmentId,
  projects,
  task,
  onClose,
}: {
  environmentId: EnvironmentId;
  projects: ReadonlyArray<{ id: ProjectId; title: string }>;
  task: ScheduledTask | null;
  onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const instances = pickableInstances(useAtomValue(engineProvidersAtom));
  const policy = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.managedPolicy;
  const preset = orchestratorPreset(instances, useAtomValue(defaultOrchestratorAtom));
  const [draft, setDraft] = useState(
    () => (task === null ? null : taskToDraft(task)) ?? EMPTY_DRAFT,
  );
  // Null until the user picks, so an edit keeps the stored selection and its options.
  const [pick, setPick] = useState<PickerValue | null>(null);
  const shownPick = pick ?? (task === null ? preset.value : pickOf(instances, task.modelSelection));
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const boardsState = useAtomValue(projectBoardsAtom(projectId));
  const boards = automationBoards(boardsState);
  const [folder, setFolder] = useState<string | null>(null);
  const board = pickedBoard(boards, folder);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (next: Partial<AutomationDraft>) => setDraft({ ...draft, ...next });

  const newInput = (
    shared: Omit<
      ScheduledTaskUpsertInput,
      "enabled" | "projectId" | "workspaceStrategy" | "runtimeMode" | "interactionMode"
    >,
  ): { input: ScheduledTaskUpsertInput } | { problem: string } => {
    const project = projects.find((entry) => entry.id === projectId);
    if (project === undefined) return { problem: "Pick a project." };
    const target = boardThread(board);
    if ("problem" in target) return target;
    return {
      input: {
        ...shared,
        enabled: true,
        projectId: project.id,
        threadId: target.threadId,
        threadMode: "continue",
        // A bound run ignores the workspace, but the contract needs one.
        workspaceStrategy: { type: "root" },
        runtimeMode: clampManagedRuntimeMode(policy, "full-access") ?? "full-access",
        interactionMode: "default",
      },
    };
  };

  const save = async () => {
    const schedule = scheduleFromDraft(draft);
    if ("problem" in schedule) return setProblem(schedule.problem);
    const modelSelection =
      pick === null && task !== null ? task.modelSelection : modelSelectionOf(instances, shownPick);
    if (modelSelection === null) return setProblem("Pick a model.");
    const shared = {
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      schedule,
      modelSelection,
    };
    setSaving(true);
    setProblem(null);
    // An edit omits the thread and its mode, so the engine keeps the thread a run bound.
    const built =
      task === null
        ? newInput(shared)
        : {
            input: {
              ...shared,
              id: task.id,
              requireExisting: true,
              enabled: task.enabled,
              projectId: task.projectId,
              workspaceStrategy: task.workspaceStrategy,
              runtimeMode: task.runtimeMode,
              interactionMode: task.interactionMode,
            },
          };
    if ("problem" in built) {
      setSaving(false);
      return setProblem(built.problem);
    }
    const result = await runAtomCommand(
      registry,
      serverEnvironment.upsertScheduledTask,
      { environmentId, input: built.input },
      { reportFailure: false },
    );
    setSaving(false);
    if (result._tag === "Failure") return setProblem(failureText(result));
    onClose();
  };

  return (
    <form
      aria-label={task === null ? "New automation" : `Edit ${task.title}`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="flex flex-col gap-3 px-3 py-3"
    >
      <label className={label}>
        Name
        <input
          value={draft.title}
          onChange={(event) => change({ title: event.target.value })}
          className={fieldClass}
        />
      </label>
      <label className={label}>
        Prompt
        <textarea
          value={draft.prompt}
          rows={4}
          onChange={(event) => change({ prompt: event.target.value })}
          className={`${fieldClass} resize-y leading-relaxed`}
        />
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Schedule
          <Select
            label="Schedule"
            value={draft.scheduleMode}
            options={SCHEDULE_MODES}
            onChange={(scheduleMode) => change({ scheduleMode })}
          />
        </label>
        {draft.scheduleMode === "fixed" && (
          <label className={label}>
            Time
            <input
              type="time"
              value={draft.timeOfDay}
              onChange={(event) => change({ timeOfDay: event.target.value })}
              className={fieldClass}
            />
          </label>
        )}
        {draft.scheduleMode === "interval" && (
          <label className={label}>
            Every (minutes)
            <input
              type="number"
              min={1}
              value={draft.intervalMinutes}
              onChange={(event) => change({ intervalMinutes: event.target.value })}
              className={`${fieldClass} w-24`}
            />
          </label>
        )}
        {draft.scheduleMode === "once" && (
          <label className={label}>
            Date and time
            <input
              type="datetime-local"
              value={draft.runAt}
              onChange={(event) => change({ runAt: event.target.value })}
              className={fieldClass}
            />
          </label>
        )}
      </div>
      {draft.scheduleMode === "fixed" && (
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="mb-1 text-xs text-muted">Days (none means every day)</legend>
          {[0, 1, 2, 3, 4, 5, 6].map((day) => {
            const on = draft.weekdays.has(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const weekdays = new Set(draft.weekdays);
                  if (on) weekdays.delete(day);
                  else weekdays.add(day);
                  change({ weekdays });
                }}
                className={`rounded-md border px-2 py-0.5 text-xs ${on ? "border-sky-500 text-fg" : "border-line text-muted"}`}
              >
                {weekdayLabel(day)}
              </button>
            );
          })}
        </fieldset>
      )}
      {task === null && (
        <div className="flex flex-wrap items-end gap-3">
          <label className={label}>
            Project
            <Select
              label="Project"
              value={projectId}
              options={projects.map((entry) => ({ value: entry.id, title: entry.title }))}
              onChange={setProjectId}
            />
          </label>
          <label className={label}>
            Board
            {board !== undefined ? (
              <Select
                label="Board"
                value={board.folder}
                options={boards.map((entry) => ({ value: entry.folder, title: entry.board.name }))}
                onChange={setFolder}
              />
            ) : boardsState.status === "failed" ? (
              <span role="alert" className="py-1 break-words text-red-400">
                {boardsState.message}
              </span>
            ) : (
              <span className="py-1 text-faint">
                {boardsState.status === "loading" ? "Loading boards" : "No boards yet"}
              </span>
            )}
          </label>
        </div>
      )}
      {task !== null && (
        <div className={label}>
          Model
          <ModelPicker
            dropDown
            instances={instances}
            value={shownPick}
            onChange={setPick}
            switchBlocked={null}
            open={pickerOpen}
            onOpenChange={setPickerOpen}
          />
        </div>
      )}
      {problem !== null && (
        <p role="alert" className="text-xs break-words text-red-400">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-sky-500 px-2.5 py-1 font-medium text-white enabled:hover:bg-sky-400 disabled:opacity-50"
        >
          {saving ? "Saving…" : task === null ? "Create automation" : "Save"}
        </button>
        <button type="button" onClick={onClose} className={buttonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}
