import { createContext, useContext } from "react";

import { INITIAL_VIEW, type View } from "./viewport";

const GRID_SPACING = 22;
const SETTLE_MS = 120;

interface Parts {
  readonly surface: HTMLElement;
  readonly grid: HTMLElement;
  readonly layer: HTMLElement;
}

/** The canvas's pan and zoom, kept outside React so a gesture writes one style per frame and renders nothing. */
export function createCanvasCamera() {
  let view: View = INITIAL_VIEW;
  let parts: Parts | null = null;
  let frame: number | null = null;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let drawnTile = 0;
  const listeners = new Set<() => void>();

  const write = () => {
    frame = null;
    if (parts === null) return;
    const { grid, layer } = parts;
    const tile = GRID_SPACING * view.k;
    layer.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    if (tile !== drawnTile) {
      drawnTile = tile;
      grid.style.inset = `${-tile}px`;
      grid.style.backgroundSize = `${tile}px ${tile}px`;
    }
    grid.style.transform = `translate(${view.x % tile}px, ${view.y % tile}px)`;
    for (const listener of listeners) listener();
  };

  /** Drops the moving layer, which redraws its text sharp. */
  const settle = () => {
    clearTimeout(settling);
    parts?.surface.removeAttribute("data-moving");
  };

  return {
    view: () => view,
    /** Shows `next` in the next frame. */
    move: (next: View) => {
      view = next;
      if (parts === null) return;
      frame ??= requestAnimationFrame(write);
      parts.surface.setAttribute("data-moving", "");
      clearTimeout(settling);
      // A held pan settles on release, however long the pointer rests.
      settling = setTimeout(() => {
        if (parts?.surface.hasAttribute("data-panning") === false) settle();
      }, SETTLE_MS);
    },
    settle,
    /** The view, after writing any move still waiting for its frame. Call it before reading page boxes. */
    measure: (): View => {
      if (frame !== null) {
        cancelAnimationFrame(frame);
        write();
      }
      return view;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    attach: (next: Parts) => {
      parts = next;
      drawnTile = 0;
      write();
      return () => {
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        clearTimeout(settling);
        parts = null;
      };
    },
  };
}
export type CanvasCamera = ReturnType<typeof createCanvasCamera>;

const CameraContext = createContext<CanvasCamera>(createCanvasCamera());
export const CameraProvider = CameraContext.Provider;

/** The camera of the canvas a card sits on. Its identity never changes, so reading it renders nothing. */
export const useCanvasCamera = () => useContext(CameraContext);
