import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { memo, type MouseEvent, useMemo } from "react";

import type { FreeAgent } from "../domain/board";
import type { TicketStage } from "../domain/ticket";
import { agentOf, type AgentView, allAgents, type BoardModel } from "../state/boardModel";
import { useDriverOf } from "../state/family";
import { environmentSnapshotAtom } from "../state/projects";
import { FreeAgentCard } from "./FreeAgentCard";
import { ticketStatus } from "./ticketStatus";
import { useAutoStop } from "./useAutoStop";

/**
 * The free agent cards, and the session stops for every card's agent. A leaf, because it reads the
 * environment's shell snapshot, which changes with every thread in every project.
 */
export const FreeAgents = memo(function FreeAgents({
  project,
  model,
  all,
  shown,
  orchestratorThreadId,
  now,
  place,
  onMove,
  onMenu,
}: {
  project: EnvironmentProject;
  /** Every ticket's and ticketless agent, archived or not. */
  model: BoardModel;
  /** Every free agent, done or archived too. */
  all: ReadonlyArray<FreeAgent>;
  /** The free agents on the canvas. */
  shown: ReadonlyArray<FreeAgent>;
  orchestratorThreadId: string | null;
  now: number;
  /** Where a card draws, moved off the lanes. */
  place: (at: { x: number; y: number }) => { x: number; y: number };
  onMove: (agent: FreeAgent) => void;
  onMenu: (event: MouseEvent, threadId: string) => void;
}) {
  const { environmentId } = project;
  const driverOf = useDriverOf();
  const shells = useAtomValue(environmentSnapshotAtom(environmentId))?.threads;
  const views = useMemo(() => {
    const ids = new Set(all.map((agent) => agent.threadId));
    return new Map<string, AgentView>(
      (shells ?? [])
        .filter((shell) => ids.has(shell.id))
        .map((shell) => [shell.id, agentOf(shell, driverOf, null)]),
    );
  }, [shells, all, driverOf]);
  const agents = useMemo(() => [...allAgents(model), ...views.values()], [model, views]);
  const ticketStages = useMemo(() => {
    const map = new Map<string, TicketStage>();
    for (const lane of Object.values(model.lanes)) {
      for (const view of lane) map.set(view.ticket.key, view.ticket.stage);
    }
    return map;
  }, [model]);
  useAutoStop(environmentId, agents, orchestratorThreadId, now, ticketStages);
  return shown.map((agent) => {
    const view = views.get(agent.threadId);
    const { x, y } = place(agent);
    return (
      <FreeAgentCard
        key={agent.threadId}
        project={project}
        agent={agent}
        status={ticketStatus(view === undefined ? [] : [view], now)?.word ?? "Connecting"}
        x={x}
        y={y}
        onMove={onMove}
        onMenu={onMenu}
      />
    );
  });
});
