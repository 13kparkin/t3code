import { useSyncExternalStore } from "react";

import type { CanvasCamera } from "./camera";

/** The canvas's zoom percent. It is a leaf, so a zoom step renders only this. */
export function ZoomLabel({ camera }: { camera: CanvasCamera }) {
  const percent = useSyncExternalStore(camera.subscribe, () => Math.round(camera.view().k * 100));
  return (
    <div
      data-testid="zoom-label"
      className="border-y border-line py-[3px] text-center text-[10px] text-faint"
    >
      {percent}%
    </div>
  );
}
