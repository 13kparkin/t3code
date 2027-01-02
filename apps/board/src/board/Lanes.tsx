import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { EyeOff } from "lucide-react";
import {
  memo,
  type MouseEvent,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useArtifacts } from "../artifacts/ArtifactsContext";
import { ticketChoiceAtom, type TicketChoice } from "../browser/panel";
import { agentFile, dropOnComposer } from "../chat/cardAttachment";
import type { FreeAgent } from "../domain/board";
import { stageByKey, waitingOn } from "../domain/ticketOverlay";
import type { BoardModel, ThreadAgentView } from "../state/boardModel";
import { freeAgentLabel } from "../state/cardStates";
import { usePrContext } from "../state/prStatus";
import { userStoppedSupervisorsAtom } from "../state/supervisorWatch";
import { laneKey, saveFrameOrder, toggleFolded } from "./boardUi";
import { Tooltip } from "../ui/Tooltip";
import { ago } from "../domain/ago";
import { AdditionBlocks } from "./AdditionBlocks";
import { activeAgentOf, groupAgents, runningFirst } from "./activeAgent";
import { CanvasNote } from "./CanvasNote";
import { CardLine } from "./CardLine";
import {
  ADDITION_KEY,
  agentsKey,
  clampDrag,
  type FrameBox,
  isBuiltInLane,
  type LaneBox,
  type LaneId,
  type Layout,
  LANE_BORDER,
  LANE_HEAD,
  LANE_MAX_HEIGHT,
  laneCardsHeight,
  laneCount,
  reorderByDrag,
  type StageLane,
  CARD_GAP,
  CARD_HEIGHT,
  FRAME_PAD,
} from "./layout";
import { type TicketActions, TicketFrame } from "./TicketFrame";
import { newestAgent, supervisorStepLine, ticketCardStatus, ticketStatus } from "./ticketStatus";

const DRAG_THRESHOLD_PX = 4;

