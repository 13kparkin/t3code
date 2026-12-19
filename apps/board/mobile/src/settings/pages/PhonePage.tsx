import { PALETTE } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { boundToPhoneAtom, engineStatusAtom, unpair } from "../../connection/engine";
import type { EngineStatus } from "../../connection/status";
import { type PushState, pushStateAtom, turnOff, turnOn } from "../../notifications/register";
import { styles } from "../../styles";
import { PairedPhonesSections } from "../phone/PairedPhonesSections";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

type PairedStatus = Extract<EngineStatus, { environmentId: unknown }>;

const DOT = {
  connecting: PALETTE["amber-400"],
  reconnecting: PALETTE["amber-400"],
  connected: PALETTE["emerald-400"],
  refused: PALETTE["red-400"],
} satisfies Record<PairedStatus["kind"], string>;

const STATE = {
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  connected: "Connected",
  refused: "Refused",
} satisfies Record<PairedStatus["kind"], string>;

function pushStateText(state: PushState) {
  switch (state.kind) {
    case "no-firebase":
      return "Notifications are off in this build. It was built without a Firebase google-services.json, so it cannot get a push token. Build it with AGENT_BOARD_PHONE_GOOGLE_SERVICES_FILE set to that file's path.";
    case "working":
      return "Checking notifications…";
    case "off":
      return "Notifications are off. Turn them on to hear from your boards while the Agent Board desktop app runs.";
    case "on":
      return "Notifications are on. Your PC knows this phone from .agentboard/phones.json in each board's project.";
    case "denied":
      return "Android blocks notifications for Agent Board, so this phone is not registered. Allow them in Android settings, then turn them on here.";
    case "failed":
      return `Notifications did not change: ${state.detail}`;
  }
}

export function PhonePage() {
  const registry = useContext(RegistryContext);
  const status = useAtomValue(engineStatusAtom);
  const bound = AsyncResult.getOrElse(useAtomValue(boundToPhoneAtom), () => null);
  const pushState = useAtomValue(pushStateAtom);
  const canOn =
    pushState.kind === "off" || pushState.kind === "denied" || pushState.kind === "failed";
  const canOff = pushState.kind === "on" || pushState.kind === "failed";

  return (
    <View style={phoneStyles.container}>
      {"environmentId" in status && (
        <Section title="This phone">
          <Row
            title={status.label}
            description={
              status.kind === "refused"
                ? status.detail
                : bound === null
                  ? undefined
                  : `Bound to this phone: ${bound ? "yes" : "no"}${bound ? "" : ". Unpair, then pair again over Tailscale or From anywhere to bind it."}`
            }
            first
            control={
              <View style={phoneStyles.statePill} accessibilityLiveRegion="polite">
                <View style={[styles.dot, { backgroundColor: DOT[status.kind] }]} />
                <AppText style={styles.muted}>{STATE[status.kind]}</AppText>
              </View>
            }
          >
            <Pressable
              accessibilityRole="button"
              style={status.kind === "refused" ? styles.button : styles.quietButton}
              onPress={() => void unpair(registry, status.environmentId)}
            >
              <AppText style={status.kind === "refused" ? styles.buttonText : undefined}>
                {status.kind === "refused" ? "Pair again" : "Unpair"}
              </AppText>
            </Pressable>
          </Row>
        </Section>
      )}

      <Section title="Notifications">
        <Row title="Push notifications" first>
          <AppText
            style={pushState.kind === "failed" ? styles.error : styles.muted}
            accessibilityLiveRegion="polite"
          >
            {pushStateText(pushState)}
          </AppText>
          {pushState.kind === "denied" && (
            <Pressable
              accessibilityRole="button"
              style={styles.button}
              onPress={() => void Linking.openSettings()}
            >
              <AppText style={styles.buttonText}>Open Android settings</AppText>
            </Pressable>
          )}
          {canOn && (
            <Pressable
              accessibilityRole="button"
              style={pushState.kind === "denied" ? styles.quietButton : styles.button}
              onPress={() => void turnOn(registry)}
            >
              <AppText style={pushState.kind === "denied" ? undefined : styles.buttonText}>
                Turn on
              </AppText>
            </Pressable>
          )}
          {canOff && (
            <Pressable
              accessibilityRole="button"
              style={styles.quietButton}
              onPress={() => void turnOff(registry)}
            >
              <AppText>Turn off</AppText>
            </Pressable>
          )}
        </Row>
      </Section>

      {status.kind === "connected" && <PairedPhonesSections environmentId={status.environmentId} />}

      <Section title="Desktop only">
        <DesktopOnlyNotice title="Network access" first />
        <DesktopOnlyNotice title="Windows firewall" />
        <DesktopOnlyNotice title="Notification key" />
        <DesktopOnlyNotice title="Send test notification" />
      </Section>
    </View>
  );
}

const phoneStyles = StyleSheet.create({
  container: { gap: 24 },
  statePill: { alignItems: "center", flexDirection: "row", gap: 6 },
});
