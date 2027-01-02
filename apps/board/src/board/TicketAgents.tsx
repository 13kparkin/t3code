import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";

import { chooseTicket } from "../browser/panel";
import { stopResultKey } from "../domain/supervisorStatus";
import type { AgentView } from "../state/boardModel";
import { clockAtom, usePrContext, useStoppedSupervisors } from "../state/prStatus";
import { resumeSupervisor, stopResultByTicketAtom, stopSupervisor } from "../state/supervisorWatch";
import { groupAgents } from "./activeAgent";
import { openAgentPanel } from "./agentPanel";
import { AgentCard } from "./AgentCard";
import { CloudAgentCard } from "./CloudAgentCard";
import type { SectionProps } from "./sectionProps";
import { supervisorStepLine, supervisorStopNote, ticketStuckReason } from "./ticketStatus";

/** The supervisor or main builder, then its live sub-agents, cloud and local mixed, then the rest folded. */
export function TicketAgents({ view, agent }: SectionProps) {
  const registry = useContext(RegistryContext);
  const { project, folder, orchestratorThreadId } = usePrContext();
  const boardKey = `${project.id}/${folder}`;
  const stoppedSupervisors = useStoppedSupervisors();
  const now = useAtomValue(clockAtom);
  const stopResult = useAtomValue(stopResultByTicketAtom).get(
    stopResultKey(boardKey, view.ticket.key),
  );
  // Keyed by ticket, because the panel keeps this component when the user picks another ticket.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const { supervisor, builder, running, rest } = groupAgents(view.agents);
  const showRest = shownFor === view.ticket.key;
  // The picked agent stays in view while the rest is folded.
  const folded = showRest ? [] : rest.filter((entry) => entry.id !== agent?.id);
  const card = (entry: AgentView) => {
    const props = {
      ticket: view.ticket,
      selected: entry.id === agent?.id,
      onOpen: () => {
        chooseTicket(registry, { agentId: entry.id, ticketKey: view.ticket.key });
        openAgentPanel(registry, entry.id);
      },
    };
    return entry.source === "thread" ? (
      <AgentCard key={entry.id} agent={entry} {...props} />
    ) : (
      <CloudAgentCard key={entry.id} agent={entry} {...props} />
    );
  };
  const top = supervisor ?? builder;
  const under = [...running, ...rest.filter((entry) => !folded.includes(entry))];
  const supStatus = view.supervisor?.status ?? null;
  const supUnreadable = view.supervisor?.unreadable ?? null;
  const supLive =
    supervisor !== null && (supervisor.runState === "working" || supervisor.runState === "waiting");
  const stuckReason = ticketStuckReason(view, stoppedSupervisors, now);
  const stopNote = supervisorStopNote(stopResult);

  const handleStop = async () => {
    if (supervisor === null) return;
    setBusy(true);
    setActionError(null);
    const outcome = await stopSupervisor(registry, {
      project,
      folder,
      orchestratorThreadId: orchestratorThreadId || null,
      ticketKey: view.ticket.key,
      supervisor,
      agents: view.agents,
    });
    const err = outcome.stopSaveError ?? outcome.noticeError;
    if (err !== null) setActionError(err);
    setBusy(false);
  };

  const handleResume = async () => {
    if (supervisor === null || stuckReason === null) return;
    setBusy(true);
    setActionError(null);
    const err = await resumeSupervisor(registry, {
      project,
      folder,
      orchestratorThreadId: orchestratorThreadId || null,
      ticketKey: view.ticket.key,
      threadId: supervisor.threadId,
      reason: stuckReason,
    });
    if (err !== null) setActionError(err);
    setBusy(false);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {top !== null && card(top)}
      {supervisor !== null && (
        <div
          data-testid="supervisor-controls"
          className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px]"
        >
          <span className="min-w-0 flex-1 truncate text-muted">
            {supStatus !== null ? supervisorStepLine(supStatus) : "Supervisor active"}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {stuckReason !== null && (
              <>
                <span
                  data-testid="supervisor-stuck-chip"
                  className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 text-[10px] leading-4 font-medium text-amber-300"
                >
                  Stuck
                </span>
                <button
                  type="button"
                  data-testid="supervisor-resume"
                  disabled={busy}
                  onClick={() => void handleResume()}
                  className="rounded border border-amber-400/50 px-1.5 text-[11px] leading-5 text-amber-200 hover:bg-amber-500/15 disabled:opacity-50"
                >
                  Resume
                </button>
              </>
            )}
            {supLive && (
              <button
                type="button"
                data-testid="supervisor-stop"
                disabled={busy}
                onClick={() => void handleStop()}
                className="rounded border border-red-400/50 px-1.5 text-[11px] leading-5 text-red-300 hover:bg-red-500/15 disabled:opacity-50"
              >
                Stop
              </button>
            )}
          </span>
        </div>
      )}
      {stuckReason !== null && (
        <p
          role="status"
          data-testid="supervisor-stuck-reason"
          className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200"
        >
          {stuckReason}
        </p>
      )}
      {supStatus?.phase === "blocked" && supStatus.blocker !== undefined && (
        <p
          role="status"
          className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] text-red-200"
        >
          Blocked: {supStatus.blocker}
        </p>
      )}
      {supUnreadable !== null && (
        <p className="px-1 text-[11px] text-faint">Status file unreadable: {supUnreadable}</p>
      )}
      {stopNote !== null && (
        <p
          role="status"
          data-testid="supervisor-unstopped"
          className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200"
        >
          {stopNote}
        </p>
      )}
      {actionError !== null && (
        <p role="alert" className="text-[11px] text-red-400">
          {actionError}
        </p>
      )}
      {under.length > 0 && (
        <div
          data-testid="sub-agents"
          className={`flex flex-col gap-1.5 ${top === null ? "" : "ml-2 border-l border-line pl-2"}`}
        >
          {under.map(card)}
        </div>
      )}
      {(showRest || folded.length > 0) && (
        <button
          type="button"
          aria-expanded={showRest}
          onClick={() => setShownFor(showRest ? null : view.ticket.key)}
          className="self-start text-[11px] text-muted hover:text-fg"
        >
          {showRest ? "Show fewer" : `Show ${folded.length} more`}
        </button>
      )}
    </div>
  );
}
