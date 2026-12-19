import { failureText } from "@agent-board/app/settings/failureText";
import { useUsageClock } from "@agent-board/app/usage/useUsageClock";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { useContext } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import {
  engineProvidersAtom,
  issueTrackerEnvironment,
  sourceControlEnvironment,
} from "../../connection/engine";
import { styles } from "../../styles";
import { AgentProviderRow } from "../integrations/AgentProviderRow";
import { DevicesSection } from "../integrations/DevicesSection";
import { GithubAccountsSection } from "../integrations/GithubAccountsSection";
import { LinearSection } from "../integrations/LinearSection";
import type { EnginePageProps } from "../pageProps";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

export function IntegrationsPage({ environmentId, settings, save }: EnginePageProps) {
  const registry = useContext(RegistryContext);
  const providers = useAtomValue(engineProvidersAtom);
  const now = useUsageClock();
  const trackersAtom = issueTrackerEnvironment.connections({ environmentId, input: {} });
  const discoveryAtom = sourceControlEnvironment.discovery({ environmentId, input: {} });
  const trackers = useAtomValue(trackersAtom);
  const discovery = useAtomValue(discoveryAtom);
  const list = AsyncResult.getOrElse(trackers, () => null);
  const hosts = AsyncResult.getOrElse(discovery, () => null)?.sourceControlProviders ?? [];
  const linear = list?.trackers.find((tracker) => tracker.tracker === "linear");
  const trackerError = AsyncResult.isFailure(trackers) ? failureText(trackers) : null;
  const discoveryError = AsyncResult.isFailure(discovery) ? failureText(discovery) : null;

  return (
    <View style={pageStyles.container}>
      <Section
        title="Agent providers"
        note="Every agent CLI the engine can run. A provider that is on can run orchestrators and agents and report usage."
      >
        {providers.length === 0 ? (
          <Row title="Asking the engine for its providers." first />
        ) : (
          providers.map((provider, index) => (
            <AgentProviderRow
              key={provider.instanceId}
              environmentId={environmentId}
              provider={provider}
              settings={settings}
              now={now}
              first={index === 0}
              onSave={save}
            />
          ))
        )}
      </Section>

      <Section title="Source control" note="Sign in through the host machine's CLI.">
        {discoveryError !== null && (
          <Row
            title="Could not read source control hosts"
            description={discoveryError}
            first
            control={
              <Pressable
                accessibilityRole="button"
                style={[styles.quietButton, pageStyles.compact]}
                onPress={() => registry.refresh(discoveryAtom)}
              >
                <AppText style={styles.small}>Retry</AppText>
              </Pressable>
            }
          />
        )}
        {hosts.length === 0 && discoveryError === null ? (
          <Row title="No source control hosts reported." first />
        ) : (
          hosts.map((host, index) => {
            const connected = host.status !== "missing" && host.auth.status === "authenticated";
            const detail = Option.getOrNull(host.detail) ?? Option.getOrNull(host.auth.detail);
            const guidance = host.status === "missing" ? host.installHint : detail;
            return (
              <Row
                key={host.kind}
                title={host.label}
                description={guidance ?? (connected ? "Signed in" : "Not authenticated")}
                first={discoveryError === null && index === 0}
                control={
                  <AppText style={styles.tag}>
                    {host.status === "missing"
                      ? "Not installed"
                      : connected
                        ? "Connected"
                        : host.auth.status === "unauthenticated"
                          ? "Signed out"
                          : "Unknown"}
                  </AppText>
                }
              />
            );
          })
        )}
      </Section>

      <GithubAccountsSection
        settings={settings}
        github={hosts.find((host) => host.kind === "github")}
        onSave={(patch) => void save({ patch })}
      />

      <LinearSection
        environmentId={environmentId}
        linear={linear}
        bindings={list?.bindings ?? {}}
        trackerError={trackerError}
        onRetry={() => registry.refresh(trackersAtom)}
      />

      <DevicesSection environmentId={environmentId} settings={settings} />
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
  compact: { paddingHorizontal: 10, paddingVertical: 6 },
});
