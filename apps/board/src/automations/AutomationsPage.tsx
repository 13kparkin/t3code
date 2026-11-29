import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { buttonClass } from "../settings/controls/buttonClass";
import { SettingsSection } from "../settings/SettingsSection";
import { environmentProjects } from "../state/projects";
import { serverEnvironment } from "../state/server";
import { AutomationEditor } from "./AutomationEditor";
import { type AutomationDraft, EMPTY_DRAFT, taskToDraft } from "./automationDraft";
import { AutomationRow } from "./AutomationRow";

type Editing = { readonly task: ScheduledTask | null; readonly draft: AutomationDraft };

/** The engine's scheduled tasks. The engine runs them; this page lists and changes them. */
export function AutomationsPage({ environmentId }: { environmentId: EnvironmentId }) {
  const live = useAtomValue(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
  const list = AsyncResult.getOrElse(live, () => null);
  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.archivedAt == null,
  );
  const [editing, setEditing] = useState<Editing | null>(null);
  const editor = (task: ScheduledTask | null) =>
    editing !== null && editing.task?.id === task?.id ? (
      <AutomationEditor
        key={task?.id ?? "new"}
        environmentId={environmentId}
        projects={projects}
        task={editing.task}
        draft={editing.draft}
        onClose={() => setEditing(null)}
      />
    ) : null;

  return (
    <SettingsSection
      title="Automations"
      clip={false}
      note="The engine runs each automation on its schedule, even while this app is closed. Every run goes to the automation's thread."
    >
      {AsyncResult.isFailure(live) ? (
        <p role="alert" className="px-3 py-2.5 text-red-400">
          The engine did not list its automations.
        </p>
      ) : list === null ? (
        <p className="px-3 py-2.5 text-faint">Reading the engine's automations.</p>
      ) : (
        <>
          {list.tasks.length === 0 && <p className="px-3 py-2.5 text-faint">No automations yet.</p>}
          {list.tasks.map((task) => {
            const draft = taskToDraft(task);
            return (
              editor(task) ?? (
                <AutomationRow
                  key={task.id}
                  environmentId={environmentId}
                  task={task}
                  timeZone={list.timeZone}
                  projectTitle={projects.find((project) => project.id === task.projectId)?.title}
                  onEdit={draft === null ? null : () => setEditing({ task, draft })}
                />
              )
            );
          })}
          {editor(null) ?? (
            <div className="px-3 py-2.5">
              <button
                type="button"
                onClick={() => setEditing({ task: null, draft: EMPTY_DRAFT })}
                className={buttonClass}
              >
                New automation
              </button>
            </div>
          )}
        </>
      )}
    </SettingsSection>
  );
}
