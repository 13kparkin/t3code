import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { AppTextInput } from "../../AppTextInput";
import { styles } from "../../styles";

/**
 * Password-style input for API keys and sign-in codes. Never commits on blur, hides context menus,
 * holds the secret only in local component state, and clears on success and unmount.
 */
export function SecretInput({
  label,
  placeholder,
  submitLabel = "Save",
  disabled = false,
  onSubmit,
}: {
  label: string;
  placeholder?: string;
  submitLabel?: string;
  disabled?: boolean;
  onSubmit: (secret: string) => Promise<string | null>;
}) {
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => setSecret(""), []);

  const submit = async () => {
    const trimmed = secret.trim();
    if (trimmed === "" || busy || disabled) return;
    setBusy(true);
    setError(null);
    const problem = await onSubmit(trimmed);
    setBusy(false);
    if (problem === null) {
      setSecret("");
      return;
    }
    setError(problem);
  };

  return (
    <View style={secretStyles.wrap}>
      <AppTextInput
        accessibilityLabel={label}
        value={secret}
        onChangeText={(next) => {
          setSecret(next);
          setError(null);
        }}
        placeholder={placeholder}
        secureTextEntry
        autoComplete="off"
        importantForAutofill="no"
        autoCapitalize="none"
        autoCorrect={false}
        contextMenuHidden
        editable={!busy && !disabled}
      />
      {error !== null && (
        <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
          {error}
        </AppText>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={busy || disabled || secret.trim() === ""}
        style={[
          styles.button,
          secretStyles.submit,
          (busy || disabled || secret.trim() === "") && styles.disabled,
        ]}
        onPress={() => void submit()}
      >
        <AppText style={[styles.small, styles.buttonText]}>
          {busy ? "Saving…" : submitLabel}
        </AppText>
      </Pressable>
    </View>
  );
}

const secretStyles = StyleSheet.create({
  wrap: { gap: 8 },
  submit: { alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 8 },
});
