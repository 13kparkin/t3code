import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { boundToPhoneAtom } from "./engine";

export function BindingSettings() {
  const bound = AsyncResult.getOrElse(useAtomValue(boundToPhoneAtom), () => null);
  if (bound === null) return null;
  return (
    <>
      <AppText style={styles.title}>Connection</AppText>
      <AppText>Bound to this phone: {bound ? "yes" : "no"}</AppText>
      {!bound && (
        <AppText style={styles.muted}>
          Unpair, then pair again over Tailscale or From anywhere to bind it to this phone.
        </AppText>
      )}
    </>
  );
}
