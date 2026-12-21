import { normalizeUrl } from "@agent-board/app/browser/tabs";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { AppTextInput } from "../AppTextInput";
import { styles } from "../styles";

export function ExternalUrlBar() {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    const safeUrl = normalizeUrl(draft);
    if (safeUrl === null) {
      setError("Enter an http or https URL.");
      return;
    }
    setError(null);
    void Linking.openURL(safeUrl).catch(() => {
      setError("Could not open that URL.");
    });
  };

  return (
    <View style={styles.browserUrlBar}>
      <View style={styles.browserUrlRow}>
        <AppTextInput
          value={draft}
          onChangeText={(text) => {
            setDraft(text);
            if (error !== null) setError(null);
          }}
          placeholder="Open URL in browser"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          onSubmitEditing={open}
          accessibilityLabel="External URL"
          style={[styles.input, styles.browserUrlInput]}
        />
        <Pressable accessibilityRole="button" onPress={open} style={styles.quietButton}>
          <AppText style={styles.small}>Open</AppText>
        </Pressable>
      </View>
      {error !== null && <AppText style={[styles.small, styles.error]}>{error}</AppText>}
    </View>
  );
}
