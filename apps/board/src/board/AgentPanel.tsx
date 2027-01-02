import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { X } from "lucide-react";
import { useContext } from "react";

import { chooseTicket } from "../browser/panel";
import type { FreeAgent } from "../domain/board";
import { SUPERVISOR_ROLE } from "../domain/roleRegistry";
import { stopResultKey } from "../domain/supervisorStatus";
import { iconButton } from "../browser/styles";
import { agentPanelAtom, closeAgentPanel } from "./agentPanel";
import { supervisorStopNote } from "./ticketStatus";
import { resolveAgentModelTag } from "../providers/modelTag";
import { allAgents, type BoardModel } from "../state/boardModel";
import { usePrContext } from "../state/prStatus";
import { engineProvidersAtom } from "../state/server";
import { stopResultByTicketAtom, stopSupervisor } from "../state/supervisorWatch";
import { Tooltip } from "../ui/Tooltip";
import { Conversation } from "../chat/Conversation";
import { AgentLog } from "./AgentLog";
import { CloudRunBody } from "./CloudRunBody";

export function AgentPanel({
  project,
  model,
  freeAgents,
}: {
  project: EnvironmentProject;
  model: BoardModel;
  /** The board's free agents, which the orchestrator's family does not hold. */
  freeAgents: ReadonlyArray<FreeAgent>;
}) {
  const registry = useContext(RegistryContext);
  const { folder, orchestratorThreadId } = usePrContext();
  const agentId = useAtomValue(agentPanelAtom);
  const providers = useAtomValue(engineProvidersAtom);
  const stopResults = useAtomValue(stopResultByTicketAtom);
  const agent = allAgents(model).find((entry) => entry.id === agentId);
  if (agentId === null) return null;
  const free = agent === undefined && freeAgents.some((entry) => entry.threadId === agentId);
  const ticketView =
    agent === undefined
      ? null
      : (Object.values(model.lanes)
          .flat()
          .find((view) => view.agents.some((entry) => entry.id === agent.id)) ?? null);
  const isLiveSupervisor =
    agent?.source === "thread" &&
    agent.role === SUPERVISOR_ROLE &&
    (agent.runState === "working" || agent.runState === "waiting");
  const stopResult =
    ticketView === null
      ? undefined
      : stopResults.get(stopResultKey(`${project.id}/${folder}`, ticketView.ticket.key));
  const tag =
    agent === undefined
      ? null
      : resolveAgentModelTag({ model: agent.model, driver: agent.driver, providers });
  const modelTooltip =
    tag === null ? null : tag.full === tag.slug ? tag.full : `${tag.full} (${tag.slug})`;
  return (
    <aside
      aria-label="Agent activity"
      data-testid="agent-panel"
      className="absolute inset-y-0 right-0 z-30 flex w-(--agent-panel-width) max-w-full flex-col border-l border-line bg-sidebar shadow-panel"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <h2 className="min-w-0 flex-1 truncate font-semibold">
          {agent?.title ?? (free ? "Agent" : "Agent activity")}
        </h2>
        {tag !== null && modelTooltip !== null && (
          <Tooltip text={modelTooltip} side="bottom" align="end">
            <span
              data-testid="agent-panel-model"
              className="max-w-[120px] shrink-0 truncate rounded border border-line/70 bg-panel px-1.5 text-[10px] leading-4 font-medium text-muted"
            >
              {tag.short}
            </span>
          </Tooltip>
        )}
        {isLiveSupervisor && ticketView !== null && (
          <button
            type="button"
            data-testid="agent-panel-stop-supervisor"
            onClick={() =>
              void stopSupervisor(registry, {
                project,
                folder,
                orchestratorThreadId: orchestratorThreadId || null,
                ticketKey: ticketView.ticket.key,
                supervisor: agent,
                agents: ticketView.agents,
              })
            }
            className="shrink-0 rounded border border-red-400/50 px-1.5 text-[11px] leading-5 text-red-300 hover:bg-red-500/15"
          >
            Stop
          </button>
        )}
        {agent?.ticketKey != null && (
          <button
            type="button"
            onClick={() =>
              chooseTicket(registry, { agentId: agent.id, ticketKey: agent.ticketKey })
            }
            className="shrink-0 text-[11px] text-muted hover:text-fg"
          >
            Ticket details
          </button>
        )}
        <button
          type="button"
          aria-label="Close agent activity"
          onClick={() => closeAgentPanel(registry)}
          className={iconButton}
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>
      {supervisorStopNote(stopResult) !== null && (
        <div
          role="status"
          data-testid="agent-panel-unstopped"
          className="border-b border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200"
        >
          {supervisorStopNote(stopResult)}
        </div>
      )}
      {stopResult !== undefined &&
        (stopResult.stopSaveError ?? stopResult.noticeError) !== null && (
          <div
            role="alert"
            data-testid="agent-panel-stop-error"
            className="border-b border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-300"
          >
            {stopResult.stopSaveError ?? stopResult.noticeError}
          </div>
        )}
      {free ? (
        <Conversation
          key={agentId}
          project={project}
          chat={{ kind: "agent" }}
          threadId={ThreadId.make(agentId)}
        />
      ) : agent === undefined ? (
        <p className="px-3 py-3 text-faint">This agent is no longer on the board</p>
      ) : agent.source === "thread" ? (
        <AgentLog
          key={agent.id}
          environmentId={project.environmentId}
          threadId={agent.threadId}
          role={agent.role}
        />
      ) : (
        <CloudRunBody key={agent.id} agent={agent} />
      )}
    </aside>
  );
}
