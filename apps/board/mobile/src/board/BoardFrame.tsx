import type { ListedBoard } from "@agent-board/app/domain/board";
import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { BoardName } from "./BoardName";
import { BoardScan } from "./BoardScan";
import { type BoardChoice, shownBoardAtom } from "./files";

export type ShownBoard = BoardChoice & { readonly listed: Extract<ListedBoard, { ok: true }> };

export function BoardFrame({ children }: { children: (shown: ShownBoard) => ReactNode }) {
  const shown = useAtomValue(shownBoardAtom);
  return (
    <BoardScan>
      <BoardName />
      {shown?.listed.ok &&
        shown.listed.warnings !== undefined &&
        shown.listed.warnings.length > 0 && (
          <View accessibilityRole="alert" testID="board-config-warning" style={styles.banner}>
            {shown.listed.warnings.map((warning) => (
              <AppText key={warning.field} style={[styles.small, styles.warn]}>
                {warning.message}
              </AppText>
            ))}
          </View>
        )}
      {shown !== null &&
        (shown.listed.ok ? (
          children({ ...shown, listed: shown.listed })
        ) : (
          <AppText style={[styles.body, styles.error]}>{shown.listed.issue.message}</AppText>
        ))}
    </BoardScan>
  );
}
