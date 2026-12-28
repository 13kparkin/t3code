import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { buttonClass } from "../settings/controls/buttonClass";
import { SettingsSection } from "../settings/SettingsSection";
import { environmentProjects } from "../state/projects";
import { serverEnvironment } from "../state/server";
import { AutomationEditor } from "./AutomationEditor";
import { AutomationRow } from "./AutomationRow";

export function AutomationsPage({ environmentId }: { environmentId: EnvironmentId }) {
  const live = useAtomValue(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
  const list = AsyncResult.getOrElse(live, () => null);
  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.archivedAt == null,
  );
  const [editing, setEditing] = useState<ScheduledTask["id"] | "new" | null>(null);
  const editor = (task: ScheduledTask | null) =>
    editing === (task?.id ?? "new") ? (
      <AutomationEditor
        key={task?.id ?? "new"}
        environmentId={environmentId}
        projects={projects}
        task={task}
        onClose={() => setEditing(null)}
      />
    ) : null;

  return (
    <SettingsSection
      title="Automations"
      clip={false}
      note="The engine runs each automation on its schedule, even while this app is closed."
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
          {list.tasks.map(
            (task) =>
              editor(task) ?? (
                <AutomationRow
                  key={task.id}
                  environmentId={environmentId}
                  task={task}
                  timeZone={list.timeZone}
                  projectTitle={projects.find((project) => project.id === task.projectId)?.title}
                  onEdit={() => setEditing(task.id)}
                />
              ),
          )}
          {editor(null) ?? (
            <div className="px-3 py-2.5">
              <button type="button" onClick={() => setEditing("new")} className={buttonClass}>
                New automation
              </button>
            </div>
          )}
        </>
      )}
    </SettingsSection>
  );
}