export const Lanes = memo(function Lanes({
  layout,
  model,
  boardId,
  forYouOpen,
  queued,
  forYouLane,
  onChoose,
  onOpenAgent,
  agents,
  doneFree,
  agentRows,
  onCardMenu,
  now,
}: {
  layout: Layout;
  model: BoardModel;
  boardId: string;
  forYouOpen: number;
  queued: boolean;
  forYouLane: ReactNode;
  onChoose: (choice: TicketChoice) => void;
  onOpenAgent: (agentId: string, ticketKey: string | null) => void;
  agents: Readonly<Record<StageLane, ReadonlyArray<ThreadAgentView>>>;
  doneFree: ReadonlyArray<FreeAgent>;
  agentRows: Readonly<Record<StageLane, number>>;
  onCardMenu: (event: MouseEvent, key: string, label: string, ticket: boolean) => void;
  now: number;
}) {
  const registry = useContext(RegistryContext);
  const choice = useAtomValue(ticketChoiceAtom);
  const userStopped = useAtomValue(userStoppedSupervisorsAtom);
  const context = usePrContext();
  const { index, loaded } = useArtifacts();
  const additions = useMemo(
    () => new Map(context.additions.map((item) => [item.id, item])),
    [context.additions],
  );
  const stages = useMemo(
    () => stageByKey(context.tickets.map((view) => view.ticket)),
    [context.tickets],
  );
  const rowPress = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const views = useMemo(
    () =>
      new Map(
        Object.values(model.lanes)
          .flat()
          .map((view) => [view.ticket.key, view]),
      ),
    [model],
  );
  const openTicket = (key: string) => {
    const agents = views.get(key)?.agents ?? [];
    const active = activeAgentOf(agents);
    if (active === undefined) {
      onChoose({ agentId: runningFirst(agents)[0]?.id ?? null, ticketKey: key });
    } else onOpenAgent(active.id, key);
  };
  const latest = useRef({ layout, openTicket, onCardMenu });
  useLayoutEffect(() => {
    latest.current = { layout, openTicket, onCardMenu };
  });
  const [actions] = useState((): TicketActions => {
    const laneOf = (id: Exclude<LaneId, "for_you">) =>
      latest.current.layout.lanes.find((lane) => lane.id === id);
    return {
      open: (key) => latest.current.openTicket(key),
      menu: (event, key) => latest.current.onCardMenu(event, key, key, true),
      clamp: (id, key, dy) => {
        const lane = laneOf(id);
        const frame = lane?.frames.find((entry) => entry.key === key);
        return lane === undefined || frame === undefined ? 0 : clampDrag(lane, frame, dy);
      },
      drop: (id, key, dy) => {
        const lane = laneOf(id);
        if (lane === undefined) return;
        void saveFrameOrder(registry, boardId, id, reorderByDrag(lane, key, dy));
      },
    };
  });

  const renderFrame = (lane: LaneBox, frame: FrameBox) => {
    // Frames sit in the lane's scroll box, so they draw from its corner inside the lane's border.
    const box = {
      ...frame,
      x: frame.x - lane.x - LANE_BORDER,
      y: frame.y - lane.y - LANE_BORDER - LANE_HEAD,
    };
    const added = box.key.startsWith(ADDITION_KEY)
      ? additions.get(box.key.slice(ADDITION_KEY.length))
      : undefined;
    if (added !== undefined && added.place !== "new_lane") {
      return (
        <section
          key={box.key}
          aria-label={added.title}
          data-testid="addition-card"
          className="absolute flex flex-col rounded-lg border border-line bg-panel shadow-panel"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        >
          <header className="flex shrink-0 items-center gap-1.5 px-2.5 pt-1.5">
            <h4 className="min-w-0 flex-1 truncate text-[12px] font-semibold">{added.title}</h4>
          </header>
          <div
            data-scroll
            onPointerDown={(event) => event.stopPropagation()}
            className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2 text-[12px]"
          >
            <AdditionBlocks item={added} />
          </div>
        </section>
      );
    }
    if (isBuiltInLane(lane.id) && box.key === agentsKey(lane.id)) {
      const rows = [
        ...agents[lane.id].map((agent) => ({
          threadId: agent.threadId,
          title: agent.title,
          role: agent.role,
          status: ticketStatus([agent], now),
          detail: `${agent.role} · ${ago(agent.updatedAt)}`,
        })),
        ...(lane.id === "done" ? doneFree : []).map((agent) => ({
          threadId: agent.threadId,
          title: freeAgentLabel(agent.threadId),
          status: null,
          detail: "Started on the canvas",
        })),
      ];
      return (
        <section
          key={box.key}
          aria-label={`${lane.label} agents`}
          data-testid="lane-agents"
          className="absolute rounded-lg border border-line bg-panel shadow-panel"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        >
          <div className="flex flex-col" style={{ gap: CARD_GAP, padding: FRAME_PAD }}>
            {rows.map((row) => (
              <button
                key={row.threadId}
                type="button"
                aria-pressed={row.threadId === choice?.agentId}
                // A press on a row never pans the canvas.
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (event.button === 0)
                    rowPress.current = { x: event.clientX, y: event.clientY, moved: false };
                }}
                onPointerMove={(event) => {
                  const press = rowPress.current;
                  if (press === null || press.moved) return;
                  if (
                    Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD_PX
                  )
                    return;
                  press.moved = true;
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerUp={(event) => {
                  if (rowPress.current?.moved)
                    dropOnComposer(event.clientX, event.clientY, agentFile(row));
                }}
                onPointerCancel={() => {
                  rowPress.current = null;
                }}
                onClick={() => {
                  if (!rowPress.current?.moved) onOpenAgent(row.threadId, null);
                  rowPress.current = null;
                }}
                onContextMenu={(event) => onCardMenu(event, row.threadId, row.title, false)}
                style={{ height: CARD_HEIGHT }}
                className={`flex shrink-0 flex-col justify-center gap-1 rounded-md border bg-bg px-2.5 text-left hover:bg-hover ${row.threadId === choice?.agentId ? "border-focus" : "border-line"}`}
              >
                <CardLine tag={null} title={row.title} status={row.status} detail={row.detail} />
              </button>
            ))}
          </div>
        </section>
      );
    }
    const view = views.get(box.key);
    if (view === undefined || lane.id === "for_you") return null;
    const { ticket, agents: workers, supervisor } = view;
    const status = ticketCardStatus(view, userStopped, now);
    const newest = newestAgent(workers);
    const supAgent = groupAgents(workers).supervisor;
    const closed = ticket.stage === "merged" || ticket.stage === "off_path";
    const agentLine =
      supAgent !== null && supervisor?.status != null
        ? `supervisor · ${supervisorStepLine(supervisor.status)}`
        : newest === undefined
          ? "No agents"
          : `${newest.role} · ${ago(newest.updatedAt, now)}`;
    return (
      <TicketFrame
        key={box.key}
        project={context.project}
        ticket={ticket}
        lane={lane.id}
        x={box.x}
        y={box.y}
        width={box.width}
        height={box.height}
        statusWord={status?.word ?? null}
        statusTone={status?.tone ?? ""}
        waiting={closed ? "" : waitingOn(ticket, stages).join(", ")}
        agentLine={agentLine}
        evidence={index.byTicket.get(box.key)}
        evidenceListed={loaded}
        selected={choice?.ticketKey === box.key}
        actions={actions}
      />
    );
  };

  return (
    <>
      {layout.lanes.map((lane) => (
        <section
          key={lane.id}
          aria-label={`${lane.label} lane`}
          data-testid="lane"
          data-lane={lane.id}
          className="absolute flex flex-col rounded-xl border border-dashed border-line"
          style={{
            left: lane.x,
            top: lane.y,
            width: lane.width,
            // The For-you lane grows with its cards, whose heights the layout only estimates.
            ...(lane.id === "for_you"
              ? { minHeight: lane.height, maxHeight: LANE_MAX_HEIGHT }
              : { height: lane.height }),
          }}
        >
          <header className="flex shrink-0 items-center gap-1.5 px-3" style={{ height: LANE_HEAD }}>
            <span
              className={`min-w-0 truncate rounded-md px-2 text-[11px] leading-5 font-semibold ${lane.tone}`}
            >
              {lane.label}
              {lane.id === "todo" && queued ? " · queued" : ""}
            </span>
            <span className="shrink-0 text-[11px] text-faint">
              {laneCount(lane, views, forYouOpen, agentRows)}
            </span>
            <span className="flex-1" />
            {lane.id === "for_you" && (
              <Tooltip text="Hide lane" side="bottom" align="end">
                <button
                  type="button"
                  aria-label="Hide the For you lane"
                  // A press here is a click, not the start of a pan.
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => void toggleFolded(registry, laneKey(boardId, "for_you"))}
                  className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
                >
                  <EyeOff className="size-3" aria-hidden />
                </button>
              </Tooltip>
            )}
          </header>
          <div
            data-lane-scroll
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {lane.id === "for_you" ? (
              forYouLane
            ) : (
              <div className="relative" style={{ height: laneCardsHeight(lane) }}>
                {lane.frames.map((frame) => renderFrame(lane, frame))}
              </div>
            )}
          </div>
        </section>
      ))}
      {layout.additionLanes.map((box) => {
        const item = additions.get(box.key);
        if (item?.place !== "canvas") return null;
        return <CanvasNote key={box.key} box={box} item={item} boardId={boardId} />;
      })}
    </>
  );
});
