import { useAtomValue } from "@effect/atom-react";
import { Pressable } from "react-native";

import { AppText } from "../AppText";
import { engineStatusAtom } from "../connection/engine";
import { styles } from "../styles";

/** Tells the other tabs that the PC refused this phone, since the status now lives in Settings. */
export function RefusedNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const status = useAtomValue(engineStatusAtom);
  if (status.kind !== "refused") return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      onPress={onOpenSettings}
      style={styles.notice}
    >
      <AppText style={styles.error}>Your PC refused this phone.</AppText>
      <AppText style={styles.link}>Settings</AppText>
    </Pressable>
  );
}
