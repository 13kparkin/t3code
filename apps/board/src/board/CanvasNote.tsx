import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { X } from "lucide-react";
import { type PointerEvent, useContext, useRef, useState } from "react";

import type { CanvasAddition } from "../domain/additions";
import { setCardState } from "../state/boardCards";
import { usePrContext } from "../state/prStatus";
import { changeFileBox, revealNoteAtom, setNoteShown } from "./boardUi";
import { AdditionBlocks } from "./AdditionBlocks";
import {
  additionLaneId,
  agentPlace,
  isUserNote,
  LANE_HEAD,
  type NoteBox,
  noteBoxKey,
  placedNote,
} from "./layout";
import { Tooltip } from "../ui/Tooltip";
import { useRevealRef, useViewScale } from "./Viewport";

/** The frame schema's bounds, so a size the user sets is one the orchestrator could write. */
const MIN = { width: 160, height: 60 };
const MAX = { width: 1200, height: 2000 };
type Mode = "move" | "size";
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(value)));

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
  const scale = useViewScale();
  const reveal = useRevealRef();
  const revealing = useAtomValue(revealNoteAtom) === item.id;
  const section = useRef<HTMLElement | null>(null);
  const press = useRef<{ mode: Mode; x: number; y: number; height: number } | null>(null);
  const [live, setLive] = useState<{ mode: Mode; dx: number; dy: number; height: number } | null>(
    null,
  );
  const [hideError, setHideError] = useState<string | null>(null);
  const user = isUserNote(item.id);
  const moving = live?.mode === "move";
  const width =
    live?.mode === "size" ? clamp(box.width + live.dx, MIN.width, MAX.width) : box.width;
  const fixed =
    live?.mode === "size" ? clamp(live.height + live.dy, MIN.height, MAX.height) : box.fixedHeight;
  const start = (mode: Mode) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    // The drawn height, in canvas px because offsetHeight ignores the canvas zoom's transform.
    const height = box.fixedHeight ?? section.current?.offsetHeight ?? box.height;
    press.current = { mode, x: event.clientX, y: event.clientY, height };
  };
  const drag = (event: PointerEvent<HTMLElement>) => {
    const from = press.current;
    if (from === null) return;
    const dx = (event.clientX - from.x) / scale;
    const dy = (event.clientY - from.y) / scale;
    setLive({ mode: from.mode, dx, dy, height: from.height });
  };
  const end = () => {
    press.current = null;
    setLive(null);
    if (live === null) return;
    const from = agentPlace(item.frame);
    const next =
      live.mode === "size"
        ? { x: box.x, y: box.y, width, height: fixed ?? box.height, from }
        : {
            x: Math.max(0, Math.round(box.x + live.dx)),
            y: Math.max(0, Math.round(box.y + live.dy)),
            from,
          };
    void changeFileBox(registry, boardId, noteBoxKey(item.id), next, (now) =>
      placedNote(now, next),
    );
  };
  const close = () => {
    if (user) {
      const [path] = item.blocks.flatMap((block) => (block.type === "file" ? [block.path] : []));
      if (path !== undefined) void setNoteShown(registry, boardId, path, false);
      return;
    }
    void setCardState(registry, project, folder, additionLaneId(item.id), "archived").then(
      setHideError,
    );
  };
  const handlers = { onPointerMove: drag, onPointerUp: end, onPointerCancel: end };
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
      className="absolute flex flex-col rounded-xl border border-dashed border-line bg-bg"
      style={{
        left: box.x + (moving ? live.dx : 0),
        top: box.y + (moving ? live.dy : 0),
        width,
        height: fixed,
        maxHeight: fixed === undefined ? box.maxHeight : undefined,
        minHeight: fixed === undefined && box.maxHeight === undefined ? box.height : undefined,
      }}
    >
      <header
        className="flex shrink-0 cursor-grab touch-none items-center gap-1.5 px-3 select-none"
        style={{ height: LANE_HEAD }}
        onPointerDown={start("move")}
        {...handlers}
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
        onPointerDown={start("size")}
        {...handlers}
      />
    </section>
  );
}
