import { isWebLink } from "@agent-board/app/browser/tabs";
import { failureText } from "@agent-board/app/settings/failureText";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type IssueTrackerConnection,
  type IssueTrackerConnectionList,
  IssueTrackerKind,
} from "@t3tools/contracts/issue";
import { useContext, useState } from "react";
import { Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../AppText";
import { environmentProjects, issueTrackerEnvironment } from "../../connection/engine";
import { styles } from "../../styles";
import { Row } from "../ui/Row";
import { SecretInput } from "../ui/SecretInput";
import { Section } from "../ui/Section";
import { SelectSheet } from "../ui/SelectSheet";

const PERSONAL_KEYS_URL = "https://linear.app/settings/account/security";
const UNBOUND = "";

export function LinearSection({
  environmentId,
  linear,
  bindings,
  onRetry,
  trackerError,
}: {
  environmentId: EnvironmentId;
  linear: IssueTrackerConnection | undefined;
  bindings: IssueTrackerConnectionList["bindings"];
  onRetry: () => void;
  trackerError: string | null;
}) {
  const registry = useContext(RegistryContext);
  const allProjects = useAtomValue(environmentProjects.projectsAtom);
  const projects = allProjects.filter(
    (entry) => entry.environmentId === environmentId && entry.archivedAt == null,
  );
  const [keyOpen, setKeyOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usable = linear !== undefined && linear.connected && linear.account !== null;
  const rejected = linear !== undefined && linear.connected && linear.account === null;

  const disconnect = () => {
    if (linear === undefined) return;
    Alert.alert("Disconnect Linear?", "Removes the stored Linear API key from the engine.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setBusy(true);
            setError(null);
            const result = await runAtomCommand(
              registry,
              issueTrackerEnvironment.connect,
              { environmentId, input: { tracker: linear.tracker, token: null } },
              { reportFailure: false, reportDefect: false },
            );
            setBusy(false);
            if (result._tag === "Failure") setError(failureText(result));
          })();
        },
      },
    ]);
  };

  const bindProject = async (projectId: ProjectId, scope: string) => {
    if (linear === undefined) return;
    setError(null);
    const result = await runAtomCommand(
      registry,
      issueTrackerEnvironment.bindProject,
      {
        environmentId,
        input: {
          projectId,
          binding:
            scope === UNBOUND ? null : { tracker: IssueTrackerKind.make(linear.tracker), scope },
        },
      },
      { reportFailure: false },
    );
    if (result._tag === "Failure") setError(failureText(result));
  };

  return (
    <Section title="Task tracker">
      {trackerError !== null && (
        <Row
          title="Could not read trackers"
          description={trackerError}
          first
          control={
            <Pressable
              accessibilityRole="button"
              style={[styles.quietButton, sectionStyles.compact]}
              onPress={onRetry}
            >
              <AppText style={styles.small}>Retry</AppText>
            </Pressable>
          }
        />
      )}
      <Row
        title={linear?.displayName ?? "Linear"}
        description={
          usable
            ? `Connected as ${linear.account}${linear.workspace === undefined ? "" : ` in ${linear.workspace}`}.`
            : rejected
              ? (linear.detail ?? "The saved key was rejected.")
              : "Add Linear access to browse and link issues."
        }
        first={trackerError === null}
        control={
          <AppText style={styles.tag}>
            {usable ? "Connected" : rejected ? "Key rejected" : "Off"}
          </AppText>
        }
      >
        <View style={sectionStyles.actions}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            style={[styles.quietButton, sectionStyles.compact, busy && styles.disabled]}
            onPress={() => setKeyOpen(true)}
          >
            <AppText style={styles.small}>
              {linear?.connected ? "Replace access" : "Add access"}
            </AppText>
          </Pressable>
          {linear?.connected && (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={[styles.quietButton, sectionStyles.compact, busy && styles.disabled]}
                onPress={onRetry}
              >
                <AppText style={styles.small}>Re-check</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={[styles.quietButton, sectionStyles.compact, busy && styles.disabled]}
                onPress={disconnect}
              >
                <AppText style={styles.small}>Disconnect</AppText>
              </Pressable>
            </>
          )}
        </View>
        {error !== null && (
          <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
            {error}
          </AppText>
        )}
      </Row>

      {usable &&
        linear.scopes.length > 0 &&
        projects.map((project) => {
          const bound = bindings[project.id];
          const value = bound?.tracker === linear.tracker ? bound.scope : UNBOUND;
          return (
            <Row key={project.id} title={`${project.title} ${linear.scopeNoun}`}>
              <SelectSheet
                label={`${linear.displayName} ${linear.scopeNoun} for ${project.title}`}
                value={value}
                options={[
                  { value: UNBOUND, title: `No ${linear.scopeNoun}` },
                  ...linear.scopes.map((scope) => ({
                    value: scope.key,
                    title: `${scope.name} (${scope.key})`,
                  })),
                ]}
                onChange={(next) => void bindProject(project.id, next)}
              />
            </Row>
          );
        })}

      <Row
        title="Jira"
        description="Not offered."
        control={<AppText style={styles.tag}>Off</AppText>}
      />

      <Modal
        visible={keyOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setKeyOpen(false)}
      >
        <SafeAreaProvider>
          <SafeAreaView style={styles.sheet}>
            <View style={[styles.header, styles.sheetTop]}>
              <AppText style={styles.headerText}>
                {linear?.connected ? "Replace Linear key" : "Add Linear access"}
              </AppText>
              <Pressable accessibilityRole="button" onPress={() => setKeyOpen(false)}>
                <AppText style={styles.link}>Cancel</AppText>
              </Pressable>
            </View>
            <ScrollView
              contentContainerStyle={sectionStyles.modalBody}
              keyboardShouldPersistTaps="handled"
            >
              <AppText style={styles.muted}>
                Paste a Personal API key for the Linear workspace you want the board to use.
              </AppText>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const raw = linear?.credential.helpUrl;
                  const target = raw != null && isWebLink(raw) ? raw : PERSONAL_KEYS_URL;
                  void Linking.openURL(target).catch(() => undefined);
                }}
              >
                <AppText style={styles.link}>Get a key in Linear</AppText>
              </Pressable>
              <SecretInput
                label="Linear API key"
                placeholder="lin_api_..."
                submitLabel="Save key"
                onSubmit={async (token) => {
                  const result = await runAtomCommand(
                    registry,
                    issueTrackerEnvironment.connect,
                    {
                      environmentId,
                      input: {
                        tracker: linear?.tracker ?? IssueTrackerKind.make("linear"),
                        token,
                      },
                    },
                    // A failure's cause can carry the request, so it stays out of the console.
                    { reportFailure: false, reportDefect: false },
                  );
                  if (result._tag === "Success") {
                    setKeyOpen(false);
                    return null;
                  }
                  return failureText(result);
                }}
              />
            </ScrollView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </Section>
  );
}

const sectionStyles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  compact: { paddingHorizontal: 10, paddingVertical: 6 },
  modalBody: { gap: 16, padding: 16, paddingBottom: 32 },
});
