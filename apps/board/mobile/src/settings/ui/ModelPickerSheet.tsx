import type { PickerValue } from "@agent-board/app/domain/picker";
import {
  describePick,
  effortOf,
  type PickableInstance,
  searchModels,
} from "@agent-board/app/providers/providers";
import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../AppText";
import { AppTextInput } from "../../AppTextInput";
import { IconCheck, IconForward } from "../../icons";
import { styles } from "../../styles";

export function ModelPickerSheet({
  label,
  instances,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  instances: ReadonlyArray<PickableInstance>;
  value: PickerValue;
  disabled?: boolean;
  onChange: (next: PickerValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = describePick(instances, value);
  const rows = searchModels(instances, query);
  const grouped = instances
    .map((instance) => ({
      instance,
      models: rows.filter((row) => row.instance.instanceId === instance.instanceId),
    }))
    .filter((group) => group.models.length > 0 || query.trim() === "");

  const pickedControl = effortOf(instances, value);
  const currentEffort = value.effort || pickedControl?.defaultChoice || "";

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[styles.input, pickerStyles.trigger, disabled && styles.disabled]}
      >
        <AppText style={pickerStyles.triggerText} numberOfLines={1}>
          {current}
        </AppText>
        <IconForward size={16} color={COLORS.faint} strokeWidth={1.75} />
      </Pressable>

      <Modal
        visible={open}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={close}
      >
        <SafeAreaProvider>
          <SafeAreaView style={styles.sheet}>
            <View style={[styles.header, styles.sheetTop]}>
              <AppText style={styles.headerText} numberOfLines={1}>
                {label}
              </AppText>
              <Pressable accessibilityRole="button" onPress={close}>
                <AppText style={styles.link}>Done</AppText>
              </Pressable>
            </View>
            <View style={pickerStyles.searchWrap}>
              <AppTextInput
                accessibilityLabel="Search models"
                value={query}
                onChangeText={setQuery}
                placeholder="Search models…"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={pickerStyles.list}
            >
              {grouped.map(({ instance, models }) => {
                const blockedReason =
                  instance.unavailable ?? (instance.signIn === "signed-out" ? "Signed out" : null);
                const isPickedInstance = instance.instanceId === value.instanceId;
                return (
                  <View key={instance.instanceId} style={pickerStyles.group}>
                    <View style={pickerStyles.groupHead}>
                      <AppText style={pickerStyles.groupTitle}>{instance.name}</AppText>
                      {blockedReason !== null && (
                        <AppText style={[styles.small, styles.faint]}>{blockedReason}</AppText>
                      )}
                    </View>
                    {models.map(({ model }) => {
                      const selected = isPickedInstance && model.slug === value.model;
                      const rowDisabled = blockedReason !== null && !selected;
                      const effort = selected ? pickedControl : null;
                      return (
                        <View key={`${instance.instanceId}:${model.slug}`}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected, disabled: rowDisabled }}
                            disabled={rowDisabled}
                            onPress={() => {
                              const nextEffort =
                                model.effort?.defaultChoice ?? model.effort?.choices[0]?.id ?? "";
                              onChange({
                                instanceId: instance.instanceId,
                                model: model.slug,
                                effort: nextEffort,
                              });
                              if (model.effort === null) close();
                            }}
                            style={[
                              pickerStyles.row,
                              rowDisabled && styles.disabled,
                              selected && styles.sidebarRowSelected,
                            ]}
                          >
                            <View style={pickerStyles.rowCopy}>
                              <AppText style={pickerStyles.rowTitle}>{model.name}</AppText>
                              {model.usageOut !== null && (
                                <AppText style={[styles.small, styles.warn]}>
                                  Usage limit reached
                                </AppText>
                              )}
                            </View>
                            {selected && (
                              <IconCheck size={16} color={COLORS.focus} strokeWidth={2} />
                            )}
                          </Pressable>
                          {selected && effort !== null && (
                            <View style={pickerStyles.effortRow}>
                              {effort.choices.map((choice) => {
                                const active = choice.id === currentEffort;
                                return (
                                  <Pressable
                                    key={choice.id}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: active }}
                                    onPress={() => {
                                      onChange({
                                        instanceId: instance.instanceId,
                                        model: model.slug,
                                        effort: choice.id,
                                      });
                                      close();
                                    }}
                                    style={[
                                      pickerStyles.effortChip,
                                      active && pickerStyles.effortChipActive,
                                    ]}
                                  >
                                    <AppText
                                      style={[
                                        styles.small,
                                        active ? pickerStyles.effortTextActive : styles.muted,
                                      ]}
                                    >
                                      {choice.label}
                                    </AppText>
                                  </Pressable>
                                );
                              })}
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                );
              })}
            </ScrollView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </>
  );
}

const pickerStyles = StyleSheet.create({
  trigger: { alignItems: "center", flexDirection: "row", gap: 8, minHeight: 44 },
  triggerText: { flex: 1, fontSize: 14 },
  searchWrap: { paddingHorizontal: 16, paddingVertical: 10 },
  list: { gap: 16, paddingBottom: 32 },
  group: { gap: 2 },
  groupHead: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  groupTitle: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  rowCopy: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 14 },
  effortRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingBottom: 10,
    paddingHorizontal: 16,
  },
  effortChip: {
    borderColor: COLORS.line,
    borderRadius: 6,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 36,
    paddingHorizontal: 12,
  },
  effortChipActive: { backgroundColor: COLORS.hover, borderColor: COLORS.focus },
  effortTextActive: { color: COLORS.fg, fontWeight: "600" },
});
