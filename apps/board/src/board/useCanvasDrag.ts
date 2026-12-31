import { type PointerEvent, type RefObject, useLayoutEffect, useRef } from "react";

import { useCanvasCamera } from "./camera";
import type { Size } from "./viewport";

/** How far a drag went, in canvas px. */
export interface DragOffset {
  readonly dx: number;
  readonly dy: number;
}

interface Pointer {
  readonly clientX: number;
  readonly clientY: number;
}

interface DragOptions {
  readonly target: RefObject<HTMLElement | null>;
  /** Screen px the pointer travels before a press becomes a drag. */
  readonly threshold: number;
  readonly limit?: (offset: DragOffset) => DragOffset;
  /** Adds what moved under the pointer, such as a lane that scrolled. It runs every frame of a drag, even while the pointer rests. */
  readonly travel?: (pointer: Pointer, elapsedMs: number) => DragOffset;
  /** Sizes the target instead of moving it. */
  readonly resize?: (offset: DragOffset) => Size;
  /** Runs once, before the target's own place comes back. `release` is null when the browser cancelled the drag. */
  readonly onEnd: (offset: DragOffset, release: Pointer | null) => void;
}

interface Drag {
  readonly start: Pointer;
  pointer: Pointer;
  live: boolean;
  frame: number | null;
  drawnAt: number;
  restore: () => void;
}

const SIZE_STYLES = ["width", "height", "minHeight", "maxHeight"] as const;

/** React skips a style it thinks is unchanged, so a resize puts back exactly what React wrote. */
function freeSize(target: HTMLElement) {
  const saved = SIZE_STYLES.map((name) => [name, target.style[name]] as const);
  target.style.minHeight = "";
  target.style.maxHeight = "none";
  return () => {
    for (const [name, value] of saved) target.style[name] = value;
  };
}

/**
 * Drags or resizes a card on the canvas without rendering it. It writes the CSS `translate`
 * property, which adds to the place React gives the card, and marks the card `data-dragging`.
 */
export function useCanvasDrag(options: DragOptions) {
  const camera = useCanvasCamera();
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const drag = useRef<Drag | null>(null);

  const offsetOf = (active: Drag, elapsedMs: number): DragOffset => {
    const { limit, travel } = latest.current;
    const { k } = camera.view();
    const moved = travel?.(active.pointer, elapsedMs) ?? { dx: 0, dy: 0 };
    const offset = {
      dx: (active.pointer.clientX - active.start.clientX) / k + moved.dx,
      dy: (active.pointer.clientY - active.start.clientY) / k + moved.dy,
    };
    return limit?.(offset) ?? offset;
  };

  const draw = (active: Drag, now: number) => {
    active.frame = null;
    const { target, resize, travel } = latest.current;
    const element = target.current;
    if (element === null) return;
    const offset = offsetOf(active, now - active.drawnAt);
    active.drawnAt = now;
    if (resize === undefined) {
      element.style.translate = `${offset.dx}px ${offset.dy}px`;
    } else {
      const { width, height } = resize(offset);
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
    }
    if (travel !== undefined) request(active);
  };
  const request = (active: Drag) => {
    active.frame ??= requestAnimationFrame((now) => draw(active, now));
  };

  const stop = () => {
    const active = drag.current;
    drag.current = null;
    if (active?.frame != null) cancelAnimationFrame(active.frame);
    return active;
  };
  useLayoutEffect(
    () => () => {
      const frame = drag.current?.frame;
      if (frame != null) cancelAnimationFrame(frame);
      drag.current = null;
    },
    [],
  );

  const end = (release: Pointer | null) => {
    const active = stop();
    const element = latest.current.target.current;
    if (active?.live !== true || element === null) return;
    if (release !== null) active.pointer = release;
    const offset = offsetOf(active, 0);
    active.restore();
    latest.current.onEnd(offset, release);
    element.style.translate = "";
    element.removeAttribute("data-dragging");
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const start = { clientX: event.clientX, clientY: event.clientY };
      drag.current = {
        start,
        pointer: start,
        live: false,
        frame: null,
        drawnAt: 0,
        restore: () => undefined,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const active = drag.current;
      const { target, threshold, resize } = latest.current;
      const element = target.current;
      if (active === null || element === null) return;
      const { clientX, clientY } = event;
      active.pointer = { clientX, clientY };
      if (!active.live) {
        const { start } = active;
        if (Math.hypot(clientX - start.clientX, clientY - start.clientY) < threshold) return;
        active.live = true;
        active.drawnAt = performance.now();
        if (resize !== undefined) active.restore = freeSize(element);
        element.setAttribute("data-dragging", "");
      }
      request(active);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) =>
      end({ clientX: event.clientX, clientY: event.clientY }),
    onPointerCancel: () => end(null),
  };
}
