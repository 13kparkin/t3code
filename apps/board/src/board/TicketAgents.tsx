import { RegistryContext } from "@effect/atom-react";
import { useContext, useState } from "react";

import { chooseTicket } from "../browser/panel";
import type { AgentView } from "../state/boardModel";
import { groupAgents } from "./activeAgent";
import { openAgentPanel } from "./agentPanel";
import { AgentCard } from "./AgentCard";
import { CloudAgentCard } from "./CloudAgentCard";
import type { SectionProps } from "./sectionProps";

/** The main builder, then its live sub-agents, cloud and local mixed, then the rest folded. */
export function TicketAgents({ view, agent }: SectionProps) {
  const registry = useContext(RegistryContext);
  // Keyed by ticket, because the panel keeps this component when the user picks another ticket.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const { builder, running, rest } = groupAgents(view.agents);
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
  const under = [...running, ...rest.filter((entry) => !folded.includes(entry))];
  return (
    <div className="flex flex-col gap-1.5">
      {builder !== null && card(builder)}
      {under.length > 0 && (
        <div
          data-testid="sub-agents"
          className={`flex flex-col gap-1.5 ${builder === null ? "" : "ml-2 border-l border-line pl-2"}`}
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
