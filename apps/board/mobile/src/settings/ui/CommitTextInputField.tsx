import { useCallback, useRef, useState } from "react";
import { type KeyboardTypeOptions, StyleSheet, View, type ViewInstance } from "react-native";

import { AppTextInput } from "../../AppTextInput";

export interface CommitTextInputProps {
  label: string;
  value: string;
  onCommit: (text: string) => void;
  placeholder?: string;
  multilineRows?: number;
  mono?: boolean;
  keyboardType?: KeyboardTypeOptions;
  disabled?: boolean;
}

export function CommitTextInputField({
  label,
  value,
  onCommit,
  placeholder,
  multilineRows,
  mono = false,
  keyboardType = "default",
  disabled = false,
}: CommitTextInputProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const committedRef = useRef(value);

  const commit = useCallback(() => {
    if (draftRef.current !== committedRef.current) {
      committedRef.current = draftRef.current;
      onCommit(draftRef.current);
    }
  }, [onCommit]);

  const flushOnUnmount = useCallback(
    (node: ViewInstance | null) => {
      if (node === null) return;
      return () => {
        if (draftRef.current !== committedRef.current) {
          committedRef.current = draftRef.current;
          onCommit(draftRef.current);
        }
      };
    },
    [onCommit],
  );

  const handleChangeText = (next: string) => {
    draftRef.current = next;
    setDraft(next);
  };

  const multiline = multilineRows !== undefined;
  return (
    <View ref={flushOnUnmount}>
      <AppTextInput
        accessibilityLabel={label}
        value={draft}
        onChangeText={handleChangeText}
        onEndEditing={commit}
        placeholder={placeholder}
        multiline={multiline}
        numberOfLines={multilineRows}
        textAlignVertical={multiline ? "top" : "center"}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!disabled}
        keyboardType={keyboardType}
        style={[
          mono && inputStyles.mono,
          multiline && { minHeight: Math.max(96, (multilineRows ?? 4) * 20) },
        ]}
      />
    </View>
  );
}

const inputStyles = StyleSheet.create({
  mono: { fontFamily: "monospace", fontSize: 12 },
});
