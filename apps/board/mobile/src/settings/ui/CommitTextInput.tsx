import { useEffect, useRef, useState } from "react";
import { type KeyboardTypeOptions, StyleSheet } from "react-native";

import { AppTextInput } from "../../AppTextInput";

function InnerCommitTextInput({
  label,
  value,
  onCommit,
  placeholder,
  multilineRows,
  mono = false,
  keyboardType = "default",
  disabled = false,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
  placeholder?: string;
  multilineRows?: number;
  mono?: boolean;
  keyboardType?: KeyboardTypeOptions;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const committedRef = useRef(value);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(
    () => () => {
      if (draftRef.current !== committedRef.current) {
        committedRef.current = draftRef.current;
        onCommitRef.current(draftRef.current);
      }
    },
    [],
  );

  const handleChangeText = (next: string) => {
    draftRef.current = next;
    setDraft(next);
  };

  const commit = () => {
    if (draftRef.current !== committedRef.current) {
      committedRef.current = draftRef.current;
      onCommitRef.current(draftRef.current);
    }
  };

  const multiline = multilineRows !== undefined;
  return (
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
  );
}

/** Text field that holds its own draft and commits only on blur/end-editing or unmount. */
export function CommitTextInput(props: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
  placeholder?: string;
  multilineRows?: number;
  mono?: boolean;
  keyboardType?: KeyboardTypeOptions;
  disabled?: boolean;
}) {
  return <InnerCommitTextInput key={props.value} {...props} />;
}

const inputStyles = StyleSheet.create({
  mono: { fontFamily: "monospace", fontSize: 12 },
});
