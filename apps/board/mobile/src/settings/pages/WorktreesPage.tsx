import { INSTALL_SETUP_SCRIPT } from "@agent-board/app/settings/defaultSetupScript";
import {
  resetOverride,
  saveBranchNaming,
  saveSetupScript,
  saveWorktreesDirectory,
  worktreeValues,
} from "@agent-board/app/settings/settingsModel";
import { useAtomValue } from "@effect/atom-react";
import type { BranchNamingMode } from "@t3tools/contracts/settings";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { environmentProjects } from "../../connection/engine";
import { styles } from "../../styles";
import type { EnginePageProps } from "../pageProps";
import { CommitTextInput } from "../ui/CommitTextInput";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SelectSheet } from "../ui/SelectSheet";

const ENVIRONMENT = "";

const BRANCH_MODES: ReadonlyArray<{ value: BranchNamingMode; title: string; description: string }> =
  [
    { value: "static", title: "Prefix", description: "Starts every branch with a fixed prefix." },
    { value: "semantic", title: "Semantic", description: "Generates a branch name from the task." },
    { value: "custom", title: "Custom", description: "Follows your branch naming instructions." },
  ];

export function WorktreesPage({ settings, save }: EnginePageProps) {
  const allProjects = useAtomValue(environmentProjects.projectsAtom);
  const projects = allProjects.filter((entry) => entry.archivedAt == null);
  const [scope, setScope] = useState(ENVIRONMENT);
  const project = projects.find((entry) => entry.id === scope) ?? null;
  const values = worktreeValues(settings, project);
  const originFor = (
    key:
      | "defaultProjectScripts"
      | "branchNamingMode"
      | "branchNamePrefix"
      | "branchNameInstructions",
    inherited: boolean,
  ) =>
    project === null
      ? undefined
      : {
          inherited,
          onReset: () => save(resetOverride(settings, project.id, [key])),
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
            onChange={setScope}
          />
        </Row>
      </Section>

      <Section title="Worktree setup">
        <Row
          title="Setup script"
          description="Runs on your PC whenever T3 creates a worktree."
          origin={originFor("defaultProjectScripts", values.setupScript.inherited)}
          first
        >
          <CommitTextInput
            label="Setup script"
            value={values.setupScript.value}
            multilineRows={6}
            mono
            placeholder="Commands to run when creating a worktree"
            onCommit={(text) => save(saveSetupScript(settings, project, text))}
          />
          <Pressable
            accessibilityRole="button"
            style={[styles.quietButton, pageStyles.compactButton]}
            onPress={() => {
              const current = values.setupScript.value.trim();
              const next =
                current === "" ? INSTALL_SETUP_SCRIPT : `${current}\n${INSTALL_SETUP_SCRIPT}`;
              save(saveSetupScript(settings, project, next));
            }}
          >
            <AppText style={styles.small}>Add dependency install</AppText>
          </Pressable>
        </Row>

        <Row
          title="Location"
          description={
            project === null
              ? "Folder path on your host PC where new worktrees are created."
              : "Worktree location is machine-wide on your host PC and applies to all projects."
          }
        >
          <CommitTextInput
            label="Worktrees location"
            value={values.worktreesDirectory}
            mono
            placeholder="Path on host PC"
            onCommit={(text) => save(saveWorktreesDirectory(text))}
          />
        </Row>
      </Section>

      <Section title="Branch naming">
        <Row
          title="Mode"
          origin={originFor("branchNamingMode", values.branchNamingMode.inherited)}
          first
        >
          <SelectSheet
            label="Branch naming"
            value={values.branchNamingMode.value}
            options={BRANCH_MODES}
            onChange={(mode) =>
              save(saveBranchNaming(settings, project, { branchNamingMode: mode }))
            }
          />
        </Row>

        {values.branchNamingMode.value === "static" && (
          <Row
            title="Branch prefix"
            origin={originFor("branchNamePrefix", values.branchNamePrefix.inherited)}
          >
            <CommitTextInput
              label="Branch prefix"
              value={values.branchNamePrefix.value}
              mono
              placeholder="e.g. feat/"
              onCommit={(text) =>
                save(saveBranchNaming(settings, project, { branchNamePrefix: text }))
              }
            />
          </Row>
        )}

        {values.branchNamingMode.value === "custom" && (
          <Row
            title="Instructions"
            origin={originFor("branchNameInstructions", values.branchNameInstructions.inherited)}
          >
            <CommitTextInput
              label="Branch naming instructions"
              value={values.branchNameInstructions.value}
              multilineRows={4}
              placeholder="Describe how branches should be named"
              onCommit={(text) =>
                save(saveBranchNaming(settings, project, { branchNameInstructions: text }))
              }
            />
          </Row>
        )}
      </Section>
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
  compactButton: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 6 },
});
