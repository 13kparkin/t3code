import type { ListedBoard } from "@agent-board/app/domain/board";
import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { BoardScan } from "./BoardScan";
import { type BoardChoice, shownBoardAtom } from "./files";

export type ShownBoard = BoardChoice & { readonly listed: Extract<ListedBoard, { ok: true }> };

/** The scan problems over a screen that reads the shown board. */
export function BoardFrame({ children }: { children: (shown: ShownBoard) => ReactNode }) {
  const shown = useAtomValue(shownBoardAtom);
  return (
    <BoardScan>
      {shown !== null &&
        (shown.listed.ok ? (
          children({ ...shown, listed: shown.listed })
        ) : (
          <AppText style={[styles.body, styles.error]}>{shown.listed.issue.message}</AppText>
        ))}
    </BoardScan>
  );
}
