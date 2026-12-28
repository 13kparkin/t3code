import { failureText } from "@agent-board/app/settings/failureText";
import {
  type CleanupMode,
  cleanupValues,
  formatBytes,
  hasCleanupRules,
  latestReport,
  parseDays,
  removedWorktreePaths,
  reportEntryName,
  saveCleanupMode,
  saveCleanupRules,
} from "@agent-board/app/settings/settingsModel";
import { worktreesByProject } from "@agent-board/app/worktrees/projectWorktrees";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { StorageCleanupReport, WorktreeKeepWhen } from "@t3tools/contracts/settings";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import {
  environmentProjects,
  environmentSnapshot,
  serverEnvironment,
  vcsEnvironment,
} from "../../connection/engine";
import { styles } from "../../styles";
import type { EnginePageProps } from "../pageProps";
import { CommitTextInput } from "../ui/CommitTextInput";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SelectSheet } from "../ui/SelectSheet";
import { SettingSwitch } from "../ui/SettingSwitch";

const ENVIRONMENT = "";

const CLEANUP_MODES: ReadonlyArray<{ value: CleanupMode; title: string }> = [
  { value: "inherit", title: "Inherit" },
  { value: "off", title: "Off" },
  { value: "custom", title: "Custom" },
];

const KEEP_OPTIONS: ReadonlyArray<{ value: WorktreeKeepWhen; title: string; description: string }> =
  [
    {
      value: "any-local-files",
      title: "Any local files",
      description: "Includes ignored files, except node_modules.",
    },
    {
      value: "uncommitted-changes",
      title: "Uncommitted changes",
      description: "Keeps edits and untracked files. Deletes ignored files, including .env.",
    },
    {
      value: "tracked-changes",
      title: "Edited tracked files",
      description: "Deletes untracked and ignored files, including .env.",
    },
  ];

