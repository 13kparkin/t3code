import { useAtomValue } from "@effect/atom-react";
import { Pressable } from "react-native";

import { AppText } from "../AppText";
import { engineStatusAtom } from "../connection/engine";
import { isLanOnlyOutage, LAN_ONLY_NOTICE } from "../connection/status";
import { styles } from "../styles";

/** Tells the other tabs why the PC is out of reach; the status lives in Settings. */
export function ConnectionNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const status = useAtomValue(engineStatusAtom);
  const refused = status.kind === "refused";
  if (!refused && !isLanOnlyOutage(status)) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      onPress={onOpenSettings}
      style={styles.notice}
    >
      <AppText style={[styles.fill, refused ? styles.error : styles.warn]}>
        {refused ? "Your PC refused this phone." : LAN_ONLY_NOTICE}
      </AppText>
      <AppText style={styles.link}>Settings</AppText>
    </Pressable>
  );
}
