import { COLORS, PALETTE } from "@agent-board/app/theme/tokens";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";

export interface RowOrigin {
  readonly inherited: boolean;
  readonly onReset: () => void;
}

export function Row({
  title,
  description,
  origin,
  control,
  first = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  origin?: RowOrigin;
  control?: ReactNode;
  first?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={[rowStyles.row, !first && rowStyles.divider]}>
      <View style={rowStyles.top}>
        <View style={rowStyles.copy}>
          <AppText style={rowStyles.title}>{title}</AppText>
          {description !== undefined &&
            (typeof description === "string" ? (
              <AppText style={rowStyles.description}>{description}</AppText>
            ) : (
              description
            ))}
          {origin !== undefined && (
            <View style={rowStyles.originRow}>
              <AppText style={origin.inherited ? rowStyles.inherited : rowStyles.overridden}>
                {origin.inherited ? "Inherited" : "Overridden"}
              </AppText>
              {!origin.inherited && (
                <Pressable accessibilityRole="button" hitSlop={12} onPress={origin.onReset}>
                  <AppText style={rowStyles.reset}>Reset</AppText>
                </Pressable>
              )}
            </View>
          )}
        </View>
        {control !== undefined && <View style={rowStyles.control}>{control}</View>}
      </View>
      {children !== undefined && <View style={rowStyles.extra}>{children}</View>}
    </View>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  divider: {
    borderTopColor: COLORS.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  top: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
  },
  copy: { flex: 1, gap: 2 },
  title: { color: COLORS.fg, fontSize: 14 },
  description: { color: COLORS.faint, fontSize: 12, lineHeight: 16 },
  control: { flexShrink: 0 },
  extra: { gap: 8 },
  originRow: { alignItems: "center", flexDirection: "row", gap: 8, marginTop: 2 },
  inherited: { color: COLORS.faint, fontSize: 12 },
  overridden: { color: PALETTE["sky-400"], fontSize: 12 },
  reset: { color: PALETTE["sky-400"], fontSize: 12, textDecorationLine: "underline" },
});
