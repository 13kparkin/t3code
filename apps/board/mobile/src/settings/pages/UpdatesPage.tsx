import { failureText } from "@agent-board/app/settings/failureText";
import { saveProviderUpdateChecks } from "@agent-board/app/settings/settingsModel";
import { offeredRelease } from "@agent-board/app/updates/engineUpdate";
import { providerItem } from "@agent-board/app/updates/updates";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { engineProvidersAtom, serverEnvironment } from "../../connection/engine";
import { styles } from "../../styles";
import type { EnginePageProps } from "../pageProps";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SettingSwitch } from "../ui/SettingSwitch";

export function UpdatesPage({ environmentId, settings, save }: EnginePageProps) {
  const registry = useContext(RegistryContext);
  const providers = useAtomValue(engineProvidersAtom);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const releaseAtom = serverEnvironment.npmRelease({ environmentId, input: { spec: "latest" } });
  const releaseResult = useAtomValue(releaseAtom);
  const latestVersion = AsyncResult.isSuccess(releaseResult)
    ? (releaseResult.value?.version ?? null)
    : null;
  const installedVersion = config?.environment.serverVersion ?? null;
  const engineOffer = offeredRelease(installedVersion, latestVersion);
  const [checking, setChecking] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const items = providers.map((provider) => {
    const name =
      provider.displayName ?? providerClients.get(provider.driver)?.label ?? provider.driver;
    return { provider, item: providerItem(provider, name, 0) };
  });

  const checkNow = async () => {
    setChecking(true);
    setError(null);
    registry.refresh(releaseAtom);
    const result = await runAtomCommand(
      registry,
      serverEnvironment.refreshProviders,
      { environmentId, input: { fresh: true } },
      { reportFailure: false },
    );
    setChecking(false);
    if (result._tag === "Failure") setError(failureText(result));
  };

  const updateProvider = async (instanceId: ProviderInstanceId, driver: ProviderDriverKind) => {
    setUpdatingId(instanceId);
    setError(null);
    const result = await runAtomCommand(
      registry,
      serverEnvironment.updateProvider,
      { environmentId, input: { provider: driver, instanceId } },
      { reportFailure: false },
    );
    setUpdatingId(null);
    if (result._tag === "Failure") setError(failureText(result));
  };

  return (
    <View style={pageStyles.container}>
      <Section title="Engine">
        <Row
          title="Engine version"
          description={
            installedVersion === null
              ? "Reading version…"
              : latestVersion === null
                ? `Installed ${installedVersion}`
                : engineOffer === null
                  ? `Installed ${installedVersion} · Up to date`
                  : `Installed ${installedVersion} · Latest ${engineOffer}`
          }
          first
          control={
            <Pressable
              accessibilityRole="button"
              disabled={checking}
              style={[styles.quietButton, pageStyles.compactButton, checking && styles.disabled]}
              onPress={() => void checkNow()}
            >
              <AppText style={styles.small}>{checking ? "Checking…" : "Check now"}</AppText>
            </Pressable>
          }
        >
          {error !== null && (
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              {error}
            </AppText>
          )}
        </Row>
        <DesktopOnlyNotice title="Update engine now" />
        <DesktopOnlyNotice title="Update the engine automatically" />
      </Section>

      <Section title="Providers">
        <Row
          title="Check for provider updates"
          first
          control={
            <SettingSwitch
              label="Check for provider updates"
              value={settings.enableProviderUpdateChecks}
              onChange={(enabled) => save(saveProviderUpdateChecks(enabled))}
            />
          }
        />
        <DesktopOnlyNotice title="Update providers automatically" />
        {items.map(({ provider, item }) => (
          <Row
            key={item.key}
            title={item.name}
            description={
              item.installed === null
                ? item.missing
                  ? "Not installed"
                  : "Version unknown"
                : item.latest === null
                  ? `Installed ${item.installed}`
                  : `Installed ${item.installed} · Latest ${item.latest}`
            }
            control={
              item.offer?.canUpdate === true ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={updatingId === item.key || item.running}
                  style={[
                    styles.quietButton,
                    pageStyles.compactButton,
                    (updatingId === item.key || item.running) && styles.disabled,
                  ]}
                  onPress={() => void updateProvider(provider.instanceId, provider.driver)}
                >
                  <AppText style={styles.small}>
                    {updatingId === item.key || item.running ? "Updating…" : "Update"}
                  </AppText>
                </Pressable>
              ) : undefined
            }
          >
            {item.note !== null && (
              <AppText
                style={[styles.small, item.note.tone === "problem" ? styles.error : styles.faint]}
              >
                {item.note.text}
              </AppText>
            )}
            {item.command !== null && (
              <AppText selectable style={pageStyles.command}>
                {item.command}
              </AppText>
            )}
          </Row>
        ))}
      </Section>

      <Section title="Desktop app">
        <DesktopOnlyNotice title="Agent Board desktop app" first />
      </Section>
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
  compactButton: { paddingHorizontal: 10, paddingVertical: 6 },
  command: { fontFamily: "monospace", fontSize: 12 },
});
