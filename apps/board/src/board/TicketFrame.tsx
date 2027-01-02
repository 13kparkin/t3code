import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { memo, type MouseEvent, useRef } from "react";

import { cardFile, dropOnComposer } from "../chat/cardAttachment";
import {
  missingPlan,
  missingSources,
  STAGE_LABEL,
  STAGE_TAGS,
  type Ticket,
} from "../domain/ticket";
import { useTicketNotes } from "../state/prStatus";
import type { Artifact } from "../store/artifacts";
import { CardLine } from "./CardLine";
import { edgeScrollStep, type LaneId } from "./layout";
import { useCanvasDrag } from "./useCanvasDrag";

const DRAG_THRESHOLD_PX = 4;
const EDGE_TICK_MS = 80;

/** What a card can do. One object for every card, so its identity never makes a card render. */
export interface TicketActions {
  readonly open: (key: string) => void;
  readonly menu: (event: MouseEvent, key: string) => void;
  /** Keeps a drag among its lane's frames, wherever they are by now. */
  readonly clamp: (lane: Exclude<LaneId, "for_you">, key: string, dy: number) => number;
  readonly drop: (lane: Exclude<LaneId, "for_you">, key: string, dy: number) => void;
}

/**
 * A ticket on its lane as two lines. The whole card drags; a press that did not drag opens the
 * ticket. Its props keep their identity, so it renders only when something it draws changed.
 */
export const TicketFrame = memo(function TicketFrame({
  project,
  ticket,
  lane,
  x,
  y,
  width,
  height,
  statusWord,
  statusTone,
  waiting,
  agentLine,
  evidence,
  evidenceListed,
  selected,
  actions,
}: {
  project: EnvironmentProject;
  ticket: Ticket;
  lane: Exclude<LaneId, "for_you">;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Null when no agent has worked on the ticket. */
  statusWord: string | null;
  statusTone: string;
  /** The unmerged tickets this one waits on, or an empty string. */
  waiting: string;
  agentLine: string;
  /** The ticket's own files. */
  evidence: ReadonlyArray<Artifact> | undefined;
  /** False until the board's first listing has answered. */
  evidenceListed: boolean;
  selected: boolean;
  actions: TicketActions;
}) {
  const { key } = ticket;
  const card = useRef<HTMLButtonElement | null>(null);
  const dragged = useRef(false);
  const notes = useTicketNotes(project, evidence, evidenceListed);
  const scroll = useRef<{ lane: HTMLElement; start: number; carry: number } | null>(null);
  const drag = useCanvasDrag({
    target: card,
    threshold: DRAG_THRESHOLD_PX,
    limit: ({ dy }) => ({ dx: 0, dy: actions.clamp(lane, key, dy) }),
    // A card held near its lane's edge scrolls the lane, and the card stays under the pointer.
    travel: ({ clientY }, elapsedMs) => {
      const active = scroll.current;
      if (active === null) return { dx: 0, dy: 0 };
      const box = active.lane.getBoundingClientRect();
      const step =
        (edgeScrollStep(clientY, box.top, box.bottom) * elapsedMs) / EDGE_TICK_MS + active.carry;
      const whole = Math.trunc(step);
      active.carry = step - whole;
      if (whole !== 0) active.lane.scrollTop += whole;
      return { dx: 0, dy: active.lane.scrollTop - active.start };
    },
    onEnd: ({ dy }, release) => {
      dragged.current = true;
      if (release === null || !dropOnComposer(release.clientX, release.clientY, cardFile(ticket))) {
        actions.drop(lane, key, dy);
      }
    },
  });
  const tag = STAGE_TAGS[ticket.stage];

  return (
    <button
      ref={card}
      type="button"
      data-testid="ticket-frame"
      data-ticket={key}
      data-stage={ticket.stage}
      aria-label={`${key} ${ticket.title}`}
      aria-pressed={selected}
      className={`absolute flex cursor-grab touch-none flex-col justify-center gap-1 rounded-lg border bg-panel px-2.5 text-left shadow-panel select-none [content-visibility:auto] hover:bg-hover data-dragging:z-10 data-dragging:opacity-95 data-dragging:will-change-[translate] ${selected ? "border-focus" : "border-line"}`}
      style={{ left: x, top: y, width, height }}
      {...drag}
      // The card drags on its own, so a press here never pans the canvas.
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        dragged.current = false;
        const box = event.currentTarget.closest<HTMLElement>("[data-lane-scroll]");
        scroll.current = box === null ? null : { lane: box, start: box.scrollTop, carry: 0 };
        drag.onPointerDown(event);
      }}
      onContextMenu={(event) => actions.menu(event, key)}
      onClick={() => {
        if (!dragged.current) actions.open(key);
        dragged.current = false;
      }}
    >
      <CardLine
        tag={key}
        title={ticket.title}
        status={statusWord === null ? null : { word: statusWord, tone: statusTone }}
        detail={
          <>
            <span
              data-testid="stage-tag"
              className={`mr-1.5 rounded bg-hover px-1 text-[10px] leading-4 ${tag.tone}`}
            >
              {STAGE_LABEL[ticket.stage]}
            </span>
            {waiting !== "" && (
              <span data-testid="waiting-tag" className="text-amber-300">
                {`Waiting on ${waiting} · `}
              </span>
            )}
            {missingPlan(ticket) && <span className="text-amber-300">No plan · </span>}
            {missingSources(ticket, notes) && (
              <span data-testid="no-sources" className="text-amber-300">
                No sources ·{" "}
              </span>
            )}
            {agentLine}
          </>
        }
      />
    </button>
  );
});
