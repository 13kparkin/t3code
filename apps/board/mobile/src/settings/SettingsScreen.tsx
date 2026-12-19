import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useContext, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";

import { styles } from "../styles";
import { PHONE_SETTINGS_PAGES } from "./pages";
import { SettingsDetail } from "./SettingsDetail";
import { SettingsList } from "./SettingsList";
import { SETTINGS_NAV_DP, settingsPageAtom, settingsView } from "./settingsNav";

export function SettingsScreen() {
  const registry = useContext(RegistryContext);
  const page = useAtomValue(settingsPageAtom);
  const [width, setWidth] = useState<number | null>(null);
  const first = PHONE_SETTINGS_PAGES[0];
  const view = settingsView(width, page, first?.id ?? "phone");

  useFocusEffect(
    useCallback(() => {
      if (view.kind !== "detail") return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        registry.set(settingsPageAtom, null);
        return true;
      });
      return () => subscription.remove();
    }, [view.kind, registry]),
  );

  const openPage = (next: typeof page) => registry.set(settingsPageAtom, next);
  const currentEntry =
    view.kind === "detail" || view.kind === "split"
      ? (PHONE_SETTINGS_PAGES.find((entry) => entry.id === view.page) ?? first)
      : undefined;

  return (
    <View
      style={styles.fill}
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        if (nextWidth !== width) setWidth(nextWidth);
      }}
    >
      {view.kind === "measuring" ? null : view.kind === "list" ? (
        <SettingsList pages={PHONE_SETTINGS_PAGES} chevrons onSelect={openPage} />
      ) : view.kind === "detail" && currentEntry !== undefined ? (
        <SettingsDetail
          key={currentEntry.id}
          entry={currentEntry}
          onBack={() => openPage(null)}
          onOpenPhone={() => openPage("phone")}
        />
      ) : currentEntry !== undefined ? (
        <View style={screenStyles.split}>
          <SettingsList
            pages={PHONE_SETTINGS_PAGES}
            selected={currentEntry.id}
            width={SETTINGS_NAV_DP}
            onSelect={openPage}
          />
          <SettingsDetail
            key={currentEntry.id}
            entry={currentEntry}
            onOpenPhone={() => openPage("phone")}
          />
        </View>
      ) : null}
    </View>
  );
}

const screenStyles = StyleSheet.create({
  split: { flex: 1, flexDirection: "row" },
});
