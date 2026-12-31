import { Minus, Plus, Scan } from "lucide-react";
import {
  createContext,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";

import { CameraProvider, createCanvasCamera } from "./camera";
import { fitToContent, panBy, type Rect, revealDelta, type View, zoomAt } from "./viewport";
import { ZoomLabel } from "./ZoomLabel";

const BUTTON_ZOOM_STEP = 1.2;
const WHEEL_ZOOM_RATE = 0.01;
const REVEAL_MARGIN = 24;
const PAN_THRESHOLD_PX = 3;
const WHEEL_GESTURE_MS = 120;
const WHEEL_GESTURE_PX = 8;

/** The lane around `target` when its cards overflow it, so the wheel scrolls the lane. */
function overflowingLane(target: EventTarget | null): HTMLElement | null {
  const lane = target instanceof Element ? target.closest<HTMLElement>("[data-lane-scroll]") : null;
  return lane !== null && lane.scrollHeight > lane.clientHeight ? lane : null;
}

/** Whether the canvas takes this wheel event, rather than the card or lane under the pointer. */
function movesCanvas(event: WheelEvent, zooms: boolean): boolean {
  if (event.target instanceof Element && event.target.closest("[data-scroll]") !== null) {
    return false;
  }
  const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
  return zooms || !vertical || overflowingLane(event.target) === null;
}

const RevealContext = createContext<(card: HTMLElement | null) => void>(() => undefined);

const zoomButton = "grid h-[30px] w-8 place-items-center text-muted hover:bg-hover hover:text-fg";

/**
 * A ref callback that pans the card it is given into view. A card passes it as its ref while it
 * is the one to show, so it runs once when the card takes the mark and again if the card remounts.
 */
export const useRevealRef = () => useContext(RevealContext);

export function Viewport({
  content,
  onDropFiles,
  onEmptyMenu,
  children,
}: {
  content?: Rect;
  /** Files dropped anywhere on the canvas. */
  onDropFiles?: (files: File[]) => void;
  /** A right-click on empty canvas, with the screen point and the canvas point under it. */
  onEmptyMenu?: (screen: { x: number; y: number }, canvas: { x: number; y: number }) => void;
  children?: ReactNode;
}) {
  const [camera] = useState(createCanvasCamera);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ startX: number; startY: number; origin: View } | null>(null);

  const reveal = useCallback(
    (card: HTMLElement | null) => {
      const surface = surfaceRef.current;
      if (card === null || surface === null) return;
      const view = camera.measure();
      const scroller = overflowingLane(card);
      if (scroller !== null) {
        // Bring the card into its lane's scroll box first; the rects are screen px, scrollTop is not.
        const box = scroller.getBoundingClientRect();
        const rect = card.getBoundingClientRect();
        const scale = box.height / scroller.offsetHeight || 1;
        if (rect.top < box.top) scroller.scrollTop -= (box.top - rect.top) / scale;
        else if (rect.bottom > box.bottom) {
          scroller.scrollTop += Math.min(rect.top - box.top, rect.bottom - box.bottom) / scale;
        }
      }
      const { dx, dy } = revealDelta(
        card.getBoundingClientRect(),
        surface.getBoundingClientRect(),
        REVEAL_MARGIN,
      );
      if (dx !== 0 || dy !== 0) camera.move(panBy(view, dx, dy));
    },
    [camera],
  );

  // React registers wheel listeners as passive, which forbids preventDefault.
  const attachSurface = useCallback(
    (surface: HTMLDivElement) => {
      const [grid, layer] = [gridRef.current, layerRef.current];
      if (grid === null || layer === null) return;
      surfaceRef.current = surface;
      const detach = camera.attach({ surface, grid, layer });
      // One gesture keeps its first event's target, so a lane that slides under the pointer does not take it over.
      let gesture: { at: number; x: number; y: number; zooms: boolean; ours: boolean } | null =
        null;
      const onWheel = (event: WheelEvent) => {
        const zooms = event.ctrlKey || event.metaKey;
        const { clientX: x, clientY: y, timeStamp: at } = event;
        const goesOn =
          gesture !== null &&
          at - gesture.at <= WHEEL_GESTURE_MS &&
          Math.hypot(x - gesture.x, y - gesture.y) <= WHEEL_GESTURE_PX &&
          gesture.zooms === zooms;
        gesture =
          goesOn && gesture !== null
            ? { ...gesture, at }
            : { at, x, y, zooms, ours: movesCanvas(event, zooms) };
        if (!gesture.ours) return;
        event.preventDefault();
        const view = camera.view();
        if (!zooms) return camera.move(panBy(view, -event.deltaX, -event.deltaY));
        const rect = surface.getBoundingClientRect();
        camera.move(
          zoomAt(
            view,
            view.k * Math.exp(-event.deltaY * WHEEL_ZOOM_RATE),
            x - rect.left,
            y - rect.top,
          ),
        );
      };
      surface.addEventListener("wheel", onWheel, { passive: false });
      return () => {
        surface.removeEventListener("wheel", onWheel);
        detach();
        surfaceRef.current = null;
      };
    },
    [camera],
  );

  const zoomAroundCenter = (factor: number) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return;
    const view = camera.view();
    camera.move(zoomAt(view, view.k * factor, rect.width / 2, rect.height / 2));
  };

  const fit = () => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (rect) camera.move(fitToContent(content ?? null, rect));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { startX: event.clientX, startY: event.clientY, origin: camera.view() };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active) return;
    const surface = event.currentTarget;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    if (!surface.hasAttribute("data-panning")) {
      if (Math.hypot(dx, dy) < PAN_THRESHOLD_PX) return;
      surface.setAttribute("data-panning", "");
      window.getSelection()?.removeAllRanges();
    }
    camera.move(panBy(active.origin, dx, dy));
  };

  const endPan = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (!event.currentTarget.hasAttribute("data-panning")) return;
    event.currentTarget.removeAttribute("data-panning");
    camera.settle();
  };

  return (
    <div className="relative h-full overflow-hidden">
      <div
        ref={attachSurface}
        data-testid="board-canvas"
        className="group/canvas absolute inset-0 cursor-grab touch-none data-panning:cursor-grabbing data-panning:select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onDragOver={(event) => {
          if (onDropFiles !== undefined && event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
          }
        }}
        onContextMenu={(event) => {
          const surface = surfaceRef.current;
          if (onEmptyMenu === undefined || surface === null) return;
          if (event.target !== surface && event.target !== layerRef.current) return;
          event.preventDefault();
          const view = camera.view();
          const rect = surface.getBoundingClientRect();
          onEmptyMenu(
            { x: event.clientX, y: event.clientY },
            {
              x: (event.clientX - rect.left - view.x) / view.k,
              y: (event.clientY - rect.top - view.y) / view.k,
            },
          );
        }}
        onDrop={(event) => {
          if (onDropFiles === undefined || event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          onDropFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {/* The camera places the grid and the layer, so neither has a style here. */}
        <div
          ref={gridRef}
          aria-hidden
          className="pointer-events-none absolute bg-[radial-gradient(circle,var(--color-dot)_1.3px,transparent_1.5px)] group-data-moving/canvas:will-change-transform"
        />
        <div
          ref={layerRef}
          className="absolute top-0 left-0 origin-top-left group-data-moving/canvas:will-change-transform"
        >
          <CameraProvider value={camera}>
            <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
          </CameraProvider>
        </div>
      </div>
      <div className="absolute top-3.5 right-3.5 flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-panel">
        <button
          type="button"
          aria-label="Zoom in"
          className={zoomButton}
          onClick={() => zoomAroundCenter(BUTTON_ZOOM_STEP)}
        >
          <Plus className="size-4" />
        </button>
        <ZoomLabel camera={camera} />
        <button
          type="button"
          aria-label="Zoom out"
          className={zoomButton}
          onClick={() => zoomAroundCenter(1 / BUTTON_ZOOM_STEP)}
        >
          <Minus className="size-4" />
        </button>
        <button type="button" aria-label="Fit to content" className={zoomButton} onClick={fit}>
          <Scan className="size-4" />
        </button>
      </div>
    </div>
  );
}
