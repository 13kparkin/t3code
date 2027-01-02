import { effectiveAutoRouting, type RoleOverride } from "@agent-board/app/domain/board";
import {
  resolveRoles,
  roleContext,
  rolesForBoard,
  rolesWithDescriptions,
} from "@agent-board/app/orchestrator/boardRoles";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { boardListAtom } from "../../board/files";
import { engineProvidersAtom, environmentSnapshot } from "../../connection/engine";
import { styles } from "../../styles";
import type { EnginePageProps } from "../pageProps";
import {
  missingRoleDefaultsWarning,
  saveBoardAntigravityProject,
  saveBoardAutoRouting,
  saveBoardRole,
} from "../roles/writeRoles";
import { CommitTextInputField } from "../ui/CommitTextInputField";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { ModelPickerSheet } from "../ui/ModelPickerSheet";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SelectSheet } from "../ui/SelectSheet";
import { SettingSwitch } from "../ui/SettingSwitch";

const ALL_BOARDS = "";
const NOT_CLAUDE =
  "This agent runs every action without asking. Only Claude Code asks before tracker and Linear writes.";

const describeOverride = (pick: RoleOverride) =>
  [pick.instanceId, pick.model].filter(Boolean).join(" / ") +
  (pick.effort === undefined ? "" : ` at ${pick.effort}`);

