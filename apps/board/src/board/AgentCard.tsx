import { GitBranch, LoaderCircle, MessageCircleQuestion, TriangleAlert } from "lucide-react";

import type { Ticket } from "../domain/ticket";
import type { ThreadAgentView } from "../state/boardModel";
import { usePrContext } from "../state/prStatus";
import { AgentCardShell, RUN_STATE_STYLE } from "./AgentCardShell";
import { SetupFailure, useSetupLine } from "./SetupLine";

/** One agent with a T3 thread on a ticket: its role, where it runs, its run state, and whether it waits on the user. */
export function AgentCard({
  agent,
  ticket,
  selected,
  onOpen,
}: {
  agent: ThreadAgentView;
  ticket: Ticket;
  selected: boolean;
  onOpen: () => void;
}) {
  const environmentId = usePrContext().project.environmentId;
  const setup = useSetupLine(environmentId, agent.threadId);
  return (
    <AgentCardShell
      agent={agent}
      ticket={ticket}
      selected={selected}
      onOpen={onOpen}
      label={RUN_STATE_STYLE[agent.runState].label}
      chip={RUN_STATE_STYLE[agent.runState].chip}
      after={
        selected &&
        setup?.kind === "failed" && (
          <SetupFailure environmentId={environmentId} threadId={agent.threadId} line={setup} />
        )
      }
    >
      {agent.pendingRequest ? (
        <span className="flex items-center gap-1 text-[11px] text-amber-300">
          <MessageCircleQuestion className="size-3 shrink-0" aria-hidden />
          Waiting on you
        </span>
      ) : agent.outsideRegistry ? (
        <span className="flex items-center gap-1 text-[11px] text-amber-300">
          <TriangleAlert className="size-3 shrink-0" aria-hidden />
          Outside the role registry
        </span>
      ) : setup !== null ? (
        <span
          data-testid="setup-line"
          className={`flex min-w-0 items-center gap-1 text-[11px] ${setup.kind === "failed" ? "text-red-300" : "text-sky-300"}`}
        >
          {setup.kind === "failed" ? (
            <TriangleAlert className="size-3 shrink-0" aria-hidden />
          ) : (
            <LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden />
          )}
          <span className="truncate">{setup.text}</span>
        </span>
      ) : (
        <span className="flex min-w-0 items-center gap-1 text-[11px] text-faint">
          <GitBranch className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{agent.branch ?? "No worktree"}</span>
        </span>
      )}
    </AgentCardShell>
  );
}
