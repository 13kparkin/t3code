import { oversizeNotices } from "@agent-board/app/domain/storeRead";
import { View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import type { StoreFiles } from "./boardAtoms";

export function StoreSizeBanner({ files }: { files: StoreFiles }) {
  if (files.oversize.length === 0) return null;
  return (
    <View accessibilityRole="alert" style={styles.banner}>
      {oversizeNotices(files).map((file) => (
        <AppText key={file.name} style={[styles.error, styles.bold]}>
          {file.notice}
        </AppText>
      ))}
    </View>
  );
}
