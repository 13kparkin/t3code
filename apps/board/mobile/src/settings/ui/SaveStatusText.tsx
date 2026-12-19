import { type SaveStatus, saveStatusText } from "@agent-board/app/settings/saveStatus";

import { AppText } from "../../AppText";
import { styles } from "../../styles";

export function SaveStatusText({ status }: { status: SaveStatus }) {
  const text = saveStatusText(status);
  if (text === "") return null;
  const failed = status.kind === "failed";
  return (
    <AppText
      accessibilityLiveRegion="polite"
      accessibilityRole={failed ? "alert" : undefined}
      style={[styles.small, failed ? styles.error : styles.faint]}
      numberOfLines={2}
    >
      {text}
    </AppText>
  );
}
