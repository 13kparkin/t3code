import type { ListedBoard } from "@agent-board/app/domain/board";
import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { BoardPicker } from "./BoardPicker";
import { BoardScan } from "./BoardScan";
import { useWide } from "../shell/useWide";
import { type BoardChoice, boardListAtom, shownBoardAtom } from "./files";

export type ShownBoard = BoardChoice & { readonly listed: Extract<ListedBoard, { ok: true }> };

/** The board picker and scan problems over a screen that reads the shown board. */
export function BoardFrame({ children }: { children: (shown: ShownBoard) => ReactNode }) {
  const list = useAtomValue(boardListAtom);
  const shown = useAtomValue(shownBoardAtom);
  // The wide layout's sidebar lists the boards.
  const wide = useWide();
  const boards = list === null || list instanceof Error ? [] : list.boards;
  return (
    <BoardScan
      above={
        !wide &&
        boards.length > 1 &&
        shown !== null && <BoardPicker boards={boards} shown={shown} />
      }
    >
      {shown !== null &&
        (shown.listed.ok ? (
          children({ ...shown, listed: shown.listed })
        ) : (
          <AppText style={[styles.body, styles.error]}>{shown.listed.issue.message}</AppText>
        ))}
    </BoardScan>
  );
}
