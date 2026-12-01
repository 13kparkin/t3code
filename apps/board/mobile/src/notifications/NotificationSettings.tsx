import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { Linking, Pressable, ScrollView } from "react-native";

import { AppText } from "../AppText";
import { BindingSettings } from "../connection/BindingSettings";
import { styles } from "../styles";
import { type PushState, pushStateAtom, turnOff, turnOn } from "./register";

function stateText(state: PushState) {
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

export function NotificationSettings() {
  const registry = useContext(RegistryContext);
  const state = useAtomValue(pushStateAtom);
  const canOn = state.kind === "off" || state.kind === "denied" || state.kind === "failed";
  const canOff = state.kind === "on" || state.kind === "failed";
  return (
    <ScrollView style={styles.readable} contentContainerStyle={styles.body}>
      <BindingSettings />
      <AppText style={styles.title}>Notifications</AppText>
      <AppText
        style={state.kind === "failed" ? styles.error : undefined}
        accessibilityLiveRegion="polite"
      >
        {stateText(state)}
      </AppText>
      {state.kind === "denied" && (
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
          style={state.kind === "denied" ? styles.quietButton : styles.button}
          onPress={() => void turnOn(registry)}
        >
          <AppText style={state.kind === "denied" ? undefined : styles.buttonText}>Turn on</AppText>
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
    </ScrollView>
  );
}