export function RolesPage({ environmentId, settings }: EnginePageProps) {
  const registry = useContext(RegistryContext);
  const boardList = useAtomValue(boardListAtom);
  const providers = useAtomValue(engineProvidersAtom);
  const threads = useAtomValue(environmentSnapshot(environmentId))?.threads;
  const [scope, setScope] = useState(ALL_BOARDS);
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const resettingProjectRef = useRef(false);
  const [projectResetSeq, setProjectResetSeq] = useState(0);

  const boards =
    boardList !== null && !(boardList instanceof Error)
      ? boardList.boards.flatMap((entry) =>
          entry.listed.ok
            ? [
                {
                  key: entry.key,
                  project: entry.project,
                  folder: entry.listed.folder,
                  board: entry.listed.board,
                },
              ]
            : [],
        )
      : [];
  const choice = boards.find((entry) => entry.key === scope);
  const board = choice?.board;
  const context = roleContext(providers, threads, board?.orchestratorThreadId ?? null);
  const showSupervisor =
    board === undefined
      ? boards.some((entry) => entry.board.supervisors === true)
      : board.supervisors === true;
  const roles = rolesForBoard(rolesWithDescriptions(new Map()), showSupervisor);
  const allBoards =
    board?.roleDefaults ?? (boards.length === 1 ? boards[0]?.board.roleDefaults : undefined);
  const resolved = resolveRoles(roles, { board: board?.roleTargets, allBoards }, context);
  const defaultsWarning = board === undefined ? null : missingRoleDefaultsWarning(board);
  const autoChecked = board === undefined ? false : effectiveAutoRouting(board);

  const saveAuto = (enabled: boolean | null) => {
    if (choice === undefined) return;
    setSavingRole("autoRouting");
    setErrors((prev) => {
      const { autoRouting: _cleared, ...rest } = prev;
      return rest;
    });
    void saveBoardAutoRouting(
      registry,
      { project: choice.project, folder: choice.folder },
      enabled,
      context,
      providers,
    ).then((problem) => {
      setSavingRole(null);
      if (problem !== null) setErrors((prev) => ({ ...prev, autoRouting: problem }));
    });
  };

  const saveAntigravityProject = (next: string | null) => {
    if (choice === undefined) return;
    if (next === null) {
      resettingProjectRef.current = true;
      setProjectResetSeq((n) => n + 1);
    }
    setSavingRole("antigravityProject");
    setErrors((prev) => {
      const { antigravityProject: _cleared, ...rest } = prev;
      return rest;
    });
    void saveBoardAntigravityProject(
      registry,
      { project: choice.project, folder: choice.folder },
      next,
    ).then((problem) => {
      resettingProjectRef.current = false;
      setSavingRole(null);
      if (problem !== null) setErrors((prev) => ({ ...prev, antigravityProject: problem }));
    });
  };

  const saveRole = (role: string, target: RoleOverride | null) => {
    if (choice === undefined) return;
    setSavingRole(role);
    setErrors((prev) => {
      const { [role]: _cleared, ...rest } = prev;
      return rest;
    });
    void saveBoardRole(
      registry,
      { project: choice.project, folder: choice.folder },
      role,
      target,
      context,
      settings,
      providers,
    ).then((problem) => {
      setSavingRole(null);
      if (problem !== null) setErrors((prev) => ({ ...prev, [role]: problem }));
    });
  };

  return (
    <View style={pageStyles.container}>
      <Section title="Default orchestrator">
        <DesktopOnlyNotice
          title="Default orchestrator model"
          detail="Stored in desktop local-state.json. Change it in Agent Board on your PC."
          first
        />
      </Section>

      <Section
        title="Roles"
        note="An agent the orchestrator starts after a change runs on the new model. Agents already running keep theirs."
      >
        <Row
          title="Boards"
          description="All boards defaults live on your PC. Pick one board to edit its own overrides."
          first
        >
          <SelectSheet
            label="Boards"
            value={choice === undefined ? ALL_BOARDS : scope}
            options={[
              { value: ALL_BOARDS, title: "All boards" },
              ...boards.map((entry) => ({
                value: entry.key,
                title: `${entry.project.title} / ${entry.board.name}`,
              })),
            ]}
            onChange={(next) => {
              setErrors({});
              setScope(next);
            }}
          />
          {defaultsWarning !== null && (
            <AppText style={[styles.small, styles.warn]}>{defaultsWarning}</AppText>
          )}
        </Row>

        {choice === undefined ? (
          <DesktopOnlyNotice
            title="Automatic model routing"
            detail="All-boards routing default lives on your PC. Pick a board above to toggle it for that board."
          />
        ) : (
          <Row
            title="Automatic model routing"
            description={
              autoChecked
                ? "On: picks models from complexity, live usage pace, and cost. Settings models apply only as fallback."
                : "Off: uses pinned models below and built-in defaults."
            }
            origin={{
              inherited: board?.autoRouting === undefined,
              onReset: () => saveAuto(null),
            }}
          >
            <SettingSwitch
              label="Automatic model routing"
              value={autoChecked}
              disabled={savingRole !== null}
              onChange={(checked) => saveAuto(checked)}
            />
            {errors["autoRouting"] !== undefined && (
              <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                {errors["autoRouting"]}
              </AppText>
            )}
          </Row>
        )}

        {choice !== undefined && (
          <Row
            title="Antigravity remote project"
            description="Optional remote project name or ID for Antigravity cloud runs. Leave blank to default to the repo's owner/repo name."
            origin={{
              inherited: board?.antigravityProject === undefined,
              onReset: () => saveAntigravityProject(null),
            }}
          >
            <CommitTextInputField
              key={`${choice.key}:${board?.antigravityProject ?? ""}:${projectResetSeq}`}
              label="Antigravity remote project"
              value={board?.antigravityProject ?? ""}
              placeholder="owner/repo"
              disabled={savingRole !== null}
              onCommit={(text) => {
                if (!resettingProjectRef.current) saveAntigravityProject(text);
              }}
            />
            {errors["antigravityProject"] !== undefined && (
              <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                {errors["antigravityProject"]}
              </AppText>
            )}
          </Row>
        )}

        {choice === undefined
          ? resolved.map((role) => {
              const shown = allBoards?.[role.name];
              return (
                <DesktopOnlyNotice
                  key={role.name}
                  title={role.name}
                  value={shown === undefined ? undefined : describeOverride(shown)}
                  detail="All-boards defaults are stored on your PC. Pick a board above to override this role."
                />
              );
            })
          : resolved.map((role) => {
              const own = board?.roleTargets?.[role.name];
              const inherited = allBoards?.[role.name];
              const shown = own ?? inherited;
              const instanceId = shown?.instanceId ?? context.boardInstanceId ?? "";
              const driver = context.instances.find(
                (instance) => instance.instanceId === instanceId,
              )?.driver;
              const error = errors[role.name];
              return (
                <Row
                  key={role.name}
                  title={role.name}
                  description={[
                    inherited === undefined
                      ? `Default: ${role.model.slug} at ${role.model.effort}.`
                      : `All boards: ${describeOverride(inherited)}.`,
                    shown !== undefined && driver !== undefined && driver !== "claudeAgent"
                      ? NOT_CLAUDE
                      : null,
                  ]
                    .filter((line) => line !== null)
                    .join(" ")}
                  origin={{
                    inherited: own === undefined,
                    onReset: () => saveRole(role.name, null),
                  }}
                >
                  <ModelPickerSheet
                    label={role.name}
                    instances={context.instances}
                    disabled={savingRole !== null}
                    value={{
                      instanceId,
                      model: shown?.model ?? role.model.slug,
                      effort: shown === undefined ? role.model.effort : (shown.effort ?? ""),
                    }}
                    onChange={(next) =>
                      saveRole(role.name, {
                        instanceId: next.instanceId,
                        model: next.model,
                        ...(next.effort === "" ? {} : { effort: next.effort }),
                      })
                    }
                  />
                  {error !== undefined && (
                    <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                      {error}
                    </AppText>
                  )}
                  {error === undefined && role.source !== "built-in" && role.note !== null && (
                    <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                      {role.note}
                    </AppText>
                  )}
                </Row>
              );
            })}
      </Section>
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
});
