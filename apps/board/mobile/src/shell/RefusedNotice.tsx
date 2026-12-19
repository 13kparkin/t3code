import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { Pressable } from "react-native";

import { AppText } from "../AppText";
import { engineStatusAtom } from "../connection/engine";
import { settingsPageAtom } from "../settings/settingsNav";
import { styles } from "../styles";

/** Tells the other tabs that the PC refused this phone; the status lives in Settings. */
export function RefusedNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const registry = useContext(RegistryContext);
  const status = useAtomValue(engineStatusAtom);
  if (status.kind !== "refused") return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      onPress={() => {
        registry.set(settingsPageAtom, "phone");
        onOpenSettings();
      }}
      style={styles.notice}
    >
      <AppText style={styles.error}>Your PC refused this phone.</AppText>
      <AppText style={styles.link}>Settings</AppText>
    </Pressable>
  );
}
