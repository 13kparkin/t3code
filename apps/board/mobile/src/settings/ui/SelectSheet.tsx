import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../AppText";
import { IconCheck, IconForward } from "../../icons";
import { styles } from "../../styles";

export interface SelectOption<T extends string> {
  readonly value: T;
  readonly title: string;
  readonly description?: string;
}

export function SelectSheet<T extends string>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value)?.title ?? value;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[styles.input, selectStyles.trigger, disabled && styles.disabled]}
      >
        <AppText style={selectStyles.triggerText} numberOfLines={1}>
          {current}
        </AppText>
        <IconForward size={16} color={COLORS.faint} strokeWidth={1.75} />
      </Pressable>

      <Modal
        visible={open}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setOpen(false)}
      >
        <SafeAreaProvider>
          <SafeAreaView style={styles.sheet}>
            <View style={[styles.header, styles.sheetTop]}>
              <AppText style={styles.headerText} numberOfLines={1}>
                {label}
              </AppText>
              <Pressable accessibilityRole="button" onPress={() => setOpen(false)}>
                <AppText style={styles.link}>Done</AppText>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={selectStyles.list}>
              {options.map((option, index) => {
                const selected = option.value === value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setOpen(false);
                      onChange(option.value);
                    }}
                    style={[selectStyles.option, index > 0 && selectStyles.divider]}
                  >
                    <View style={selectStyles.optionCopy}>
                      <AppText style={selectStyles.optionTitle}>{option.title}</AppText>
                      {option.description !== undefined && (
                        <AppText style={selectStyles.optionDescription}>
                          {option.description}
                        </AppText>
                      )}
                    </View>
                    {selected && <IconCheck size={16} color={COLORS.focus} strokeWidth={2} />}
                  </Pressable>
                );
              })}
            </ScrollView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </>
  );
}

const selectStyles = StyleSheet.create({
  trigger: { alignItems: "center", flexDirection: "row", gap: 8, minHeight: 44 },
  triggerText: { flexGrow: 1, flexShrink: 1, fontSize: 14 },
  list: { paddingBottom: 32 },
  option: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  divider: {
    borderTopColor: COLORS.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  optionCopy: { flex: 1, gap: 2 },
  optionTitle: { fontSize: 14 },
  optionDescription: { color: COLORS.faint, fontSize: 12 },
});
