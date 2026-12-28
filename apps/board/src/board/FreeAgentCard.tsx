import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { MoreHorizontal } from "lucide-react";
import { type MouseEvent, type PointerEvent, useRef, useState } from "react";

import { agentFile, dropOnComposer } from "../chat/cardAttachment";
import { Conversation } from "../chat/Conversation";
import type { FreeAgent } from "../domain/board";
import { useEnvironmentThread } from "../state/threads";
import type { CardStatus } from "./ticketStatus";
import { useViewScale } from "./Viewport";

export const FREE_CARD = { width: 320, height: 380 } as const;
const DRAG_THRESHOLD_PX = 4;

/** An agent the user started on the canvas and talks to here, not through the orchestrator. Its header drags it. */
export function FreeAgentCard({
  project,
  agent,
  status,
  place,
  onMove,
  onMenu,
}: {
  project: EnvironmentProject;
  agent: FreeAgent;
  /** The card's status word, from the thread's row in the engine's shell. */
  status: CardStatus | null;
  place: (at: { x: number; y: number }) => { x: number; y: number };
  onMove: (at: { readonly x: number; readonly y: number }) => void;
  onMenu: (event: MouseEvent) => void;
}) {
  const scale = useViewScale();
  const threadId = ThreadId.make(agent.threadId);
  const projection = Option.getOrNull(useEnvironmentThread(project.environmentId, threadId).data);
  const press = useRef<{ x: number; y: number } | null>(null);
  const [offset, setOffset] = useState<{ dx: number; dy: number } | null>(null);
  // Holds the dropped place until the saved board comes back with it.
  const [placed, setPlaced] = useState<{ x: number; y: number } | null>(null);
  const at = place(placed ?? agent);

  const end = (release: PointerEvent | null) => {
    const attached =
      release !== null &&
      offset !== null &&
      dropOnComposer(release.clientX, release.clientY, agentFile(agent));
    if (offset !== null && !attached) {
      const next = { x: at.x + offset.dx, y: at.y + offset.dy };
      setPlaced(next);
      onMove(next);
    }
    press.current = null;
    setOffset(null);
  };

  return (
    <section
      aria-label="Agent card"
      data-testid="free-agent"
      data-thread={agent.threadId}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={onMenu}
      className={`absolute flex flex-col rounded-xl border border-line bg-panel shadow-panel ${offset === null ? "" : "z-10"}`}
      style={{
        left: at.x,
        top: at.y,
        width: FREE_CARD.width,
        maxHeight: FREE_CARD.height,
        transform: offset === null ? undefined : `translate(${offset.dx}px, ${offset.dy}px)`,
      }}
    >
      <header
        className="flex h-9 shrink-0 cursor-grab touch-none items-center gap-2 border-b border-line px-3 select-none"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          press.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          const start = press.current;
          if (start === null) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (offset === null && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          setOffset({ dx: dx / scale, dy: dy / scale });
        }}
        onPointerUp={end}
        onPointerCancel={() => end(null)}
      >
        <h3 className="min-w-0 flex-1 truncate font-semibold">
          {projection?.thread.title ?? "Agent"}
        </h3>
        <span data-testid="card-status" className="shrink-0 text-[11px] text-muted">
          {status?.word ?? "Connecting"}
        </span>
        <button
          type="button"
          aria-label="Agent card actions"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onMenu}
          className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
        >
          <MoreHorizontal className="size-3.5" aria-hidden />
        </button>
      </header>
      <div data-scroll className="flex min-h-0 flex-auto flex-col">
        <Conversation project={project} chat={{ kind: "agent" }} threadId={threadId} />
      </div>
    </section>
  );
}
