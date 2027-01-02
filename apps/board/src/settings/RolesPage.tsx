import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useState } from "react";

import { ModelPicker } from "../chat/ModelPicker";
import { DefaultOrchestratorSection } from "./DefaultOrchestratorSection";
import { effectiveAutoRouting, type RoleOverride } from "../domain/board";
import { resolveRoles, ROLES } from "../orchestrator/roles";
import { rolesForBoard } from "../orchestrator/roleSpecs";
import { environmentSnapshotAtom } from "../state/projects";
import {
  activeBoardsAtom,
  autoRoutingDefaultAtom,
  roleContext,
  roleDefaultsAtom,
  saveRoleDefault,
  saveRoleTarget,
} from "../state/roleTargets";
import { saveBoardAntigravityProject } from "../state/boardCards";
import { saveAllBoardsAutoRouting, saveBoardAutoRouting } from "../state/routing";
import { engineProvidersAtom } from "../state/server";
import { Select } from "./controls/Select";
import { Switch } from "./controls/Switch";
import { TextInput } from "./controls/TextInput";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";

const firstSentence = (text: string) => (text.split(/(?<=\.)\s/)[0] ?? text).replace(/\.?$/, ".");

const ALL_BOARDS = "";

const NOT_CLAUDE =
  "This agent runs every action without asking. Only Claude Code asks before tracker and Linear writes.";

const describePick = (pick: RoleOverride) =>
  [pick.instanceId, pick.model].filter(Boolean).join(" / ") +
  (pick.effort === undefined ? "" : ` at ${pick.effort}`);

