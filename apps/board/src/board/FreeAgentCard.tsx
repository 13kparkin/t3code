import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { MoreHorizontal } from "lucide-react";
import { memo, type MouseEvent, useRef } from "react";

import { agentFile, dropOnComposer } from "../chat/cardAttachment";
import { Conversation } from "../chat/Conversation";
import type { FreeAgent } from "../domain/board";
import { useEnvironmentThread } from "../state/threads";
import { useCanvasDrag } from "./useCanvasDrag";

export const FREE_CARD = { width: 320, height: 380 } as const;
const DRAG_THRESHOLD_PX = 4;
const AGENT_CHAT = { kind: "agent" } as const;

/** An agent the user started on the canvas and talks to here, not through the orchestrator. Its header drags it. */
export const FreeAgentCard = memo(function FreeAgentCard({
  project,
  agent,
  status,
  place,
  onMove,
  onMenu,
}: {
  project: EnvironmentProject;
  agent: FreeAgent;
  /** From the thread's row in the engine's shell. */
  status: string;
  place: (at: { x: number; y: number }) => { x: number; y: number };
  onMove: (agent: FreeAgent) => void;
  onMenu: (event: MouseEvent, threadId: string) => void;
}) {
  const threadId = ThreadId.make(agent.threadId);
  const projection = Option.getOrNull(useEnvironmentThread(project.environmentId, threadId).data);
  const card = useRef<HTMLElement | null>(null);
  const at = place(agent);
  const openMenu = (event: MouseEvent) => onMenu(event, agent.threadId);
  const drag = useCanvasDrag({
    target: card,
    threshold: DRAG_THRESHOLD_PX,
    onEnd: ({ dx, dy }, release) => {
      if (release !== null && dropOnComposer(release.clientX, release.clientY, agentFile(agent))) {
        return;
      }
      onMove({ threadId: agent.threadId, x: at.x + dx, y: at.y + dy });
    },
  });

  return (
    <section
      ref={card}
      aria-label="Agent card"
      data-testid="free-agent"
      data-thread={agent.threadId}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={openMenu}
      className="absolute flex flex-col rounded-xl border border-line bg-panel shadow-panel data-dragging:z-10 data-dragging:will-change-[translate]"
      style={{
        left: at.x,
        top: at.y,
        width: FREE_CARD.width,
        maxHeight: FREE_CARD.height,
      }}
    >
      <header
        className="flex h-9 shrink-0 cursor-grab touch-none items-center gap-2 border-b border-line px-3 select-none"
        {...drag}
      >
        <h3 className="min-w-0 flex-1 truncate font-semibold">
          {projection?.thread.title ?? "Agent"}
        </h3>
        <span data-testid="card-status" className="shrink-0 text-[11px] text-muted">
          {status}
        </span>
        <button
          type="button"
          aria-label="Agent card actions"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={openMenu}
          className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
        >
          <MoreHorizontal className="size-3.5" aria-hidden />
        </button>
      </header>
      <div data-scroll className="flex min-h-0 flex-auto flex-col">
        <Conversation project={project} chat={AGENT_CHAT} threadId={threadId} />
      </div>
    </section>
  );
});
