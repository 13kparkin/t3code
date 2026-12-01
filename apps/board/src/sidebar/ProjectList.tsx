import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { Archive, ArchiveRestore, Circle } from "lucide-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useContext, useState } from "react";

import { CreateBoard } from "../board/CreateBoard";
import { recordNewCall, recorderAtom } from "../calls/callAtoms";
import { useProjectCalls } from "../calls/useProjectCalls";
import { environmentProjects, projectEnvironment } from "../state/projects";
import { BoardList } from "./BoardList";
import { ProjectHeader } from "./ProjectHeader";
import { PillRow } from "./PillRow";
import { SidebarRow } from "./SidebarRow";

const COLLAPSED_KEY = "board:sidebar:collapsed-projects";

const decodeCollapsed = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

function readCollapsed(): ReadonlySet<string> {
  const stored = localStorage.getItem(COLLAPSED_KEY);
  return new Set(stored === null ? [] : Option.getOrElse(decodeCollapsed(stored), () => []));
}

/** Shown, like the board's Record menu, only when a project call has more than one board to route to. */
function RecordProjectCallRow({ projectId, onClick }: { projectId: string; onClick: () => void }) {
  const { boards } = useProjectCalls(projectId);
  if (boards.length < 2) return null;
  return (
    <SidebarRow
      depth={1}
      icon={<Circle className="size-2.5 fill-red-500 text-red-500" />}
      title="Record a project call"
      onClick={onClick}
    />
  );
}

export function ProjectList() {
  const registry = useContext(RegistryContext);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [recordFailure, setRecordFailure] = useState<{ key: string; text: string } | null>(null);
  const recorder = useAtomValue(recorderAtom);

  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
    setCollapsed(next);
  };
  const setArchived = (project: (typeof projects)[number], archived: boolean) => {
    setMenuFor(null);
    void runAtomCommand(
      registry,
      projectEnvironment.update,
      { environmentId: project.environmentId, input: { projectId: project.id, archived } },
      { label: archived ? "archive-project" : "restore-project" },
    );
  };

  const visible = projects.filter((project) => project.archivedAt == null);
  const hidden = projects.filter((project) => project.archivedAt != null);
  if (visible.length === 0 && hidden.length === 0) {
    return <p className="px-2 py-1 text-faint">No projects yet</p>;
  }
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto">
      {visible.map((project) => {
        const key = `${project.environmentId}:${project.id}`;
        const open = !collapsed.has(key);
        return (
          <li key={key}>
            <ProjectHeader
              name={project.title}
              open={open}
              onToggle={() => toggle(key)}
              onMenu={() => setMenuFor(menuFor === key ? null : key)}
              onAdd={() => {
                setCreatingFor(key);
                if (!open) toggle(key);
              }}
            />
            {menuFor === key && recorder !== null && (
              <RecordProjectCallRow
                projectId={project.id}
                onClick={() => {
                  setMenuFor(null);
                  void recordNewCall(registry, project, null, (failure) =>
                    setRecordFailure(failure === null ? null : { key, text: failure }),
                  );
                }}
              />
            )}
            {menuFor === key && (
              <SidebarRow
                depth={1}
                icon={<Archive className="size-3.5" />}
                title="Hide project"
                onClick={() => setArchived(project, true)}
              />
            )}
            {recordFailure?.key === key && (
              <p role="alert" className="px-2 py-1 text-[11px] break-words text-red-400">
                {recordFailure.text}
              </p>
            )}
            {open && (
              <>
                {creatingFor === key && (
                  <CreateBoard project={project} onDone={() => setCreatingFor(null)} />
                )}
                <BoardList project={project} />
              </>
            )}
          </li>
        );
      })}
      {hidden.length > 0 && (
        <li>
          <PillRow
            count={hidden.length}
            label={`hidden ${hidden.length === 1 ? "project" : "projects"}`}
            onClick={() => setShowHidden((value) => !value)}
          />
        </li>
      )}
      {showHidden &&
        hidden.map((project) => (
          <li key={`${project.environmentId}:${project.id}`}>
            <SidebarRow
              depth={1}
              icon={<ArchiveRestore className="size-3.5" />}
              title={project.title}
              label={`Restore ${project.title}`}
              onClick={() => setArchived(project, false)}
            />
          </li>
        ))}
    </ul>
  );
}
