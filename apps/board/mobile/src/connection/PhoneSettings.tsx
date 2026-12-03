import { PALETTE } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { boundToPhoneAtom, engineStatusAtom, unpair } from "./engine";
import { type EngineStatus, isLanOnlyOutage, LAN_ONLY_NOTICE } from "./status";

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

/** The engine this phone is paired with, where desktop keeps its pairing controls: Settings, Phone. */
export function PhoneSettings() {
  const registry = useContext(RegistryContext);
  const status = useAtomValue(engineStatusAtom);
  const bound = AsyncResult.getOrElse(useAtomValue(boundToPhoneAtom), () => null);
  if (!("environmentId" in status)) return null;
  return (
    <>
      <AppText style={styles.title}>Phone</AppText>
      <View style={styles.cardRow} accessibilityLiveRegion="polite">
        <View style={[styles.dot, { backgroundColor: DOT[status.kind] }]} />
        <AppText style={styles.headerText} numberOfLines={2}>
          {status.label}
        </AppText>
        <AppText style={styles.muted}>{STATE[status.kind]}</AppText>
      </View>
      {isLanOnlyOutage(status) && (
        <AppText style={styles.warn} accessibilityRole="alert">
          {LAN_ONLY_NOTICE}
        </AppText>
      )}
      {status.kind === "refused" && (
        <AppText style={styles.error} accessibilityRole="alert">
          {status.detail}
        </AppText>
      )}
      {bound !== null && (
        <AppText style={styles.muted}>
          Bound to this phone: {bound ? "yes" : "no"}
          {!bound && ". Unpair, then pair again over Tailscale or From anywhere to bind it."}
        </AppText>
      )}
      <Pressable
        accessibilityRole="button"
        style={status.kind === "refused" ? styles.button : styles.quietButton}
        onPress={() => void unpair(registry, status.environmentId)}
      >
        <AppText style={status.kind === "refused" ? styles.buttonText : undefined}>
          {status.kind === "refused" ? "Pair again" : "Unpair"}
        </AppText>
      </Pressable>
    </>
  );
}
