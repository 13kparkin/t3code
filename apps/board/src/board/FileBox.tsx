import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { type ReactNode, useContext, useRef } from "react";

import { changeFileBox, fileBoxesAtom } from "./boardUi";
import type { FileBox as Box } from "../store/localState";
import {
  ARTIFACT_GAP,
  ARTIFACT_HEIGHT,
  clamp,
  LANE_HEAD,
  LANE_MAX_HEIGHT,
  LANE_WIDTH,
} from "./layout";
import { type DragOffset, useCanvasDrag } from "./useCanvasDrag";

const MIN = { width: 216, height: 120 };
const MAX = { width: 4 * LANE_WIDTH, height: LANE_MAX_HEIGHT };

/**
 * One box of file cards on the canvas: the Artifacts area, or a files section opened from it. The
 * header drags it, the corner resizes it, and the grid's columns follow its width. Its place and
 * size are kept per board under `boxKey`. In the top row (`place: "row"`) it takes the orchestrator
 * card's height until resized. A free box sits at the same origin, offset by its saved place.
 */
export function FileBox({
  boardId,
  boxKey,
  place,
  fallback,
  title,
  label,
  actions,
  children,
}: {
  boardId: string;
  boxKey: string;
  place: "row" | "free";
  fallback: Box;
  title: ReactNode;
  /** The box's accessible name. A files section is named by its key. */
  label?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const registry = useContext(RegistryContext);
  const boxes = useAtomValue(fileBoxesAtom)[boardId] ?? {};
  const saved = boxes[boxKey];
  const ref = useRef<HTMLElement>(null);
  const box = saved ?? fallback;
  const save = (next: Partial<Box>) =>
    void changeFileBox(registry, boardId, boxKey, fallback, (now) => ({
      ...box,
      ...next,
      z: now.z ?? 0,
    }));
  const move = useCanvasDrag({
    target: ref,
    threshold: 0,
    onEnd: ({ dx, dy }) => save({ x: Math.round(box.x + dx), y: Math.round(box.y + dy) }),
  });
  // Only a resize fixes the size, so a moved area keeps following the card's height.
  const pressed = useRef({ width: LANE_WIDTH, height: MIN.height });
  const sized = ({ dx, dy }: DragOffset) => ({
    width: clamp(pressed.current.width + dx, MIN.width, MAX.width),
    height: clamp(pressed.current.height + dy, MIN.height, MAX.height),
  });
  const resize = useCanvasDrag({
    target: ref,
    threshold: 0,
    resize: sized,
    onEnd: (offset) => save(sized(offset)),
  });
  const z = saved?.z ?? 0;
  const raise = () => {
    const others = Object.entries(boxes).flatMap(([key, other]) =>
      key === boxKey ? [] : [other.z ?? 0],
    );
    if (!others.some((other) => other >= z)) return;
    const top = Math.max(...others) + 1;
    void changeFileBox(registry, boardId, boxKey, fallback, (now) => ({ ...now, z: top }));
  };
  return (
    <section
      ref={ref}
      aria-label={label ?? `Files ${boxKey}`}
      data-testid="file-box"
      data-box={boxKey}
      onPointerDown={(event) => {
        event.stopPropagation();
        raise();
      }}
      className={`rounded-xl border border-dashed border-line data-dragging:will-change-[translate] ${place === "row" ? "relative shrink-0 self-stretch" : "absolute top-0 left-0 bg-bg"}`}
      style={{
        // Above the lanes, which have no z-index, and in the order the user last pressed the boxes.
        zIndex: 5 + z,
        transform: `translate(${box.x}px, ${box.y}px)`,
        width: box.width ?? LANE_WIDTH,
        height: box.height,
      }}
    >
      {/* Out of flow, so the card's height, not this grid, sets the row's height. */}
      <div className="absolute inset-0 flex flex-col">
        <header
          tabIndex={-1}
          className="flex shrink-0 cursor-grab touch-none items-center gap-1.5 px-3 select-none"
          style={{ height: LANE_HEAD }}
          {...move}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">{title}</div>
          {actions}
        </header>
        <ul
          data-scroll
          className="grid min-h-0 content-start overflow-y-auto px-3 pb-3 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={{
            gap: ARTIFACT_GAP,
            gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
            gridAutoRows: ARTIFACT_HEIGHT,
          }}
        >
          {children}
        </ul>
      </div>
      <div
        role="separator"
        aria-label="Resize"
        className="absolute right-0 bottom-0 size-3 cursor-nwse-resize touch-none"
        {...resize}
        onPointerDown={(event) => {
          const drawn = ref.current;
          // offsetWidth and offsetHeight are canvas px, because they ignore the canvas zoom.
          if (drawn !== null) {
            pressed.current = { width: drawn.offsetWidth, height: drawn.offsetHeight };
          }
          resize.onPointerDown(event);
        }}
      />
    </section>
  );
}
