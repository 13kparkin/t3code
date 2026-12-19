import { type FormEvent, type PointerEvent, useState } from "react";

import { forwardTextToComposer } from "../chat/composerHandoff";
import { type AnnotationRect, formatAnnotationMessage, normalizeDragRect } from "./browserControls";

interface DragStart {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Interactive click/drag overlay over an agent browser stream to send UI feedback to chat. */
export function AnnotationOverlay({
  threadId,
  tabId,
  onDone,
}: {
  threadId: string;
  tabId: string;
  onDone: () => void;
}) {
  const [drag, setDrag] = useState<DragStart | null>(null);
  const [rect, setRect] = useState<AnnotationRect | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const localPoint = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
      width: bounds.width,
      height: bounds.height,
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const start = localPoint(event);
    setDrag(start);
    setRect(normalizeDragRect(start.x, start.y, start.x, start.y, start.width, start.height));
    setError(null);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const current = localPoint(event);
    setRect(normalizeDragRect(drag.x, drag.y, current.x, current.y, drag.width, drag.height));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const end = localPoint(event);
    setRect(normalizeDragRect(drag.x, drag.y, end.x, end.y, drag.width, drag.height));
    setDrag(null);
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (rect === null || note.trim() === "") return;
    const message = formatAnnotationMessage({ rect, note, threadId, tabId });
    if (!forwardTextToComposer(message)) {
      setError("Open the orchestrator chat composer to attach this feedback.");
      return;
    }
    onDone();
  };

  return (
    <div
      data-testid="annotation-overlay"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="absolute inset-0 cursor-crosshair bg-black/20"
    >
      {rect !== null && (
        <div
          style={{
            left: `${rect.x}%`,
            top: `${rect.y}%`,
            width: `${Math.max(rect.width, 1.5)}%`,
            height: `${Math.max(rect.height, 1.5)}%`,
          }}
          className="pointer-events-none absolute rounded border-2 border-focus bg-focus/15"
        />
      )}
      <div className="pointer-events-auto absolute inset-x-2 bottom-2 flex flex-col gap-1.5 rounded-lg border border-line bg-panel p-2 shadow-panel">
        {rect === null ? (
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Click or drag on the page to annotate an element</span>
            <button
              type="button"
              onClick={onDone}
              className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg"
            >
              Cancel
            </button>
          </div>
        ) : (
          <form onSubmit={send} className="flex flex-col gap-1.5">
            {error !== null && <p className="text-[11px] text-red-400">{error}</p>}
            <input
              autoFocus
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Describe what to change here"
              aria-label="Annotation note"
              className="w-full rounded-md border border-line bg-bg px-2 py-1 text-[12px] text-fg outline-none placeholder:text-faint focus:border-focus"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={onDone}
                className="rounded px-2 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-fg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={note.trim() === ""}
                className="rounded bg-focus px-2 py-0.5 text-[11px] font-medium text-bg disabled:opacity-50"
              >
                Send to chat
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
