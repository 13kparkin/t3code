import { StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { styles } from "../../styles";
import { Row } from "./Row";

export function DesktopOnlyNotice({
  title,
  value,
  detail = "Change this in Agent Board on your PC.",
  first = false,
}: {
  title: string;
  value?: string;
  detail?: string;
  first?: boolean;
}) {
  return (
    <Row
      title={title}
      description={detail}
      first={first}
      control={
        <View style={noticeStyles.control}>
          {value !== undefined && <AppText style={styles.muted}>{value}</AppText>}
          <AppText style={styles.tag}>Desktop only</AppText>
        </View>
      }
    />
  );
}

const noticeStyles = StyleSheet.create({
  control: { alignItems: "center", flexDirection: "row", gap: 8 },
});
