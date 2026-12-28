import {
  readGithubHostGroups,
  setGithubDefaultAccount,
  setGithubRepoAccount,
} from "@agent-board/app/settings/integrations/githubAccounts";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { SourceControlProviderDiscoveryItem } from "@t3tools/contracts/sourceControl";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { AppTextInput } from "../../AppTextInput";
import { styles } from "../../styles";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SelectSheet } from "../ui/SelectSheet";

/** Per-host and per-repository GitHub account selection on mobile. */
export function GithubAccountsSection({
  settings,
  github,
  onSave,
}: {
  settings: ServerSettings;
  github: SourceControlProviderDiscoveryItem | undefined;
  onSave: (patch: { readonly sourceControlHosts: ServerSettings["sourceControlHosts"] }) => void;
}) {
  const groups = readGithubHostGroups(settings, github);
  const [repoInput, setRepoInput] = useState("");
  const [accountByHost, setAccountByHost] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);

  if (groups.length === 0) return null;

  return (
    <Section
      title="GitHub accounts"
      note="Choose the default GitHub login or override specific repositories."
    >
      {groups.map((group, groupIndex) => {
        const options = [
          {
            value: "",
            title: `Active CLI${group.activeAccount !== null ? ` (${group.activeAccount})` : ""}`,
          },
          ...group.selectable.map((account) => ({ value: account, title: account })),
        ];
        const repos = Object.entries(group.repositories);
        return (
          <View key={group.host}>
            <Row
              title={group.host}
              description={
                group.environmentVariable !== null
                  ? `Using ${group.environmentVariable}`
                  : "Default login"
              }
              first={groupIndex === 0}
            >
              {group.selectable.length > 0 && (
                <SelectSheet
                  label={`Default GitHub account (${group.host})`}
                  value={group.defaultAccount ?? ""}
                  options={options}
                  onChange={(value) =>
                    onSave(
                      setGithubDefaultAccount(settings, group.host, value === "" ? null : value),
                    )
                  }
                />
              )}
            </Row>
            {repos.map(([repo, account]) => (
              <Row
                key={`${group.host}:${repo}`}
                title={repo}
                description={account}
                control={
                  <Pressable
                    accessibilityRole="button"
                    style={[styles.quietButton, localStyles.compact]}
                    onPress={() => {
                      const patch = setGithubRepoAccount(settings, group.host, repo, null);
                      if (patch !== null) onSave(patch);
                    }}
                  >
                    <AppText style={styles.small}>Clear</AppText>
                  </Pressable>
                }
              />
            ))}
            {group.selectable.length > 0 && (
              <View style={localStyles.addWrap}>
                <AppTextInput
                  accessibilityLabel="Repository override"
                  value={repoInput}
                  onChangeText={(value) => {
                    setRepoInput(value);
                    setError(null);
                  }}
                  placeholder="owner/repo"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <View style={localStyles.addRow}>
                  <View style={styles.fill}>
                    <SelectSheet
                      label={`Account for repository (${group.host})`}
                      value={
                        accountByHost[group.host] ??
                        group.defaultAccount ??
                        group.selectable[0] ??
                        ""
                      }
                      options={group.selectable.map((account) => ({
                        value: account,
                        title: account,
                      }))}
                      onChange={(value) =>
                        setAccountByHost((current) => ({ ...current, [group.host]: value }))
                      }
                    />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    style={[styles.quietButton, localStyles.compact]}
                    onPress={() => {
                      const chosen =
                        accountByHost[group.host] ??
                        group.defaultAccount ??
                        group.selectable[0] ??
                        "";
                      const patch = setGithubRepoAccount(settings, group.host, repoInput, chosen);
                      if (patch === null) {
                        setError("Enter a repository as owner/repo.");
                        return;
                      }
                      setError(null);
                      setRepoInput("");
                      onSave(patch);
                    }}
                  >
                    <AppText style={styles.small}>Add</AppText>
                  </Pressable>
                </View>
              </View>
            )}
            {error !== null && (
              <AppText accessibilityRole="alert" style={[styles.error, localStyles.error]}>
                {error}
              </AppText>
            )}
          </View>
        );
      })}
    </Section>
  );
}

const localStyles = StyleSheet.create({
  compact: { paddingHorizontal: 10, paddingVertical: 6 },
  addWrap: {
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  addRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  error: { paddingHorizontal: 14, paddingBottom: 10 },
});
