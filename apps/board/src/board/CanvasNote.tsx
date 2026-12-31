import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { X } from "lucide-react";
import { useContext, useRef, useState } from "react";

import { type CanvasAddition, NOTE_SIZE } from "../domain/additions";
import { setCardState } from "../state/boardCards";
import { usePrContext } from "../state/prStatus";
import { changeFileBox, revealNoteAtom, setNoteShown } from "./boardUi";
import { AdditionBlocks } from "./AdditionBlocks";
import {
  additionLaneId,
  agentPlace,
  clamp,
  userNotePath,
  LANE_HEAD,
  type NoteBox,
  noteBoxKey,
  placedNote,
} from "./layout";
import { Tooltip } from "../ui/Tooltip";
import { type DragOffset, useCanvasDrag } from "./useCanvasDrag";
import { useRevealRef } from "./Viewport";

/**
 * A `canvas` addition, or a board file the user pinned. Its header drags it, its corner resizes it,
 * and its blocks scroll past its height or max height. Its × takes a pin off or hides the AI's note.
 */
export function CanvasNote({
  box,
  item,
  boardId,
}: {
  box: NoteBox;
  item: CanvasAddition;
  boardId: string;
}) {
  const registry = useContext(RegistryContext);
  const { project, folder } = usePrContext();
  const reveal = useRevealRef();
  const revealing = useAtomValue(revealNoteAtom) === item.id;
  const section = useRef<HTMLElement | null>(null);
  const [hideError, setHideError] = useState<string | null>(null);
  const pinned = userNotePath(item.id);
  const user = pinned !== null;
  const { width, fixedHeight } = box;
  const save = (place: { x: number; y: number; width?: number; height?: number }) => {
    const next = { ...place, from: agentPlace(item.frame) };
    void changeFileBox(registry, boardId, noteBoxKey(item.id), next, (now) =>
      placedNote(now, next),
    );
  };
  const move = useCanvasDrag({
    target: section,
    threshold: 0,
    onEnd: ({ dx, dy }) =>
      save({
        x: Math.max(0, Math.round(box.x + dx)),
        y: Math.max(0, Math.round(box.y + dy)),
      }),
  });
  // The drawn height when the resize began, in canvas px because offsetHeight ignores the canvas zoom.
  const pressedHeight = useRef(box.height);
  const sized = ({ dx, dy }: DragOffset) => ({
    width: clamp(width + dx, NOTE_SIZE.min.width, NOTE_SIZE.max.width),
    height: clamp(pressedHeight.current + dy, NOTE_SIZE.min.height, NOTE_SIZE.max.height),
  });
  const resize = useCanvasDrag({
    target: section,
    threshold: 0,
    resize: sized,
    onEnd: (offset) => save({ x: box.x, y: box.y, ...sized(offset) }),
  });
  const close = () => {
    if (pinned !== null) {
      void setNoteShown(registry, boardId, pinned, false);
      return;
    }
    void setCardState(registry, project, folder, additionLaneId(item.id), "archived").then(
      setHideError,
    );
  };
  return (
    <section
      ref={(element) => {
        section.current = element;
        if (element === null || !revealing) return;
        reveal(element);
        registry.set(revealNoteAtom, null);
      }}
      aria-label={`${item.title} lane`}
      data-testid="lane"
      data-lane={additionLaneId(item.id)}
      className="absolute flex flex-col rounded-xl border border-dashed border-line bg-bg data-dragging:will-change-[translate]"
      style={{
        left: box.x,
        top: box.y,
        width,
        height: fixedHeight,
        maxHeight: fixedHeight === undefined ? box.maxHeight : undefined,
        minHeight:
          fixedHeight === undefined && box.maxHeight === undefined ? box.height : undefined,
      }}
    >
      <header
        className="flex shrink-0 cursor-grab touch-none items-center gap-1.5 px-3 select-none"
        style={{ height: LANE_HEAD }}
        {...move}
        onPointerDown={(event) => {
          event.stopPropagation();
          move.onPointerDown(event);
        }}
      >
        <span className="min-w-0 truncate rounded-md bg-zinc-800 px-2 text-[11px] leading-5 font-semibold text-white">
          {item.title}
        </span>
        <span className="ml-auto shrink-0">
          <Tooltip text={user ? "Remove from board" : "Hide"} side="bottom" align="end">
            <button
              type="button"
              aria-label={user ? "Remove from board" : "Hide"}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={close}
              className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </Tooltip>
        </span>
      </header>
      {hideError !== null && (
        <p role="alert" className="px-3 text-[11px] break-words text-red-400">
          {hideError}
        </p>
      )}
      <div
        data-testid="addition-card"
        data-scroll
        onPointerDown={(event) => event.stopPropagation()}
        className="min-h-0 overflow-y-auto px-3 pb-3 text-[12px]"
      >
        <AdditionBlocks item={item} />
      </div>
      <div
        role="separator"
        aria-label="Resize"
        className="absolute right-0 bottom-0 size-3 cursor-nwse-resize touch-none"
        {...resize}
        onPointerDown={(event) => {
          event.stopPropagation();
          pressedHeight.current = fixedHeight ?? section.current?.offsetHeight ?? box.height;
          resize.onPointerDown(event);
        }}
      />
    </section>
  );
}
