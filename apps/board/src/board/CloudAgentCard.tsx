import { useAtomValue } from "@effect/atom-react";
import { Cloud } from "lucide-react";

import { cloudStatus } from "../domain/cloudRun";
import type { Ticket } from "../domain/ticket";
import type { CloudAgentView } from "../state/boardModel";
import { clockAtom } from "../state/prStatus";
import { AgentCardShell, RUN_STATE_STYLE } from "./AgentCardShell";

const DOUBT_CHIP = "bg-amber-500/15 text-amber-300";

/** A cloud run's card. No spinner: its status is only as fresh as the orchestrator's last check. */
export function CloudAgentCard({
  agent,
  ticket,
  selected,
  onOpen,
}: {
  agent: CloudAgentView;
  ticket: Ticket;
  selected: boolean;
  onOpen: () => void;
}) {
  const now = useAtomValue(clockAtom);
  const status = cloudStatus(agent.run, now, agent.orchestratorDown);
  return (
    <AgentCardShell
      agent={agent}
      ticket={ticket}
      selected={selected}
      onOpen={onOpen}
      label={status.word}
      chip={status.unknown ? DOUBT_CHIP : RUN_STATE_STYLE[agent.runState].chip}
      after={null}
    >
      <span
        data-testid="cloud-line"
        className={`flex min-w-0 items-center gap-1 text-[11px] ${status.unknown ? "text-amber-300" : "text-faint"}`}
      >
        <Cloud className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{status.line}</span>
      </span>
    </AgentCardShell>
  );
}