export function CleanupPage({ environmentId, settings, save }: EnginePageProps) {
  const registry = useContext(RegistryContext);
  const allProjects = useAtomValue(environmentProjects.projectsAtom);
  const projects = allProjects.filter((entry) => entry.archivedAt == null);
  const snapshot = useAtomValue(environmentSnapshot(environmentId));
  const savedReport = AsyncResult.getOrElse(
    useAtomValue(serverEnvironment.storageCleanupReport({ environmentId, input: {} })),
    () => null,
  );
  const [scope, setScope] = useState(ENVIRONMENT);
  const [ranReport, setRanReport] = useState<StorageCleanupReport | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [daysError, setDaysError] = useState<string | null>(null);
  const [removingPath, setRemovingPath] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<{ path: string; message: string } | null>(null);
  const [removedLocally, setRemovedLocally] = useState<ReadonlySet<string>>(() => new Set());

  const project = projects.find((entry) => entry.id === scope) ?? null;
  const values = cleanupValues(settings, project?.id ?? null);
  const report = latestReport(savedReport, ranReport);
  const removed = removedWorktreePaths(report);
  const worktrees = worktreesByProject(snapshot?.threads ?? []);
  const runnable = hasCleanupRules(settings);

  const commitDays = (
    field: "worktreeAfterDays" | "worktreeSettledAfterDays",
    text: string,
    minimum: number,
  ) => {
    const parsed = parseDays(text, minimum);
    if (parsed === "invalid") {
      setDaysError(`Enter a whole number between ${minimum} and 3650, or leave empty.`);
      return;
    }
    setDaysError(null);
    save(saveCleanupRules(settings, project?.id ?? null, { [field]: parsed }));
  };

  const runNow = async () => {
    setRunning(true);
    setRunError(null);
    const result = await runAtomCommand(
      registry,
      serverEnvironment.runStorageCleanup,
      { environmentId, input: {} },
      { reportFailure: false },
    );
    setRunning(false);
    if (result._tag === "Success") setRanReport(result.value);
    else setRunError(failureText(result));
  };

  const confirmRemove = (cwd: string, path: string, title: string) => {
    Alert.alert("Delete worktree?", `${title}\n${path}`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setRemovingPath(path);
            setRemoveError(null);
            const result = await runAtomCommand(
              registry,
              vcsEnvironment.removeWorktree,
              { environmentId, input: { cwd, path, force: true } },
              { reportFailure: false },
            );
            setRemovingPath(null);
            if (result._tag === "Success") {
              setRemovedLocally((prev) => new Set([...prev, path]));
            } else {
              setRemoveError({ path, message: failureText(result) });
            }
          })();
        },
      },
    ]);
  };

  return (
    <View style={pageStyles.container}>
      <Section title="Scope">
        <Row title="Settings for" first>
          <SelectSheet
            label="Settings for"
            value={project?.id ?? ENVIRONMENT}
            options={[
              { value: ENVIRONMENT, title: "All projects" },
              ...projects.map((entry) => ({ value: entry.id, title: entry.title })),
            ]}
            onChange={(next) => {
              setScope(next);
              setDaysError(null);
            }}
          />
        </Row>
      </Section>

      <Section title="Policy">
        {project !== null && values.mode !== null && (
          <Row title="Mode" first>
            <SelectSheet
              label="Cleanup mode"
              value={values.mode}
              options={CLEANUP_MODES}
              onChange={(mode) => save(saveCleanupMode(settings, project.id, mode))}
            />
          </Row>
        )}
        <Row
          title="Deleted-thread worktrees"
          first={project === null}
          control={
            <SettingSwitch
              label="Delete worktrees with deleted threads"
              value={values.rules.worktreeOnDelete}
              disabled={!values.editable}
              onChange={(worktreeOnDelete) =>
                save(saveCleanupRules(settings, project?.id ?? null, { worktreeOnDelete }))
              }
            />
          }
        />
        <Row
          title="Merged worktrees"
          control={
            <SettingSwitch
              label="Delete merged worktrees"
              value={values.rules.worktreeOnMerge}
              disabled={!values.editable}
              onChange={(worktreeOnMerge) =>
                save(saveCleanupRules(settings, project?.id ?? null, { worktreeOnMerge }))
              }
            />
          }
        />
        <Row
          title="Unchanged worktrees"
          control={
            <SettingSwitch
              label="Delete unchanged worktrees"
              value={values.rules.worktreeUnchanged}
              disabled={!values.editable}
              onChange={(worktreeUnchanged) =>
                save(saveCleanupRules(settings, project?.id ?? null, { worktreeUnchanged }))
              }
            />
          }
        />
        <Row title="Inactive days" description="Leave empty to turn off (min 1).">
          <CommitTextInput
            label="Inactive days"
            value={
              values.rules.worktreeAfterDays === null ? "" : String(values.rules.worktreeAfterDays)
            }
            keyboardType="number-pad"
            disabled={!values.editable}
            placeholder="Off"
            onCommit={(text) => commitDays("worktreeAfterDays", text, 1)}
          />
        </Row>
        <Row title="Settled days" description="Leave empty to turn off (min 0).">
          <CommitTextInput
            label="Settled days"
            value={
              values.rules.worktreeSettledAfterDays === null
                ? ""
                : String(values.rules.worktreeSettledAfterDays)
            }
            keyboardType="number-pad"
            disabled={!values.editable}
            placeholder="Off"
            onCommit={(text) => commitDays("worktreeSettledAfterDays", text, 0)}
          />
          {daysError !== null && (
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              {daysError}
            </AppText>
          )}
        </Row>
        <Row title="Keep worktrees with local changes">
          <SelectSheet
            label="Keep worktrees with local changes"
            value={values.rules.worktreeKeepWhen}
            options={KEEP_OPTIONS}
            disabled={!values.editable}
            onChange={(worktreeKeepWhen) =>
              save(saveCleanupRules(settings, project?.id ?? null, { worktreeKeepWhen }))
            }
          />
        </Row>
      </Section>

      <Section title="Run now">
        <Row
          title="Delete now"
          description={
            runnable
              ? "Runs every enabled cleanup rule on your PC."
              : "Turn on at least one cleanup rule above first."
          }
          first
          control={
            <Pressable
              accessibilityRole="button"
              disabled={!runnable || running}
              style={[
                styles.quietButton,
                pageStyles.compactButton,
                (!runnable || running) && styles.disabled,
              ]}
              onPress={() => void runNow()}
            >
              <AppText style={styles.small}>{running ? "Running…" : "Delete now"}</AppText>
            </Pressable>
          }
        >
          {runError !== null && (
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              {runError}
            </AppText>
          )}
          {report !== null && (
            <View style={pageStyles.report}>
              <AppText style={[styles.small, styles.faint]}>
                Last run: {new Date(report.finishedAt).toLocaleString()} ·{" "}
                {formatBytes(report.bytesFreed)} freed
              </AppText>
              {report.entries.map((entry, index) => (
                <AppText
                  key={`${entry.kind}-${entry.path ?? index}`}
                  style={[styles.small, styles.muted]}
                >
                  {reportEntryName(entry)} · {entry.outcome}
                </AppText>
              ))}
            </View>
          )}
        </Row>
      </Section>

      <Section
        title="Delete a worktree"
        note="Listed from thread snapshots without an on-disk git check; a path already removed outside T3 reports an error from the engine."
      >
        {(project !== null ? [project] : projects).map((entry, pIndex) => {
          const items = (worktrees.get(entry.id) ?? []).filter(
            (wt) => !removed.has(wt.path) && !removedLocally.has(wt.path),
          );
          if (items.length === 0) {
            return (
              <Row
                key={entry.id}
                title={entry.title}
                description="No active worktrees."
                first={pIndex === 0}
              />
            );
          }
          return items.map((wt, index) => (
            <Row
              key={wt.path}
              title={wt.title}
              description={`${entry.title} · ${wt.path}`}
              first={pIndex === 0 && index === 0}
              control={
                <Pressable
                  accessibilityRole="button"
                  disabled={removingPath === wt.path}
                  style={[
                    styles.quietButton,
                    pageStyles.compactButton,
                    removingPath === wt.path && styles.disabled,
                  ]}
                  onPress={() => confirmRemove(entry.workspaceRoot, wt.path, wt.title)}
                >
                  <AppText style={styles.small}>
                    {removingPath === wt.path ? "Deleting…" : "Delete"}
                  </AppText>
                </Pressable>
              }
            >
              {removeError?.path === wt.path && (
                <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                  {removeError.message}
                </AppText>
              )}
            </Row>
          ));
        })}
      </Section>
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
  compactButton: { paddingHorizontal: 10, paddingVertical: 6 },
  report: { gap: 4 },
});