export function RolesPage({ environmentId }: { environmentId: EnvironmentId }) {
  const registry = useContext(RegistryContext);
  const boards = useAtomValue(activeBoardsAtom);
  const defaults = useAtomValue(roleDefaultsAtom);
  const autoDefault = useAtomValue(autoRoutingDefaultAtom);
  const providers = useAtomValue(engineProvidersAtom);
  const threads = useAtomValue(environmentSnapshotAtom(environmentId))?.threads;
  const [scope, setScope] = useState(ALL_BOARDS);
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const keyOf = (choice: (typeof boards)[number]) => `${choice.project.id}/${choice.listed.folder}`;
  const choice = boards.find((entry) => keyOf(entry) === scope);
  const board = choice?.listed.board;
  const context = roleContext(providers, threads, board?.orchestratorThreadId ?? null);
  const allBoards = board?.roleDefaults ?? defaults;
  const showSupervisor =
    board === undefined
      ? boards.some((entry) => entry.listed.board.supervisors === true)
      : board.supervisors === true;
  const resolved = resolveRoles(
    rolesForBoard(ROLES, showSupervisor),
    { board: board?.roleTargets, allBoards },
    context,
  );
  const autoChecked = board === undefined ? autoDefault : effectiveAutoRouting(board, autoDefault);
  const autoOwn = choice === undefined ? undefined : board?.autoRouting;

  const saveAuto = (next: boolean | null) => {
    setStatus("Saving…");
    void (
      choice === undefined
        ? saveAllBoardsAutoRouting(registry, next === true)
        : saveBoardAutoRouting(registry, choice.project, choice.listed.folder, next)
    ).then((problem) => setStatus(problem ?? "Saved"));
  };

  const saveAntigravityProject = (next: string | null) => {
    if (choice === undefined) return;
    setStatus("Saving…");
    void saveBoardAntigravityProject(registry, choice.project, choice.listed.folder, next).then(
      (problem) => setStatus(problem ?? "Saved"),
    );
  };

  const save = (role: string, target: RoleOverride | null) => {
    setStatus("Saving…");
    void (
      choice === undefined
        ? saveRoleDefault(registry, role, target, context)
        : saveRoleTarget(registry, choice.project, choice.listed.folder, role, target, context)
    ).then((problem) => setStatus(problem ?? "Saved"));
  };

  return (
    <div className="flex flex-col gap-6">
      <DefaultOrchestratorSection />
      <SettingsSection
        title="Roles"
        clip={false}
        note="An agent the orchestrator starts after a change runs on the new model. Agents already running keep theirs. You can also ask the orchestrator in chat to change a role."
      >
        <SettingsRow
          title="Boards"
          description="All boards sets each role for every board. A board's own pick wins over it."
          control={
            <span className="flex items-center gap-3">
              <span role="status" className="text-xs text-faint">
                {status}
              </span>
              <Select
                label="Boards"
                value={choice === undefined ? ALL_BOARDS : scope}
                options={[
                  { value: ALL_BOARDS, title: "All boards" },
                  ...boards.map((entry) => ({
                    value: keyOf(entry),
                    title: `${entry.project.title} / ${entry.listed.board.name}`,
                  })),
                ]}
                onChange={(next) => {
                  setStatus("");
                  setScope(next);
                }}
              />
            </span>
          }
        />
        <SettingsRow
          title="Automatic model routing"
          description={
            autoChecked
              ? "On: picks each agent's model and provider from complexity, live usage pace, and cost. Ticket overrides and standing rules win; Settings models apply only as fallback."
              : "Off: uses the pinned models below and built-in defaults, with no automatic routing or price fetches."
          }
          origin={
            choice === undefined
              ? undefined
              : { inherited: autoOwn === undefined, onReset: () => saveAuto(null) }
          }
          control={
            <Switch
              label="Automatic model routing"
              checked={autoChecked}
              onChange={(checked) => saveAuto(checked)}
            />
          }
        />
        {choice !== undefined && (
          <SettingsRow
            title="Antigravity remote project"
            description="Optional remote project name or ID for Antigravity cloud runs. Leave blank to default to the repo's owner/repo name."
            origin={{
              inherited: board?.antigravityProject === undefined,
              onReset: () => saveAntigravityProject(null),
            }}
            control={
              <TextInput
                key={scope}
                label="Antigravity remote project"
                value={board?.antigravityProject ?? ""}
                placeholder="owner/repo"
                onCommit={(next) => saveAntigravityProject(next)}
              />
            }
          />
        )}
        {resolved.map((role) => {
          const own = choice === undefined ? defaults[role.name] : board?.roleTargets?.[role.name];
          const inherited = choice === undefined ? undefined : allBoards[role.name];
          const shown = own ?? inherited;
          const instanceId = shown?.instanceId ?? context.boardInstanceId ?? "";
          const driver = context.instances.find(
            (instance) => instance.instanceId === instanceId,
          )?.driver;
          return (
            <SettingsRow
              key={role.name}
              title={role.name}
              description={[
                firstSentence(role.description),
                inherited === undefined
                  ? `Default: ${role.model.slug} at ${role.model.effort}.`
                  : `All boards: ${describePick(inherited)}.`,
                shown !== undefined && driver !== undefined && driver !== "claudeAgent"
                  ? NOT_CLAUDE
                  : null,
              ]
                .filter((line) => line !== null)
                .join(" ")}
              origin={{ inherited: own === undefined, onReset: () => save(role.name, null) }}
              control={
                <ModelPicker
                  dropDown
                  instances={context.instances}
                  value={{
                    instanceId,
                    model: shown?.model ?? role.model.slug,
                    effort: shown === undefined ? role.model.effort : (shown.effort ?? ""),
                  }}
                  onChange={(next) =>
                    save(role.name, {
                      instanceId: next.instanceId,
                      model: next.model,
                      ...(next.effort === "" ? {} : { effort: next.effort }),
                    })
                  }
                  switchBlocked={null}
                  open={open === role.name}
                  onOpenChange={(next) => setOpen(next ? role.name : null)}
                />
              }
            >
              {role.source !== "built-in" && role.note !== null && (
                <p role="alert" className="text-xs text-red-400">
                  {role.note}
                </p>
              )}
            </SettingsRow>
          );
        })}
      </SettingsSection>
    </div>
  );
}
