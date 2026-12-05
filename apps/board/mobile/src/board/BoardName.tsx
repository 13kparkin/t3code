import { useAtomValue } from "@effect/atom-react";

import { AppText } from "../AppText";
import { useWide } from "../shell/useWide";
import { styles } from "../styles";
import { boardListAtom, shownBoardAtom } from "./files";

export function BoardName() {
  const list = useAtomValue(boardListAtom);
  const shown = useAtomValue(shownBoardAtom);
  const wide = useWide();
  const boards = list === null || list instanceof Error ? [] : list.boards;
  if (wide || boards.length < 2 || shown === null) return null;
  return (
    <AppText numberOfLines={1} style={[styles.banner, styles.bold]}>
      {shown.listed.ok ? shown.listed.board.name : shown.listed.folder}
    </AppText>
  );
}
