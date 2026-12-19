import { COLORS } from "@agent-board/app/theme/tokens";
import { useAtomValue } from "@effect/atom-react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "../AppText";
import { engineSettingsAtom, engineStatusAtom } from "../connection/engine";
import { IconBack } from "../icons";
import { styles } from "../styles";
import type { PageEntry } from "./pages";
import { SaveStatusText } from "./ui/SaveStatusText";
import { useSettingsWrite } from "./useSettingsWrite";

export function SettingsDetail({
  entry,
  onBack,
  onOpenPhone,
}: {
  entry: PageEntry;
  onBack?: () => void;
  onOpenPhone: () => void;
}) {
  const status = useAtomValue(engineStatusAtom);
  const settings = useAtomValue(engineSettingsAtom);
  const { status: saveStatus, save } = useSettingsWrite();

  return (
    <View style={styles.fill}>
      <View style={[styles.header, detailStyles.header]}>
        {onBack !== undefined && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Settings"
            onPress={onBack}
            style={detailStyles.backButton}
          >
            <IconBack size={18} color={COLORS.fg} strokeWidth={1.75} />
          </Pressable>
        )}
        <AppText style={detailStyles.title} numberOfLines={1}>
          {entry.title}
        </AppText>
        <View style={detailStyles.statusWrap}>
          <SaveStatusText status={saveStatus} />
        </View>
      </View>

      <ScrollView
        style={styles.readable}
        contentContainerStyle={detailStyles.content}
        keyboardShouldPersistTaps="handled"
      >
        {entry.needs === "nothing" ? (
          <entry.Page />
        ) : status.kind === "refused" ? (
          <View style={detailStyles.gate}>
            <AppText style={styles.error}>Your PC refused this phone.</AppText>
            <Pressable accessibilityRole="button" onPress={onOpenPhone}>
              <AppText style={styles.link}>Open Phone settings</AppText>
            </Pressable>
          </View>
        ) : status.kind !== "connected" || settings === null ? (
          <AppText style={styles.faint}>Waiting for the engine's settings.</AppText>
        ) : (
          <entry.Page
            environmentId={status.environmentId}
            settings={settings}
            save={(input) => void save(input)}
          />
        )}
      </ScrollView>
    </View>
  );
}

const detailStyles = StyleSheet.create({
  header: { minHeight: 52, paddingTop: 8 },
  backButton: {
    alignItems: "center",
    height: 48,
    justifyContent: "center",
    marginLeft: -12,
    width: 48,
  },
  title: { flex: 1, fontSize: 22, fontWeight: "600", lineHeight: 28 },
  statusWrap: { maxWidth: 160, alignItems: "flex-end" },
  content: { gap: 24, padding: 16, paddingBottom: 32 },
  gate: { gap: 8 },
});
