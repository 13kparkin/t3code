import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Pin, PinOff } from "lucide-react";
import { useContext } from "react";

import { useArtifacts } from "../artifacts/ArtifactsContext";
import { fileBoxesAtom, setNoteShown } from "../board/boardUi";
import { noteBoxKey, notePathOf, userNoteId } from "../board/layout";
import { Tooltip } from "../ui/Tooltip";
import { actionClass } from "./fileActions";

/** Pins a `.md` file of this board to the canvas as a note, or takes it off. Other files get no button. */
export function ShowOnBoard({ absolutePath }: { absolutePath: string }) {
  const registry = useContext(RegistryContext);
  const { boardId, boardDir } = useArtifacts();
  const boxes = useAtomValue(fileBoxesAtom)[boardId];
  const path = notePathOf(boardDir, absolutePath);
  if (path === null) return null;
  const shown = boxes?.[noteBoxKey(userNoteId(path))]?.open === true;
  const label = shown ? "Remove from board" : "Show on board";
  const Icon = shown ? PinOff : Pin;
  return (
    <Tooltip text={label} side="bottom" align="end">
      <button
        type="button"
        aria-label={label}
        onClick={() => void setNoteShown(registry, boardId, path, !shown)}
        className={actionClass}
      >
        <Icon className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}
