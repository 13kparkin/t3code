import { COLORS } from "@agent-board/app/theme/tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";

export function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <View style={sectionStyles.group}>
      <AppText style={sectionStyles.heading}>{title}</AppText>
      <View style={sectionStyles.body}>{children}</View>
      {note !== undefined && <AppText style={sectionStyles.note}>{note}</AppText>}
    </View>
  );
}

const sectionStyles = StyleSheet.create({
  group: { gap: 8 },
  heading: { fontSize: 16, fontWeight: "600", lineHeight: 24 },
  body: {
    borderBottomColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  note: { color: COLORS.faint, fontSize: 12, lineHeight: 16 },
});
