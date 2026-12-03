import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { boardListAtom } from "./files";

/** The scan of the PC's projects: still looking, failed, its problems, or no board at all. */
export function BoardScan({ above, children }: { above?: ReactNode; children: ReactNode }) {
  const list = useAtomValue(boardListAtom);
  if (list === null) return <AppText style={styles.body}>Looking for boards</AppText>;
  if (list instanceof Error) {
    return <AppText style={[styles.body, styles.error]}>{list.message}</AppText>;
  }
  return (
    <View style={styles.fill}>
      {above}
      {list.problems.map((problem) => (
        <AppText key={problem} style={[styles.banner, styles.error]}>
          {problem}
        </AppText>
      ))}
      {list.boards.length === 0 ? (
        <AppText style={styles.body}>No project on this PC has a board.</AppText>
      ) : (
        children
      )}
    </View>
  );
}
