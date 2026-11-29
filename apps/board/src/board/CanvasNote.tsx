import { RegistryContext } from "@effect/atom-react";
import { useContext, useRef, useState } from "react";

import type { CanvasAddition } from "../domain/additions";
import { changeFileBox } from "../state/boardUi";
import { AdditionBlocks } from "./AdditionBlocks";
import { additionLaneId, agentPlace, type FrameBox, LANE_HEAD, noteBoxKey } from "./layout";
import { useViewScale } from "./Viewport";

/** A `canvas` addition. Its header drags it, and its blocks scroll past its frame's height or max height. */
export function CanvasNote({
  box,
  item,
  boardId,
}: {
  box: FrameBox;
  item: CanvasAddition;
  boardId: string;
}) {
  const registry = useContext(RegistryContext);
  const scale = useViewScale();
  const press = useRef<{ x: number; y: number } | null>(null);
  const [offset, setOffset] = useState({ dx: 0, dy: 0 });
  const { height, maxHeight } = item.frame ?? {};
  const end = () => {
    press.current = null;
    if (offset.dx === 0 && offset.dy === 0) return;
    const place = {
      x: Math.max(0, Math.round(box.x + offset.dx)),
      y: Math.max(0, Math.round(box.y + offset.dy)),
      from: agentPlace(item.frame),
    };
    void changeFileBox(registry, boardId, noteBoxKey(item.id), place, () => place);
    setOffset({ dx: 0, dy: 0 });
  };
  return (
    <section
      aria-label={`${item.title} lane`}
      data-testid="lane"
      data-lane={additionLaneId(item.id)}
      className="absolute flex flex-col rounded-xl border border-dashed border-line bg-bg"
      style={{
        left: box.x + offset.dx,
        top: box.y + offset.dy,
        width: box.width,
        height,
        maxHeight,
        minHeight: height === undefined && maxHeight === undefined ? box.height : undefined,
      }}
    >
      <header
        className="flex shrink-0 cursor-grab touch-none items-center gap-1.5 px-3 select-none"
        style={{ height: LANE_HEAD }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          press.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          const from = press.current;
          if (from === null) return;
          setOffset({ dx: (event.clientX - from.x) / scale, dy: (event.clientY - from.y) / scale });
        }}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <span className="min-w-0 truncate rounded-md bg-zinc-800 px-2 text-[11px] leading-5 font-semibold text-white">
          {item.title}
        </span>
      </header>
      <div
        data-testid="addition-card"
        data-scroll
        onPointerDown={(event) => event.stopPropagation()}
        className="min-h-0 overflow-y-auto px-3 pb-3 text-[12px]"
      >
        <AdditionBlocks item={item} />
      </div>
    </section>
  );
}
