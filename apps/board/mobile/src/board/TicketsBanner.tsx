import type { TicketsIssue } from "@agent-board/app/domain/ticket";
import { View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";

export function TicketsBanner({ failure }: { failure: TicketsIssue | null }) {
  if (failure === null) return null;
  return (
    <View accessibilityRole="alert" style={styles.banner}>
      <AppText style={[styles.error, styles.bold]}>
        tickets.json has a bad {failure.fields.length === 1 ? "field" : "fields"}
        {failure.fields.length > 0 ? `: ${failure.fields.join(", ")}` : ""}. Showing the last valid
        layout.
      </AppText>
      <AppText style={[styles.error, styles.small]}>{failure.message}</AppText>
    </View>
  );
}
