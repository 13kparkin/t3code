import {
  type Board,
  BOARD_FILE,
  BOARDS_DIR,
  parseBoardForLoad,
  serializeBoard,
  withCardState,
} from "@agent-board/app/domain/board";
import type { AtomRegistry } from "effect/reactivity";
import { Alert } from "react-native";

import { engineFiles, writeEngineFile } from "../connection/engine";
import { boardQueueKey, serializePerBoard } from "./boardWrites";
import { type BoardChoice, showWhileSaving } from "./files";

/** The desktop card menu's Archive, on a long press: the card leaves at once while its state is saved in `board.json`, as on the desktop. */
export function offerArchive(
  registry: AtomRegistry.AtomRegistry,
  choice: BoardChoice,
  key: string,
  label: string,
) {
  const archive = async () => {
    const { environmentId, workspaceRoot: cwd } = choice.project;
    const relativePath = `${BOARDS_DIR}/${choice.listed.folder}/${BOARD_FILE}`;
    const apply = (board: Board): Board => ({ ...board, ...withCardState(board, key, "archived") });
    const save = async () => {
      const text = await engineFiles(registry, environmentId).read(cwd, relativePath);
      const loaded = parseBoardForLoad(text ?? "");
      if (!loaded.ok) throw new Error(loaded.issue.message);
      const contents = serializeBoard(apply(loaded.board));
      await writeEngineFile(registry, environmentId, { cwd, relativePath, contents });
      return contents;
    };
    try {
      await showWhileSaving(registry, choice, apply, () =>
        serializePerBoard(
          boardQueueKey({ project: choice.project, folder: choice.listed.folder }),
          save,
        ),
      );
    } catch (failure) {
      Alert.alert(
        "Could not archive",
        failure instanceof Error ? failure.message : String(failure),
      );
    }
  };
  Alert.alert(label, undefined, [
    { text: "Cancel", style: "cancel" },
    { text: "Archive", style: "destructive", onPress: () => void archive() },
  ]);
}
