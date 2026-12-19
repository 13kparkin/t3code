import {
  IDLE,
  REFRESHING,
  refreshLimits,
  type RefreshState,
} from "@agent-board/app/usage/refreshLimits";
import { describeUsage, UNAVAILABLE_DASH } from "@agent-board/app/usage/usage";
import { useUsageClock } from "@agent-board/app/usage/useUsageClock";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useContext, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { engineProvidersAtom, engineStatusAtom, serverEnvironment } from "../../connection/engine";
import { IconRefresh } from "../../icons";
import { styles } from "../../styles";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { usageRowView } from "../usageDisplay";

export function UsagePage() {
  const registry = useContext(RegistryContext);
  const status = useAtomValue(engineStatusAtom);
  const providers = useAtomValue(engineProvidersAtom);
  const now = useUsageClock();
  const usage = describeUsage(providers, now);
  const [refresh, setRefresh] = useState<RefreshState>(IDLE);
  const connected = status.kind === "connected";
  const refreshing = refresh.phase === "refreshing";
  const environmentId = connected ? status.environmentId : null;

  const refreshNow = async () => {
    if (refreshing || environmentId === null) return;
    setRefresh(REFRESHING);
    const next = await refreshLimits(environmentId, (id) =>
      runAtomCommand(
        registry,
        serverEnvironment.refreshProviders,
        { environmentId: id, input: { limitsOnly: true, fresh: true } },
        { reportFailure: false },
      ),
    );
    setRefresh(next);
  };

  return (
    <View style={usageStyles.container}>
      <Section
        title="Usage limits"
        note="Shows enabled providers that are installed or report usage limits. Reset times refresh every 30 seconds."
      >
        <Row
          title="Refresh usage limits"
          description={
            !connected
              ? "Connect to your PC to refresh usage limits."
              : refreshing
                ? "Refreshing usage limits…"
                : "Probe enabled providers for current usage limits."
          }
          first
          control={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh usage limits"
              accessibilityState={{ disabled: !connected || refreshing, busy: refreshing }}
              disabled={!connected || refreshing}
              onPress={() => void refreshNow()}
              style={[
                styles.quietButton,
                usageStyles.refreshButton,
                (!connected || refreshing) && styles.disabled,
              ]}
            >
              {refreshing ? (
                <ActivityIndicator size="small" />
              ) : (
                <IconRefresh size={14} color={styles.text.color} strokeWidth={1.75} />
              )}
              <AppText style={styles.small}>{refreshing ? "Refreshing…" : "Refresh"}</AppText>
            </Pressable>
          }
        >
          {refresh.phase === "failed" && (
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              Could not refresh usage limits: {refresh.message}
            </AppText>
          )}
        </Row>
      </Section>

      <Section title="Providers">
        {!connected ? (
          <Row
            title="Disconnected"
            description="Usage limits appear once this phone connects to your PC."
            first
          />
        ) : usage.length === 0 ? (
          <Row
            title="No active providers"
            description="Turn on an installed provider in Integrations to see its usage limits."
            first
          />
        ) : (
          usage.map((provider, index) => {
            const view = usageRowView(provider);
            if (view.kind === "unavailable") {
              return (
                <Row
                  key={provider.instanceId}
                  title={provider.name}
                  description={view.reason}
                  first={index === 0}
                  control={
                    <AppText style={[styles.small, styles.faint]}>{UNAVAILABLE_DASH}</AppText>
                  }
                />
              );
            }
            return (
              <Row key={provider.instanceId} title={provider.name} first={index === 0}>
                <View style={usageStyles.windows}>
                  {view.rows.map((segment) => (
                    <View key={segment.key} style={usageStyles.windowRow}>
                      <AppText style={[styles.small, styles.faint, usageStyles.windowLabel]}>
                        {segment.title}
                      </AppText>
                      <AppText
                        style={[
                          styles.small,
                          segment.text === UNAVAILABLE_DASH ? styles.faint : styles.text,
                          usageStyles.windowValue,
                        ]}
                      >
                        {segment.text}
                      </AppText>
                    </View>
                  ))}
                </View>
              </Row>
            );
          })
        )}
      </Section>
    </View>
  );
}

const usageStyles = StyleSheet.create({
  container: { gap: 24 },
  refreshButton: { alignItems: "center", flexDirection: "row", gap: 6, paddingVertical: 8 },
  windows: { gap: 4 },
  windowRow: { alignItems: "center", flexDirection: "row", gap: 12 },
  windowLabel: { flex: 1 },
  windowValue: { flexShrink: 0 },
});
